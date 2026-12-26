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

// Root writes past a folder's mode, so there a folder is closed to another user.
const user = root ? ["setpriv", "--reuid=65534", "--regid=65534", "--clear-groups"] : []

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

  // Where a save that is written over the file can be killed: before, half way through, and before the old rest is cut.
  test.each(["first", "half", "rest"] as const)(
    "a save written over the file and killed there (%s) is finished at the next read",
    async (at) => {
      const old = Array.from({ length: 2000 }, (_, index) => `- Old line ${index}\n`).join("")
      const other = join(scratch, "dotfiles.md")
      await writeFile(other, old)
      await link(other, localMemoryPath())
      const run = apart(`write(await Bun.stdin.text(), ${JSON.stringify(old)})`, {
        stdin: "- Use pnpm\n- Use tabs",
        at,
      })
      expect(run.signalCode, run.stderr.toString()).toBe("SIGKILL")
      expect(await readFile(other, "utf8")).not.toBe("- Use pnpm\n- Use tabs")
      if (process.platform !== "win32")
        for (const name of await readdir(scratch))
          if (name !== "dotfiles.md" && name !== "MEMORY.md")
            expect((await stat(join(scratch, name))).mode & 0o777).toBe(0o600)

      expect(await readLocalMemory()).toMatchObject({ content: "- Use pnpm\n- Use tabs", entries: 2 })
      expect(await readFile(other, "utf8")).toBe("- Use pnpm\n- Use tabs")
      expect((await readdir(scratch)).toSorted()).toEqual(["MEMORY.md", "dotfiles.md"])
    },
  )

  // Another program holds the file against writing: from the start, once it is open, or once half of it is written.
  test.each([
    ["held", "- Use Bun\n"],
    ["never", "- Use Bun\n"],
    ["part", "* Use pnpm"],
  ] as const)("a save that failed is not carried out later (%s), unless it left a mixture", async (at, later) => {
    const other = join(scratch, "dotfiles.md")
    await writeFile(other, "- Use Bun\n")
    await link(other, localMemoryPath())
    const run = apart(`write("* Use pnpm", ${JSON.stringify("- Use Bun\n")})`, { at })
    expect(run.exitCode, run.stderr.toString()).toBe(3)
    expect(run.stderr.toString()).toContain("EBUSY")
    expect((await readLocalMemory()).content).toBe(later)
    expect(await readFile(other, "utf8")).toBe(later)
    expect((await readdir(scratch)).toSorted()).toEqual(["MEMORY.md", "dotfiles.md"])
  })

  test("what the person does with the file after such a kill stands", async () => {
    const other = join(scratch, "dotfiles.md")
    const kill = async () => {
      await writeFile(other, "- Use Bun\n- And a longer line than the next\n")
      await link(other, localMemoryPath())
      const run = apart(`write("- Use pnpm", ${JSON.stringify("- Use Bun\n- And a longer line than the next\n")})`, {
        at: "rest",
      })
      expect(run.signalCode, run.stderr.toString()).toBe("SIGKILL")
    }
    // Changed by hand.
    await kill()
    await writeFile(other, `- By hand\n${await readFile(other, "utf8")}`)
    const mended = await readFile(other, "utf8")
    expect((await readLocalMemory()).content).toBe(mended)
    expect((await readdir(scratch)).toSorted()).toEqual(["MEMORY.md", "dotfiles.md"])

    // Deleted by hand.
    await rm(localMemoryPath())
    await kill()
    await rm(localMemoryPath())
    expect((await readLocalMemory()).exists).toBe(false)
    expect(await readdir(scratch)).toEqual(["dotfiles.md"])

    // Erased in Vector: no copy of the words stays.
    await kill()
    expect((await clearLocalMemory()).exists).toBe(false)
    expect((await readLocalMemory()).exists).toBe(false)
    expect(await readdir(scratch)).toEqual(["dotfiles.md"])
  })

  test.skipIf(process.platform === "win32")("a writable file in a folder that is not is saved in place", async () => {
    await writeFile(localMemoryPath(), "- Use Bun\n- And more\n")
    await chmod(localMemoryPath(), 0o666)
    await chmod(scratch, 0o555)
    const run = saveApart("- Use pnpm", "- Use Bun\n- And more\n", user)
    const refused = saveApart("- Not seen", "- Use Bun\n- And more\n", user)
    const full = saveApart("- word\n".repeat(200_000), "- Use pnpm", [
      ...[...user, "bash", "-c", `trap '' XFSZ; ulimit -f 64; exec "$@"`, "bash"],
    ])
    await chmod(scratch, 0o755)
    expect(run.exitCode, run.stderr.toString()).toBe(0)
    expect(await readFile(localMemoryPath(), "utf8")).toBe("- Use pnpm")
    // The file is still held against what the editor opened.
    expect(refused.exitCode, refused.stderr.toString()).toBe(4)
    // Out of space, the old text went back.
    expect(full.exitCode, full.stderr.toString()).toBe(3)
  })

  test.skipIf(process.platform === "win32")(
    "a file in a folder that gives up none is erased by emptying it",
    async () => {
      await writeFile(localMemoryPath(), "- Use Bun\n")
      // What a crash left there before the folder was closed.
      const left = join(scratch, `MEMORY.md.${crypto.randomUUID()}.tmp`)
      await writeFile(left, "- Half a secret")
      await Promise.all([localMemoryPath(), left].map((file) => chmod(file, 0o666)))
      await chmod(scratch, 0o555)
      const run = apart("clear()", { wrap: user })
      await chmod(scratch, 0o755)
      expect(run.exitCode, run.stderr.toString()).toBe(0)
      expect(await readFile(localMemoryPath(), "utf8")).toBe("")
      expect(await readFile(left, "utf8")).toBe("")
    },
  )

  test.skipIf(process.platform === "win32")(
    "such a folder's link is not followed to erase the person's other file",
    async () => {
      const elsewhere = await mkdtemp(join(tmpdir(), "vector-local-memory-linked-"))
      try {
        const real = join(elsewhere, "dotfiles.md")
        await writeFile(real, "- Use Bun\n")
        await chmod(real, 0o666)
        await chmod(elsewhere, 0o755)
        await symlink(real, localMemoryPath())
        // What a crash left stays too: an erase that is refused took nothing.
        const left = join(scratch, `MEMORY.md.${crypto.randomUUID()}.tmp`)
        await writeFile(left, "- Half a secret")
        await chmod(left, 0o666)
        await chmod(scratch, 0o555)
        const run = apart("clear()", { wrap: user })
        await chmod(scratch, 0o755)
        expect(run.exitCode).toBe(3)
        expect(run.stderr.toString()).toContain("EACCES")
        expect(await readFile(real, "utf8")).toBe("- Use Bun\n")
        expect(await readFile(left, "utf8")).toBe("- Half a secret")
      } finally {
        await rm(elsewhere, { recursive: true, force: true })
      }
    },
  )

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
  return apart(`write(await Bun.stdin.text(), ${JSON.stringify(expected)})`, { stdin: content, wrap })
}

