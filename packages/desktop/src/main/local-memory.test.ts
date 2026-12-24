import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { clearLocalMemory, localMemoryPath, readLocalMemory, writeLocalMemory } from "./local-memory"

const originalConfig = process.env.VECTOR_AGENT_CONFIG_DIR
let scratch = ""

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), "vector-local-memory-"))
  process.env.VECTOR_AGENT_CONFIG_DIR = scratch
})

afterEach(async () => {
  if (originalConfig === undefined) delete process.env.VECTOR_AGENT_CONFIG_DIR
  if (originalConfig !== undefined) process.env.VECTOR_AGENT_CONFIG_DIR = originalConfig
  await rm(scratch, { recursive: true, force: true })
})

describe("local memory", () => {
  test("reports an absent file as empty", async () => {
    expect(await readLocalMemory()).toEqual({
      path: localMemoryPath(),
      exists: false,
      bytes: 0,
      entries: 0,
      content: "",
    })
  })

  test("writes and reads plain Markdown", async () => {
    const result = await writeLocalMemory("# Preferences\n- Use Bun\n")
    expect(result.content).toBe("# Preferences\n- Use Bun\n")
    expect(result.entries).toBe(2)
    expect(result.exists).toBe(true)
  })

  test("does not disguise an unreadable existing target as empty memory", async () => {
    await mkdir(localMemoryPath(), { recursive: true })
    await expect(readLocalMemory()).rejects.toMatchObject({ code: "EISDIR" })
  })

  test("a file changed since the editor read it is left as it is, and comes back as what it says now", async () => {
    await writeFile(localMemoryPath(), "- Use Bun\n")
    const opened = await readLocalMemory()
    await writeFile(localMemoryPath(), "- Use Bun\n- Added by hand\n")

    const refused = await writeLocalMemory("- Use Bun and pnpm", opened.content)
    expect(refused).toMatchObject({ conflict: true, content: "- Use Bun\n- Added by hand\n" })
    expect(await readFile(localMemoryPath(), "utf8")).toBe("- Use Bun\n- Added by hand\n")

    const saved = await writeLocalMemory("- Use Bun and pnpm", refused.content)
    expect(saved.conflict).toBeUndefined()
    expect(await readFile(localMemoryPath(), "utf8")).toBe("- Use Bun and pnpm")
  })

  test("a file made or erased meanwhile is a change too", async () => {
    await writeFile(localMemoryPath(), "- From the other window\n")
    expect(await writeLocalMemory("- Mine", "")).toMatchObject({ conflict: true, exists: true })
    await clearLocalMemory()
    expect(await writeLocalMemory("- Mine", "- From the other window\n")).toMatchObject({
      conflict: true,
      exists: false,
    })
    expect(existsSync(localMemoryPath())).toBe(false)
  })

  test("a save that runs out of space leaves the file whole and nothing beside it", async () => {
    await writeFile(localMemoryPath(), "- The only copy\n")
    // The largest file this process may write, as a full disk would stop it part way.
    const script = `
      const { writeLocalMemory } = await import(${JSON.stringify(join(import.meta.dir, "local-memory.ts"))})
      await writeLocalMemory("- word\\n".repeat(200_000), "- The only copy\\n").then(
        () => process.exit(0),
        () => process.exit(3),
      )`
    const run = Bun.spawnSync(
      ["bash", "-c", `trap '' XFSZ; ulimit -f 64; exec "$0" -e "$1"`, process.execPath, script],
      {
        env: { ...process.env, VECTOR_AGENT_CONFIG_DIR: scratch },
        stderr: "pipe",
      },
    )
    expect(run.exitCode, run.stderr.toString()).toBe(3)
    expect(await readFile(localMemoryPath(), "utf8")).toBe("- The only copy\n")
    expect(await readdir(scratch)).toEqual(["MEMORY.md"])
  })

  test("a file linked in from a dotfiles folder is saved where it is, with its own mode and line ends", async () => {
    const real = join(scratch, "dotfiles.md")
    await writeFile(real, "- Use Bun\r\n- Use tabs\r\n")
    await chmod(real, 0o640)
    await symlink(real, localMemoryPath())
    await writeLocalMemory("- Use Bun\n- Use spaces", "- Use Bun\r\n- Use tabs\r\n")
    expect((await lstat(localMemoryPath())).isSymbolicLink()).toBe(true)
    expect(await readFile(real, "utf8")).toBe("- Use Bun\r\n- Use spaces")
    expect((await stat(real)).mode & 0o777).toBe(0o640)
  })

  test("a new file is for this user alone, and its folder is made", async () => {
    await rm(scratch, { recursive: true })
    await writeLocalMemory("- Use Bun", "")
    if (process.platform !== "win32") expect((await stat(localMemoryPath())).mode & 0o777).toBe(0o600)
  })

  test("a file in another encoding is not shown as if it were empty or rewritten", async () => {
    const latin = Buffer.from("- Caf\xe9 notes\n", "latin1")
    await writeFile(localMemoryPath(), latin)
    await expect(readLocalMemory()).rejects.toThrow("not UTF-8 text")
    await expect(writeLocalMemory("- New", "")).rejects.toThrow("not UTF-8 text")
    expect(await readFile(localMemoryPath())).toEqual(latin)
  })

  test("a folder in the file's place is refused, never replaced", async () => {
    await mkdir(localMemoryPath(), { recursive: true })
    await expect(writeLocalMemory("- New", "")).rejects.toMatchObject({ code: "EISDIR" })
    expect((await stat(localMemoryPath())).isDirectory()).toBe(true)
  })

  test.skipIf(process.platform === "win32")(
    "a device or a pipe in its place is refused, not read without end",
    async () => {
      await symlink("/dev/zero", localMemoryPath())
      await expect(readLocalMemory()).rejects.toThrow("MEMORY.md is not a file")
      await expect(writeLocalMemory("- New", "")).rejects.toThrow("MEMORY.md is not a file")
      expect((await stat(localMemoryPath())).isCharacterDevice()).toBe(true)
    },
  )
})
