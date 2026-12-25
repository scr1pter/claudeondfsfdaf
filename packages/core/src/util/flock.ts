import path from "path"
import { randomBytes, randomUUID } from "crypto"
// The module object, not named imports, so the lock's file calls can be replaced in tests (spyOn) to inject errors.
import fs from "fs/promises"
import { Hash } from "./hash"
import { LockFs } from "./lock-fs"
import { Effect } from "effect"

export type FlockGlobal = {
  state: string
}

export namespace Flock {
  let global: FlockGlobal | undefined

  export function setGlobal(g: FlockGlobal) {
    global = g
  }

  const root = () => {
    if (!global) throw new Error("Flock global not set")
    return path.join(global.state, "locks")
  }

  // Defaults for callers that do not provide timing options.
  const defaultOpts = {
    staleMs: 60_000,
    timeoutMs: 5 * 60_000,
    baseDelayMs: 100,
    maxDelayMs: 2_000,
  }

  export interface WaitEvent {
    key: string
    attempt: number
    delay: number
    waited: number
  }

  export type Wait = (input: WaitEvent) => void | Promise<void>

  export interface Options {
    dir?: string
    signal?: AbortSignal
    staleMs?: number
    timeoutMs?: number
    baseDelayMs?: number
    maxDelayMs?: number
    onWait?: Wait
  }

  type Opts = {
    staleMs: number
    timeoutMs: number
    baseDelayMs: number
    maxDelayMs: number
  }

  type Owned = {
    acquired: true
    startHeartbeat: (intervalMs?: number) => void
    release: () => Promise<void>
  }

  export interface Lease {
    release: () => Promise<void>
    [Symbol.asyncDispose]: () => Promise<void>
  }

  function code(err: unknown) {
    if (typeof err !== "object" || err === null || !("code" in err)) return
    const value = err.code
    if (typeof value !== "string") return
    return value
  }

