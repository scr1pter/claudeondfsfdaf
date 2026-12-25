import { describe, expect, spyOn, test } from "bun:test"
import { spawn } from "child_process"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { Effect } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { Global } from "@vectordevai/core/global"
import { EffectFlock } from "@vectordevai/core/util/effect-flock"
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
    stdio: ["ignore", "pipe", "pipe"],
  })
  const stderr: Buffer[] = []
  proc.stderr.on("data", (data) => stderr.push(Buffer.from(data)))
  const ended = new Promise<{ code: number | null; signal: NodeJS.Signals | null; stderr: string }>((resolve) =>
    proc.on("close", (code, signal) => resolve({ code, signal, stderr: Buffer.concat(stderr).toString() })),
  )
  // It says so once it goes for the lock again and again.
  const runs = Promise.race([new Promise((resolve) => proc.stdout.once("data", resolve)), ended])
  return { proc, ended, runs }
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

/** Whether the worker ended itself at its step. Windows has no signals: a process killed there ends with exit code 1. */
const killedItself = (end: { code: number | null; signal: NodeJS.Signals | null }) =>
  process.platform === "win32" ? end.code === 1 : end.signal === "SIGKILL"

function numbered(pid: number) {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

const lockOf = (dir: string, key: string) => path.join(dir, Hash.fast(key) + ".lock")

/** The lock of a process that has ended, which held it until then. */
async function abandon(lock: string, pid: number) {
  await fs.mkdir(lock, { recursive: true })
  await fs.writeFile(path.join(lock, "heartbeat"), "")
  await fs.writeFile(path.join(lock, "meta.json"), JSON.stringify({ ...JSON.parse(LockFs.owner("left")), pid }))
}

const everywhere = Global.layerWith(
  Object.fromEntries(["home", "data", "cache", "config", "state", "bin", "log"].map((name) => [name, os.tmpdir()])),
)
const withLock = {
  flock: (key: string, dir: string, run: () => Promise<void>) => Flock.withLock(key, run, { dir }),
  "effect-flock": (key: string, dir: string, run: () => Promise<void>) =>
    EffectFlock.Service.use((flock) => flock.withLock(Effect.promise(run), key, dir)).pipe(
      Effect.provide(AppNodeBuilder.build(EffectFlock.node, [[Global.node, everywhere]])),
      Effect.runPromise,
    ),
}

describe("a process killed while it takes, holds or gives back a lock", () => {
  for (const kind of kinds) {
    test(`${kind}: the next one gets the lock at once, wherever it was killed`, async () => {
      await using tmp = await tmpdir()
      const key = "crash:every-step"
      const pid = await endedPid()

      const killedAt = async (stopAt: number) => {
        const dir = path.join(tmp.path, String(stopAt))
        const lock = lockOf(dir, key)
        const leaveLock = () => abandon(lock, pid)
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
        return killedItself(first)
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
      expect(first.stderr).toBe("")
      expect(killedItself(first)).toBe(true)
      expect(await fs.readdir(lockOf(dir, key))).toEqual([])

      expect(await take(dir, key)).toBeLessThan(20_000)
      expect(await fs.readdir(dir)).toEqual([])
    }, 60_000)
  }

  for (const kind of kinds) {
    test(`${kind}: one that comes too late for an abandoned lock never deletes the next one`, async () => {
      await using tmp = await tmpdir()
      const key = "crash:late"
      const lock = lockOf(tmp.path, key)
      const events: string[] = []
      const third: { lease?: Flock.Lease } = {}
      const arrived = Promise.withResolvers<void>()
      await abandon(lock, await endedPid())

      // Every file call is the real one. The late one is only held still twice, while others take the lock as other
      // processes would: before it takes the breaker, and after it saw, holding the breaker, that there is no lock.
      const lstat = fs.lstat
      const looks = { breaker: 0, lock: 0, others: false }
      const asOthers = async (run: () => Promise<void>) => {
        looks.others = true
        await run()
        looks.others = false
      }
      const spy = spyOn(fs, "lstat").mockImplementation((async (file: string) => {
        if (looks.others) return lstat(file)
        if (file === lock + ".breaker" && looks.breaker++ === 0)
          await asOthers(() => Flock.withLock(key, async () => void events.push("second"), { dir: tmp.path }))
        const seen = await lstat(file).catch((error: unknown) => ({ error }))
        if (file === lock && looks.lock++ === 1)
          await asOthers(async () => {
            third.lease = await Flock.acquire(key, { dir: tmp.path })
            events.push("third")
            arrived.resolve()
          })
        if ("error" in seen) throw seen.error
        return seen
      }) as never)
      try {
        const late = withLock[kind](key, tmp.path, async () => void events.push("late"))
        await arrived.promise
        // Time for the late one to do what it is about to do.
        await Bun.sleep(300)
        events.push("third gives back")
        await third.lease?.release()
        await late
        expect(events).toEqual(["second", "third", "third gives back", "late"])
        expect(await fs.readdir(tmp.path)).toEqual([])
      } finally {
        spy.mockRestore()
      }
    }, 30_000)
  }

  for (const kind of kinds)
    for (const how of ["its process ends", "its heartbeat had stopped"] as const) {
      test(`${kind}: a lock given back while it is judged, where ${how}, is not the next one's`, async () => {
        await using tmp = await tmpdir()
        const key = "crash:judged"
        const lock = lockOf(tmp.path, key)
        const events: string[] = []
        const third: { lease?: Flock.Lease } = {}
        const arrived = Promise.withResolvers<void>()
        const living = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })
        const over = new Promise((resolve) => living.on("close", resolve))
        const held = how === "its process ends"
        // The first look finds the lock of a process that has ended, or one whose heartbeat stopped.
        await abandon(lock, held ? await endedPid() : living.pid!)
        const old = new Date(Date.now() - 120_000)
        if (!held) await fs.utimes(path.join(lock, "heartbeat"), old, old)

        // Every file call is the real one. While the one that judges holds the breaker, right after it read the owner,
        // that owner gives the lock back and ends, and the next process makes its own.
        const lstat = fs.lstat
        const readFile = fs.readFile
        const looks = { breaker: 0, owner: 0, others: false }
        const spies = [
          spyOn(fs, "lstat").mockImplementation((async (file: string) => {
            if (!looks.others && file === lock + ".breaker" && looks.breaker++ === 0 && held) {
              await fs.rm(lock, { recursive: true })
              await abandon(lock, living.pid!)
            }
            return lstat(file)
          }) as never),
          spyOn(fs, "readFile").mockImplementation((async (file: string, encoding: "utf8") => {
            const text = await readFile(file, encoding)
            if (looks.others || file !== path.join(lock, "meta.json") || looks.owner++ !== 1) return text
            looks.others = true
            await fs.rm(lock, { recursive: true })
            if (held) living.kill("SIGKILL")
            if (held) await over
            third.lease = await Flock.acquire(key, { dir: tmp.path })
            events.push("next")
            looks.others = false
            arrived.resolve()
            return text
          }) as never),
        ]
        try {
          const judging = withLock[kind](key, tmp.path, async () => void events.push("judging"))
          await arrived.promise
          // Time for the one that judges to do what it is about to do.
          await Bun.sleep(300)
          events.push("next gives back")
          await third.lease?.release()
          await judging
          expect(events).toEqual(["next", "next gives back", "judging"])
          expect(await fs.readdir(tmp.path)).toEqual([])
        } finally {
          spies.forEach((spy) => spy.mockRestore())
          living.kill("SIGKILL")
        }
      }, 30_000)
    }

  test("two living processes never hold it, while others are killed at random", async () => {
    await using tmp = await tmpdir()
    const loop = {
      active: path.join(tmp.path, "active"),
      clash: path.join(tmp.path, "clash"),
      taken: path.join(tmp.path, "taken"),
    }
    const input = { key: "crash:random", dir: path.join(tmp.path, "locks"), loop }
    const taken = async () => (await fs.readFile(loop.taken, "utf8").catch(() => "")).split("\n").length
    // Ten seconds, and on a machine too busy to take it often enough in them, as long as that needs.
    const until = Date.now() + 10_000
    const on = async () => Date.now() < until || (Date.now() < until + 50_000 && (await taken()) <= 20)
    const lock = lockOf(input.dir, input.key)
    const base = path.basename(lock)
    const picture = async () => {
      const names = await fs.readdir(input.dir).catch(() => [] as string[])
      return (
        await Promise.all(
          names.map(async (name) => {
            const file = path.join(input.dir, name)
            const entry = await fs.lstat(file).catch(() => undefined)
            const to = await fs.readlink(file).catch(() => undefined)
            const inside = await fs.readdir(file).catch((err) => [String(err.code)])
            const seen = await LockFs.inspect(file).catch((err) => ({ error: String(err.code ?? err) }) as never)
            const now = Date.now()
            const short = (text: string) => text.replaceAll(base, "L").replace(/[0-9a-f-]{28}([0-9a-f]{8})/g, "$1")
            return [
              short(name),
              entry?.isSymbolicLink() ? "link>" + short(path.basename(to ?? "?")) : entry?.isDirectory() ? "dir" : "gone",
              "[" + inside.join(",") + "]",
              seen
                ? (seen.ownerless ? "OWNERLESS" : "pid " + seen.owner?.pid + (seen.owner && numbered(seen.owner.pid) ? " lives" : " ended")) +
                  ` changed ${Math.round(now - seen.changed)} beat ${Math.round(now - seen.heartbeat)}` +
                  (LockFs.abandoned(seen, 60_000) ? " ABANDONED" : "")
                : "nothing",
            ].join(" ")
          }),
        )
      ).sort()
    }
    const watching = { on: true }
    const watch = (async () => {
      let last = { count: 0, at: Date.now() }
      while (watching.on) {
        const count = await taken()
        if (count !== last.count) {
          if (Date.now() - last.at > 2_000) console.log("WENT ON after", Date.now() - last.at, "taken", count)
          last = { count, at: Date.now() }
        }
        if (Date.now() - last.at > 1_500) {
          console.log("STALL", Date.now() - last.at, "ms, taken", count)
          for (const line of await picture()) console.log("  S", line)
          await Bun.sleep(900)
        }
        await Bun.sleep(100)
      }
    })()
    const slot = async (index: number) => {
      const kind = kinds[index % 2]
      const run = start({ ...input, kind })
      // On a busy machine the start alone can take longer than its life after it.
      await run.runs
      await Bun.sleep(Math.random() * 1_200)
      run.proc.kill("SIGKILL")
      expect(await run.ended).toEqual({ code: null, signal: "SIGKILL", stderr: "" })
      if (await on()) await slot(index)
    }
    await Promise.all([0, 1, 2, 3, 4, 5].map(slot))

    expect(await fs.readFile(loop.clash, "utf8").catch(() => "")).toBe("")
    // Both implementations got through, many times.
    expect(await taken()).toBeGreaterThan(20)
    // The last ones were killed too: whatever they left, the next one gets the lock at once.
    watching.on = false
    await watch
    await fs.rm(loop.active, { force: true })
    const left = await picture()
    const waited = await take(input.dir, input.key)
    console.log("LAST", waited, "taken", await taken(), "of", Date.now() - until + 10_000, "ms")
    if (waited > 1_000) for (const line of left) console.log("  L", line)
    expect(waited).toBeLessThan(LockFs.OWNERLESS_MS / 2)
  }, 90_000)
})
