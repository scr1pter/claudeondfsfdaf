import { describe, expect, spyOn, test } from "bun:test"
import { spawn } from "child_process"
import fs from "fs/promises"
import os from "os"
import path from "path"
import * as PlatformError from "effect/PlatformError"
import { LockFs } from "@vectordevai/core/util/lock-fs"

function nodeError(code: string) {
  return Object.assign(new Error(`${code}: injected, rm '/locks/a.lock'`), { code })
}

// As Effect's Node file system reports one (handleErrnoException in @effect/platform-node-shared).
function platformError(tag: PlatformError.SystemErrorTag, code?: string) {
  return PlatformError.systemError({
    _tag: tag,
    module: "FileSystem",
    method: "remove",
    pathOrDescriptor: "/locks/a.lock",
    cause: code ? nodeError(code) : undefined,
  })
}

describe("util.lock-fs", () => {
  test("retries the errors Windows gives a pending delete or an open handle, the same for both error shapes", () => {
    for (const code of ["EBUSY", "EPERM", "ENOTEMPTY", "EMFILE", "ENFILE"]) {
      expect(LockFs.isTransient(nodeError(code))).toBe(true)
      expect(LockFs.isTransient(platformError(code === "EBUSY" ? "Busy" : "Unknown", code))).toBe(true)
    }
    for (const code of ["EACCES", "EEXIST", "ENOENT", "EIO", "EROFS"]) {
      expect(LockFs.isTransient(nodeError(code))).toBe(false)
    }
    expect(LockFs.isTransient(platformError("PermissionDenied", "EACCES"))).toBe(false)
    expect(LockFs.isTransient(platformError("Unknown", "EIO"))).toBe(false)
    // Without an errno code, only the Busy reason is transient.
    expect(LockFs.isTransient(platformError("Busy"))).toBe(true)
    expect(LockFs.isTransient(platformError("Unknown"))).toBe(false)
  })

  test("counts only a missing path as already gone", () => {
    expect(LockFs.isGone(nodeError("ENOENT"))).toBe(true)
    expect(LockFs.isGone(nodeError("ENOTDIR"))).toBe(true)
    expect(LockFs.isGone(platformError("NotFound", "ENOENT"))).toBe(true)
    expect(LockFs.isGone(platformError("NotFound"))).toBe(true)
    expect(LockFs.isGone(nodeError("EPERM"))).toBe(false)
    expect(LockFs.isGone(platformError("Unknown", "EPERM"))).toBe(false)
    expect(LockFs.isGone(platformError("Unknown"))).toBe(false)
  })

  test("caps the retry delay", () => {
    const delays = [LockFs.TRANSIENT_BASE_DELAY_MS]
    while (delays.length < 8) delays.push(LockFs.nextDelay(delays[delays.length - 1]))
    expect(delays).toEqual([10, 20, 40, 80, 160, 250, 250, 250])
  })

  test("names the errno code when the message does not", () => {
    expect(LockFs.describe(platformError("Unknown", "EPERM"))).toBe(
      "Unknown: FileSystem.remove (/locks/a.lock) (EPERM)",
    )
    expect(LockFs.describe(nodeError("EPERM"))).toBe("EPERM: injected, rm '/locks/a.lock'")
    expect(LockFs.writeFailed("heartbeat", nodeError("EEXIST"))).toBe("heartbeat already existed")
    expect(LockFs.writeFailed("heartbeat", platformError("AlreadyExists"))).toBe("heartbeat already existed")
    expect(LockFs.writeFailed("meta.json", nodeError("ENOSPC"), { error: nodeError("EACCES") })).toBe(
      "meta.json could not be created: ENOSPC: injected, rm '/locks/a.lock'; " +
        "removing the lock dir failed: EACCES: injected, rm '/locks/a.lock'",
    )
    expect(LockFs.compromised("/locks/a.lock", "heartbeat already existed")).toBe(
      "Lock compromised at /locks/a.lock: heartbeat already existed",
    )
  })

  describe("which lock is free", () => {
    async function judge(owner: string | undefined, ageMs: number, staleMs = 60_000) {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lock-fs-"))
      try {
        const lock = path.join(dir, "a.lock")
        const then = new Date(Date.now() - ageMs)
        await fs.mkdir(lock)
        if (owner !== undefined) {
          await fs.writeFile(path.join(lock, "heartbeat"), "")
          await fs.writeFile(path.join(lock, "meta.json"), owner)
          await fs.utimes(path.join(lock, "heartbeat"), then, then)
          await fs.utimes(path.join(lock, "meta.json"), then, then)
        }
        await fs.utimes(lock, then, then)
        const seen = await LockFs.inspect(lock)
        if (!seen) throw new Error("The lock was not seen")
        return LockFs.abandoned(seen, staleMs)
      } finally {
        await fs.rm(dir, { recursive: true, force: true })
      }
    }

    async function endedPid() {
      const proc = spawn(process.execPath, ["-e", ""], { stdio: "ignore" })
      await new Promise((resolve) => proc.on("close", resolve))
      return proc.pid
    }

    const mine = () => JSON.parse(LockFs.owner("token"))

    test("a living owner keeps its lock until its heartbeat stops for the stale time", async () => {
      expect(await judge(JSON.stringify(mine()), 0)).toBe(false)
      expect(await judge(JSON.stringify(mine()), 50_000)).toBe(false)
      expect(await judge(JSON.stringify(mine()), 70_000)).toBe(true)
    })

    test("an owner whose process has ended here has given up its lock, at once", async () => {
      expect(await judge(JSON.stringify({ ...mine(), pid: await endedPid() }), 0)).toBe(true)
    })

    test.skipIf(process.platform !== "linux")(
      "an owner that has ended is known although its id is in use: by a zombie, or by another process",
      async () => {
        // The shell becomes a program that never asks about the shell's own child.
        const parent = spawn("/bin/sh", ["-c", "sleep 0 & echo $!; exec sleep 30"])
        try {
          const pid = Number(String(await new Promise((resolve) => parent.stdout.once("data", resolve))))
          const state = () => fs.readFile(`/proc/${pid}/stat`, "utf8").then((text) => text.split(") ").at(-1)?.at(0))
          while ((await state()) !== "Z") await Bun.sleep(10)
          expect(process.kill(pid, 0)).toBe(true)
          expect(await judge(JSON.stringify({ ...mine(), pid, started: undefined }), 0)).toBe(true)

          const now = mine()
          expect(now.started).toBeGreaterThan(0)
          expect(await judge(JSON.stringify({ ...now, started: now.started - 1 }), 0)).toBe(true)
          // An owner that did not say when it started is living as far as anyone can tell.
          expect(await judge(JSON.stringify({ ...now, started: undefined }), 0)).toBe(false)
        } finally {
          parent.kill()
        }
      },
    )

    for (const links of [true, false])
      test(`the next owner's lock, ${links ? "a link" : "a folder"}, is put back when it was moved aside`, async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lock-fs-"))
        const lock = path.join(dir, "a.lock")
        const make = async (token: string, beat: Date) => {
          const folder = links ? LockFs.prepared(lock, token) : lock
          await fs.mkdir(folder)
          await fs.writeFile(path.join(folder, "heartbeat"), "")
          await fs.writeFile(path.join(folder, "meta.json"), LockFs.owner(token))
          await fs.utimes(path.join(folder, "heartbeat"), beat, beat)
          if (links) await LockFs.link(folder, lock)
        }
        const old = new Date(Date.now() - 70_000)
        const rename = fs.rename
        try {
          await make("late", old)
          const judged = (await LockFs.inspect(lock))!
          expect(LockFs.abandoned(judged, 60_000)).toBe(true)
          // The late owner gives its lock back at the last moment, and another process makes the next one.
          const spy = spyOn(fs, "rename").mockImplementationOnce((async (from: string, to: string) => {
            await fs.rm(lock, { recursive: true })
            await make("next", new Date())
            return rename(from, to)
          }) as never)
          expect(await LockFs.claim(lock, judged, "mine", 60_000)).toBeUndefined()
          expect(spy).toHaveBeenCalled()
          spy.mockRestore()
          expect((await LockFs.inspect(lock))?.owner?.token).toBe("next")
          expect((await fs.readdir(dir)).filter((name) => name.endsWith(".aside"))).toEqual([])

          // One that is still the same is moved aside, and deleted there.
          await fs.utimes(path.join(lock, "heartbeat"), old, old)
          const stopped = (await LockFs.inspect(lock))!
          expect(await LockFs.claim(lock, stopped, "mine", 60_000)).toBe(`${lock}.mine.aside`)
          expect(await LockFs.inspect(lock)).toBeUndefined()
        } finally {
          await fs.rm(dir, { recursive: true, force: true })
        }
      })

    test("no process with that id proves nothing about an owner that ran elsewhere", async () => {
      const pid = await endedPid()
      expect(await judge(JSON.stringify({ ...mine(), pid, machine: "elsewhere" }), 0)).toBe(false)
      expect(await judge(JSON.stringify({ ...mine(), pid, machine: "elsewhere" }), 70_000)).toBe(true)
      // An older Vector named only its host, which macOS alone keeps to one table of processes.
      const older = { ...mine(), pid, machine: undefined }
      expect(await judge(JSON.stringify(older), 0)).toBe(process.platform === "darwin")
      expect(await judge(JSON.stringify({ ...older, hostname: "elsewhere" }), 0)).toBe(false)
    })

    test("ids that name no single process are never taken for an ended one", async () => {
      for (const pid of [0, -1, 1.5]) expect(await judge(JSON.stringify({ ...mine(), pid }), 0)).toBe(false)
      expect(await judge("{}", 50_000)).toBe(false)
    })

    test("a lock given back while it is read is no lock without an owner", async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lock-fs-"))
      const lock = path.join(dir, "a.lock")
      const held = LockFs.prepared(lock, "a")
      const old = new Date(Date.now() - 50_000)
      const stat = fs.stat
      await fs.mkdir(held)
      await fs.writeFile(path.join(held, "heartbeat"), "")
      await fs.writeFile(path.join(held, "meta.json"), LockFs.owner("a"))
      await LockFs.link(held, lock)
      // Held for much longer than a lock that never got an owner is left alone.
      await fs.lutimes(lock, old, old)
      const spy = spyOn(fs, "stat").mockImplementation((async (file: string) => {
        // As Flock gives one back; on Windows the link is a junction, which is deleted like a folder.
        await fs.rm(lock, { recursive: true, force: true })
        return stat(file)
      }) as never)
      try {
        expect(await LockFs.inspect(lock)).toBeUndefined()
        expect(spy).toHaveBeenCalled()
      } finally {
        spy.mockRestore()
        await fs.rm(dir, { recursive: true, force: true })
      }
    })

    test("a lock without an owner is left alone only as long as one may still be written", async () => {
      // No owner at all, and one cut off while it was written.
      for (const owner of [undefined, "", '{ "token": "a'] as const) {
        expect(await judge(owner, LockFs.OWNERLESS_MS - 2_000)).toBe(false)
        expect(await judge(owner, LockFs.OWNERLESS_MS + 100)).toBe(true)
        expect(await judge(owner, 300, 200)).toBe(true)
      }
    })
  })
})
