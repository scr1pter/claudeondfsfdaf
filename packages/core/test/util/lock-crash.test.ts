import { describe, expect, test } from "bun:test"
import { spawn } from "child_process"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { Flock } from "@vectordevai/core/util/flock"
import { Hash } from "@vectordevai/core/util/hash"
import { LockFs } from "@vectordevai/core/util/lock-fs"
import type { LockCrashInput } from "../fixture/lock-crash-worker"

// Real processes that end at the worst moment. A lock is taken by both implementations, which share their files.

const root = path.join(import.meta.dir, "../..")
const worker = path.join(import.meta.dir, "../fixture/lock-crash-worker.ts")
const kinds = ["flock", "effect-flock"] as const

async function tmpdir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lock-crash-"))
  return {
    path: dir,
    async [Symbol.asyncDispose]() {
      await fs.rm(dir, { recursive: true, force: true })
    },
  }
}

function start(input: LockCrashInput) {
  const proc = spawn(process.execPath, [worker, JSON.stringify(input)], {
    cwd: root,
    stdio: ["ignore", "ignore", "pipe"],
  })
  const stderr: Buffer[] = []
  proc.stderr.on("data", (data) => stderr.push(Buffer.from(data)))
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null; stderr: string }>((resolve) =>
    proc.on("close", (code, signal) => resolve({ code, signal, stderr: Buffer.concat(stderr).toString() })),
  )
  return { proc, ended }
}

/** How long this process, a living one, waits for the lock. */
async function take(dir: string, key: string) {
  const began = Date.now()
  await Flock.withLock(key, async () => {}, { dir })
  return Date.now() - began
}

/** The id of a process that has ended and been waited for. */
async function endedPid() {
  const proc = spawn(process.execPath, ["-e", ""], { stdio: "ignore" })
  await new Promise((resolve) => proc.on("close", resolve))
  if (!proc.pid) throw new Error("The process did not start")
  return proc.pid
}

const lockOf = (dir: string, key: string) => path.join(dir, Hash.fast(key) + ".lock")

describe("a process killed while it takes, holds or gives back a lock", () => {
  for (const kind of kinds) {
    test(`${kind}: the next one gets the lock at once, wherever it was killed`, async () => {
      await using tmp = await tmpdir()
      const key = "crash:every-step"
      const pid = await endedPid()

      const killedAt = async (stopAt: number) => {
        const dir = path.join(tmp.path, String(stopAt))
        const lock = lockOf(dir, key)
        const leaveLock = async () => {
          await fs.mkdir(lock, { recursive: true })
          await fs.writeFile(path.join(lock, "heartbeat"), "")
          await fs.writeFile(path.join(lock, "meta.json"), JSON.stringify({ ...JSON.parse(LockFs.owner("left")), pid }))
        }
        // A lock left by an ended process is there first, so that taking it over is among the steps.
        await leaveLock()
        const first = await start({ kind, key, dir, stopAt }).ended
        expect(first.stderr).toBe("")
        // Far less than the wait for a lock without an owner.
        expect(await take(dir, key)).toBeLessThan(LockFs.OWNERLESS_MS / 2)
        expect(await fs.readdir(dir)).not.toContain(path.basename(lock))
        // Whatever the killed one left beside the lock does not hold up a later take-over, which clears it away.
        await leaveLock()
        expect(await take(dir, key)).toBeLessThan(LockFs.OWNERLESS_MS / 2)
        // Only a folder that does not name its owner yet is left for a later take-over, as it may still be in use.
        const left = await fs.readdir(dir)
        expect(await Promise.all(left.map((name) => fs.readdir(path.join(dir, name))))).not.toContainEqual(
          expect.arrayContaining(["meta.json"]),
        )
        return first.signal === "SIGKILL"
      }

      const steps = [...Array(48).keys()].map((index) => index + 1)
      const killed: boolean[] = []
      while (steps.length && !killed.includes(false)) {
        killed.push(...(await Promise.all(steps.splice(0, 4).map(killedAt))))
      }
      // The last ones ran out of calls to be killed at, so every call was tried.
      expect(killed).toContain(false)
      expect(killed.filter(Boolean).length).toBeGreaterThan(20)
    }, 180_000)

    test(`${kind}: a lock folder left without an owner holds up the next one for seconds, not a minute`, async () => {
      await using tmp = await tmpdir()
      const key = "crash:ownerless"
      const dir = path.join(tmp.path, "locks")
      // Without links the folder comes first, as in an older Vector: calls 1 to 5 look for the lock, prepare a folder
      // and try to link it, 6 makes the lock folder.
      const first = await start({ kind, key, dir, noLinks: true, stopAt: 7 }).ended
      expect(first).toEqual({ code: null, signal: "SIGKILL", stderr: "" })
      expect(await fs.readdir(lockOf(dir, key))).toEqual([])

      expect(await take(dir, key)).toBeLessThan(20_000)
      expect(await fs.readdir(dir)).toEqual([])
    }, 60_000)
  }

  test("two living processes never hold it, while others are killed at random", async () => {
    await using tmp = await tmpdir()
    const loop = {
      active: path.join(tmp.path, "active"),
      clash: path.join(tmp.path, "clash"),
      taken: path.join(tmp.path, "taken"),
    }
    const input = { key: "crash:random", dir: path.join(tmp.path, "locks"), loop }
    const slot = async (index: number, until: number) => {
      const kind = kinds[index % 2]
      const run = start({ ...input, kind })
      await Bun.sleep(400 + Math.random() * 1_200)
      run.proc.kill("SIGKILL")
      expect(await run.ended).toEqual({ code: null, signal: "SIGKILL", stderr: "" })
      if (Date.now() < until) await slot(index, until)
    }
    const until = Date.now() + 10_000
    await Promise.all([0, 1, 2, 3, 4, 5].map((index) => slot(index, until)))

    expect(await fs.readFile(loop.clash, "utf8").catch(() => "")).toBe("")
    // Both implementations got through, many times.
    expect((await fs.readFile(loop.taken, "utf8")).split("\n").length).toBeGreaterThan(20)
    // The last ones were killed too: whatever they left, the next one gets the lock at once.
    await fs.rm(loop.active, { force: true })
    expect(await take(input.dir, input.key)).toBeLessThan(LockFs.OWNERLESS_MS / 2)
  }, 90_000)
})
