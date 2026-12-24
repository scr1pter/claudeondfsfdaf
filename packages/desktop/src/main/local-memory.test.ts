import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import {
  chmod,
  chown,
  link,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { clearLocalMemory, localMemoryPath, readLocalMemory, writeLocalMemory } from "./local-memory"

const root = process.getuid?.() === 0
// A group the file can be given: any for root, else another this user is in.
const group = root ? 65534 : process.getgroups?.().find((id) => id !== process.getgid?.())
// Whether this computer lets a test mount one file over another, in a mount namespace of its own.
const mounts = root && Bun.spawnSync(["unshare", "--mount", "true"]).exitCode === 0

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
    const run = saveApart("- word\n".repeat(200_000), "- The only copy\n", [
      ...["bash", "-c", `trap '' XFSZ; ulimit -f 64; exec "$@"`, "bash"],
    ])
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

  test.skipIf(group === undefined)("a save keeps the file's group and mode", async () => {
    await writeFile(localMemoryPath(), "- Use Bun\n")
    await chown(localMemoryPath(), process.getuid!(), group!)
    await chmod(localMemoryPath(), 0o660)
    await writeLocalMemory("- Use Bun and pnpm", "- Use Bun\n")
    const saved = await stat(localMemoryPath())
    expect([saved.uid, saved.gid, saved.mode & 0o777]).toEqual([process.getuid!(), group!, 0o660])
    expect(await readFile(localMemoryPath(), "utf8")).toBe("- Use Bun and pnpm")
  })

  test("a file with a second name keeps it: both say what was saved", async () => {
    const other = join(scratch, "dotfiles.md")
    await writeFile(other, "- Use Bun\n- And a longer line than the next\n")
    await link(other, localMemoryPath())
    await writeLocalMemory("- Use pnpm", "- Use Bun\n- And a longer line than the next\n")
    expect(await readFile(other, "utf8")).toBe("- Use pnpm")
    expect((await stat(other)).nlink).toBe(2)
    expect((await readdir(scratch)).toSorted()).toEqual(["MEMORY.md", "dotfiles.md"])
  })

  test("a file with a second name is whole again after a save that runs out of space", async () => {
    const other = join(scratch, "dotfiles.md")
    await writeFile(other, "- The only copy\n")
    await link(other, localMemoryPath())
    const run = saveApart("- word\n".repeat(200_000), "- The only copy\n", [
      ...["bash", "-c", `trap '' XFSZ; ulimit -f 64; exec "$@"`, "bash"],
    ])
    expect(run.exitCode, run.stderr.toString()).toBe(3)
    expect(await readFile(other, "utf8")).toBe("- The only copy\n")
  })

  test.skipIf(process.platform === "win32")("a writable file in a folder that is not is saved in place", async () => {
    await writeFile(localMemoryPath(), "- Use Bun\n- And more\n")
    await chmod(localMemoryPath(), 0o666)
    await chmod(scratch, 0o555)
    // Root writes past a folder's mode, so there the save is another user's.
    const user = root ? ["setpriv", "--reuid=65534", "--regid=65534", "--clear-groups"] : []
    const run = saveApart("- Use pnpm", "- Use Bun\n- And more\n", user)
    const refused = saveApart("- Not seen", "- Use Bun\n- And more\n", user)
    await chmod(scratch, 0o755)
    expect(run.exitCode, run.stderr.toString()).toBe(0)
    expect(await readFile(localMemoryPath(), "utf8")).toBe("- Use pnpm")
    // The file is still held against what the editor opened.
    expect(refused.exitCode, refused.stderr.toString()).toBe(4)
  })

  test.skipIf(!mounts)("a file mounted by itself, as in a container, is saved in place", async () => {
    const outside = join(scratch, "outside.md")
    await writeFile(outside, "- Use Bun\n")
    await writeFile(localMemoryPath(), "")
    const run = saveApart("- Use pnpm", "- Use Bun\n", [
      ...[
        "unshare",
        "--mount",
        "bash",
        "-c",
        `mount --bind "$0" "$1" && shift && exec "$@"`,
        outside,
        localMemoryPath(),
      ],
    ])
    expect(run.exitCode, run.stderr.toString()).toBe(0)
    expect(await readFile(outside, "utf8")).toBe("- Use pnpm")
    expect((await readdir(scratch)).toSorted()).toEqual(["MEMORY.md", "outside.md"])
  })

  test("what a crash left of a save goes with the next save, and with an erase", async () => {
    const real = join(scratch, "dotfiles")
    await mkdir(real)
    await writeFile(join(real, "memory.md"), "- Use Bun\n")
    await symlink(join(real, "memory.md"), localMemoryPath())
    const leave = async () => {
      await writeFile(join(real, `memory.md.${crypto.randomUUID()}.tmp`), "- Half a secret")
      await writeFile(join(scratch, `MEMORY.md.${crypto.randomUUID()}.tmp`), "- Half a secret")
      // Another program's files are not Vector's to remove.
      await writeFile(join(real, "memory.md.tmp"), "- Theirs")
    }
    await leave()
    await writeLocalMemory("- Use pnpm", "- Use Bun\n")
    expect((await readdir(real)).toSorted()).toEqual(["memory.md", "memory.md.tmp"])
    expect((await readdir(scratch)).toSorted()).toEqual(["MEMORY.md", "dotfiles"])
    await leave()
    await clearLocalMemory()
    expect((await readdir(real)).toSorted()).toEqual(["memory.md", "memory.md.tmp"])
    expect(await readdir(scratch)).toEqual(["dotfiles"])
  })

  test("an erase asked for during a save comes after it, so the save brings nothing back", async () => {
    await writeFile(localMemoryPath(), "- Use Bun\n")
    const [saved, erased] = await Promise.all([writeLocalMemory("- Use pnpm", "- Use Bun\n"), clearLocalMemory()])
    expect(saved).toMatchObject({ exists: true, content: "- Use pnpm" })
    expect(erased.exists).toBe(false)
    expect(await readdir(scratch)).toEqual([])
  })
})

/** A save in a process of its own, under `wrap`: exits 0 once saved, 4 when the file had changed, 3 when it failed. */
function saveApart(content: string, expected: string, wrap: string[]) {
  const script = `
    const { writeLocalMemory } = await import(${JSON.stringify(join(import.meta.dir, "local-memory.ts"))})
    await writeLocalMemory(await Bun.stdin.text(), ${JSON.stringify(expected)}).then(
      (state) => process.exit(state.conflict ? 4 : 0),
      (error) => {
        console.error(error)
        process.exit(3)
      },
    )`
  return Bun.spawnSync([...wrap, process.execPath, "-e", script], {
    env: { ...process.env, VECTOR_AGENT_CONFIG_DIR: scratch, HOME: tmpdir() },
    stdin: Buffer.from(content),
    stderr: "pipe",
  })
}