  function sleep(ms: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason ?? new Error("Aborted"))
        return
      }

      let timer: NodeJS.Timeout | undefined

      const done = () => {
        signal?.removeEventListener("abort", abort)
        resolve()
      }

      const abort = () => {
        if (timer) {
          clearTimeout(timer)
        }
        signal?.removeEventListener("abort", abort)
        reject(signal?.reason ?? new Error("Aborted"))
      }

      signal?.addEventListener("abort", abort, { once: true })
      timer = setTimeout(done, ms)
    })
  }

  function jitter(ms: number) {
    const j = Math.floor(ms * 0.3)
    const d = Math.floor(Math.random() * (2 * j + 1)) - j
    return Math.max(0, ms + d)
  }

  function mono() {
    return performance.now()
  }

  // Runs one file operation, retrying an error that clears by itself (LockFs.isTransient) for a short window, with the
  // same delays as effect-flock.ts.
  async function retryTransient<T>(run: () => Promise<T>) {
    const start = mono()
    let delay = LockFs.TRANSIENT_BASE_DELAY_MS
    while (true) {
      try {
        return await run()
      } catch (err) {
        if (!LockFs.isTransient(err) || mono() - start >= LockFs.TRANSIENT_WINDOW_MS) throw err
        await sleep(delay)
        delay = LockFs.nextDelay(delay)
      }
    }
  }

  /**
   * Recursive delete. A path that is already gone counts as removed, and an error that clears by itself is retried for
   * a short window. Any other error, or one that does not clear, is thrown: a lock dir left behind makes every other
   * process wait until it turns stale.
   */
  async function removeDir(target: string) {
    try {
      await retryTransient(() => fs.rm(target, { recursive: true, force: true }))
    } catch (err) {
      if (!LockFs.isGone(err)) throw err
    }
  }

  /**
   * Atomic mkdir — returns true if created, false if it already exists. An error that clears by itself is retried for
   * a short window; any other error, or one that does not clear, is thrown.
   */
  async function exclusiveMkdir(dir: string) {
    try {
      await retryTransient(() => fs.mkdir(dir, { mode: 0o700 }))
      return true
    } catch (err) {
      if (LockFs.isExists(err)) return false
      throw err
    }
  }

  /**
   * Write with exclusive create — throws an error naming the lock dir and the failure if it fails, and takes the lock dir
   * away unless another process has made it its own meanwhile.
   */
  async function exclusiveWrite(lockDir: string, name: string, content: string, token: string) {
    try {
      await fs.writeFile(path.join(lockDir, name), content, { flag: "wx" })
    } catch (cause) {
      const removal = (await LockFs.heldByOther(lockDir, token))
        ? undefined
        : await removeDir(lockDir).then(
            () => undefined,
            (error: unknown) => ({ error }),
          )
      throw new Error(LockFs.compromised(lockDir, LockFs.writeFailed(name, cause, removal)), { cause })
    }
  }

  async function tryAcquireLockDir(lockDir: string, opts: Opts): Promise<Owned | { acquired: false }> {
    const token = randomUUID?.() ?? randomBytes(16).toString("hex")
    const owner = LockFs.owner(token)
    const prepared = LockFs.prepared(lockDir, token)
    let made: Promise<void> | undefined

    // The folder with this attempt's owner in it, made once, when a lock turns out to be free.
    const prepare = async () => {
      await fs.mkdir(prepared, { mode: 0o700 })
      await fs.writeFile(path.join(prepared, "heartbeat"), "", { flag: "wx" })
      await fs.writeFile(path.join(prepared, "meta.json"), owner, { flag: "wx" })
    }

    // Best effort: the folder holds nothing by itself, and a later owner of the lock sweeps what is left of it.
    const discard = async () => {
      if (made) await removeDir(prepared).catch(() => undefined)
    }

    // Makes the lock dir (or breaker) with its owner in it, and returns the folder the owner is in, or nothing when the
    // lock exists already. Anything in the way of the link, a file system without links above all, leaves it to the two
    // steps after it, which report their own errors.
    const create = async (target: string) => {
      const linked = await (made ??= prepare()).then(() => LockFs.link(prepared, target)).catch(() => undefined)
      if (linked !== undefined) return linked ? prepared : undefined
      if (!(await exclusiveMkdir(target))) return
      await exclusiveWrite(target, "heartbeat", "", token)
      await exclusiveWrite(target, "meta.json", owner, token)
      return target
    }

    // Makes the target ours, taking it from an owner that is gone. Only the holder of the target's breaker may delete a
    // target that is not its own, and only one it finds abandoned while it holds the breaker. Where it finds none, the
    // lock was taken over and given back meanwhile, and anyone may be making the next one, so it deletes nothing and has
    // to make its own like everyone else. A breaker is taken the same way, so one left by a process that ended in here
    // is no obstacle either.
    const take = async (target: string): Promise<string | undefined> => {
      const seen = await retryTransient(() => LockFs.inspect(target))
      if (!seen) return create(target)
      if (!LockFs.abandoned(seen, opts.staleMs)) return

      const breaker = target + ".breaker"
      if (!(await take(breaker))) return

      try {
        const current = await retryTransient(() => LockFs.inspect(target))
        if (current && !LockFs.abandoned(current, opts.staleMs)) return
        if (current) {
          const left = await retryTransient(() => LockFs.claim(target, current, token, opts.staleMs))
          if (!left) return
          await removeDir(left)
        }
        const folder = await create(target)
        if (folder && target === lockDir) await LockFs.sweep(lockDir, opts.staleMs)
        return folder
      } finally {
        // Tolerant on purpose: by now the target may be ours. Throwing would leave it to every contender to wait out a
        // lock nobody uses. A breaker left behind is taken like any other, and that reports one it cannot delete.
        await removeDir(breaker).catch(() => undefined)
      }
    }

    const folder = await take(lockDir).catch(async (err: unknown) => {
      await discard()
      throw err
    })
    if (folder !== prepared) await discard()
    if (!folder) return { acquired: false }

    const metaPath = path.join(lockDir, "meta.json")
    const heartbeatPath = path.join(folder, "heartbeat")

    let timer: NodeJS.Timeout | undefined

    const startHeartbeat = (intervalMs = Math.max(100, Math.floor(opts.staleMs / 3))) => {
      if (timer) return
      // Heartbeat prevents long critical sections from being evicted as stale.
      timer = setInterval(() => {
        const t = new Date()
        void fs.utimes(heartbeatPath, t, t).catch(() => undefined)
      }, intervalMs)
      timer.unref?.()
    }

    const release = async () => {
      if (timer) {
        clearInterval(timer)
        timer = undefined
      }

      const current = await fs
        .readFile(metaPath, "utf8")
        .then((raw) => {
          const parsed = JSON.parse(raw)
          if (!parsed || typeof parsed !== "object") return {}
          return {
            token: "token" in parsed && typeof parsed.token === "string" ? parsed.token : undefined,
          }
        })
        .catch((err) => {
          const errCode = code(err)
          if (errCode === "ENOENT" || errCode === "ENOTDIR") {
            throw new Error("Refusing to release: lock is compromised (metadata missing).")
          }
          if (err instanceof SyntaxError) {
            throw new Error("Refusing to release: lock is compromised (metadata invalid).")
          }
          throw err
        })
      // Token check prevents deleting a lock that was re-acquired by another process.
      if (current.token !== token) {
        throw new Error("Refusing to release: lock token mismatch (not the owner).")
      }

      await removeDir(lockDir).catch((cause: unknown) => {
        throw new Error(LockFs.notRemoved(lockDir, cause), { cause })
      })
      await discard()
    }

    return {
      acquired: true,
      startHeartbeat,
      release,
    }
  }

  async function acquireLockDir(
    lockDir: string,
    input: { key: string; onWait?: Wait; signal?: AbortSignal },
    opts: Opts,
  ) {
    const stop = mono() + opts.timeoutMs
    let attempt = 0
    let waited = 0
    let delay = opts.baseDelayMs

    while (true) {
      input.signal?.throwIfAborted()

      const res = await tryAcquireLockDir(lockDir, opts)
      if (res.acquired) {
        return res
      }

      if (mono() > stop) {
        throw new Error(`Timed out waiting for lock: ${input.key}`)
      }

      attempt += 1
      const ms = jitter(delay)
      await input.onWait?.({
        key: input.key,
        attempt,
        delay: ms,
        waited,
      })
      await sleep(ms, input.signal)
      waited += ms
      delay = Math.min(opts.maxDelayMs, Math.floor(delay * 1.7))
    }
  }

  export async function acquire(key: string, input: Options = {}): Promise<Lease> {
    input.signal?.throwIfAborted()
    const cfg: Opts = {
      staleMs: input.staleMs ?? defaultOpts.staleMs,
      timeoutMs: input.timeoutMs ?? defaultOpts.timeoutMs,
      baseDelayMs: input.baseDelayMs ?? defaultOpts.baseDelayMs,
      maxDelayMs: input.maxDelayMs ?? defaultOpts.maxDelayMs,
    }
    const dir = input.dir ?? root()

    await fs.mkdir(dir, { recursive: true })
    const lockfile = path.join(dir, Hash.fast(key) + ".lock")
    const lock = await acquireLockDir(
      lockfile,
      {
        key,
        onWait: input.onWait,
        signal: input.signal,
      },
      cfg,
    )
    lock.startHeartbeat()

    const release = () => lock.release()
    return {
      release,
      [Symbol.asyncDispose]() {
        return release()
      },
    }
  }

  export async function withLock<T>(key: string, fn: () => Promise<T>, input: Options = {}) {
    await using _ = await acquire(key, input)
    input.signal?.throwIfAborted()
    return await fn()
  }

  export const effect = Effect.fn("Flock.effect")(function* (key: string, input: Options = {}) {
    return yield* Effect.acquireRelease(
      Effect.promise((signal) => Flock.acquire(key, { ...input, signal })).pipe(
        Effect.withSpan("Flock.acquire", {
          attributes: { key },
        }),
      ),
      (lock) => Effect.promise(() => lock.release()).pipe(Effect.withSpan("Flock.release")),
    ).pipe(Effect.asVoid)
  })
}