type At = "first" | "half" | "rest" | "held" | "never" | "part"

/**
 * A call in a process of its own, which is killed `at` a point of writing over the file when given ("first", "half",
 * "rest"), or cannot open it to write ("held"), or can and then writes nothing ("never") or half of the text ("part").
 */
function apart(call: string, input: { stdin?: string; wrap?: string[]; at?: At }) {
  const script = `
    const at = ${JSON.stringify(input.at ?? "")}
    const busy = () => Promise.reject(Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }))
    const files = process.getBuiltinModule("node:fs/promises")
    const opened = files.open
    if (at === "held") files.open = (file, flags) => (flags === "r+" ? busy() : opened(file, flags))
    const { open } = await import("node:fs/promises")
    const probe = await open(process.execPath)
    const kind = Object.getPrototypeOf(probe)
    await probe.close()
    const die = () => {
      process.kill(process.pid, "SIGKILL")
      return new Promise(() => {})
    }
    if (at === "never") kind.writeFile = busy
    if (at === "part")
      kind.writeFile = async function (bytes) {
        if (bytes.toString() === "* Use pnpm") await this.write(bytes, 0, bytes.byteLength >> 1, 0)
        return busy()
      }
    if (at === "first") kind.writeFile = die
    if (at === "half")
      kind.writeFile = async function (bytes) {
        await this.write(bytes, 0, bytes.byteLength >> 1, 0)
        return die()
      }
    if (at === "rest") kind.truncate = die
    const { writeLocalMemory: write, clearLocalMemory: clear } = await import(
      ${JSON.stringify(join(import.meta.dir, "local-memory.ts"))}
    )
    await ${call}.then(
      (state) => process.exit(state.conflict ? 4 : 0),
      (error) => {
        console.error(error)
        process.exit(3)
      },
    )`
  return Bun.spawnSync([...(input.wrap ?? []), process.execPath, "-e", script], {
    env: { ...process.env, VECTOR_AGENT_CONFIG_DIR: scratch, HOME: tmpdir() },
    stdin: Buffer.from(input.stdin ?? ""),
    stderr: "pipe",
  })
}
