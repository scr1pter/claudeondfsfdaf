import { readFileSync, readlinkSync } from "fs"
// The module object, not named imports, so the lock's file calls can be replaced in tests (spyOn) to inject errors.
import fs from "fs/promises"
import os from "os"
import path from "path"
import { Option, Schema } from "effect"

// How the two lock implementations, flock.ts and effect-flock.ts, treat a file system error, and how they make a lock
// and judge one that is already there. Both read these rules from here, so they retry, ignore and report the same
// errors, and never disagree about whether a lock is free.
//
// A lock is a folder, `<hash>.lock`, with its owner in meta.json and a heartbeat file. A process first fills a folder of
// its own, `<hash>.lock.<token>`, then makes `<hash>.lock` a link to it: the lock never exists without its owner. An
// older Vector makes the folder first and writes the owner into it after, and so does this one where the file system has
// no links; a process stopped between the two leaves a lock folder that names nobody.
export namespace LockFs {
  /** How long a lock file operation keeps retrying an error that clears by itself before it reports it. */
  export const TRANSIENT_WINDOW_MS = 2_000
  export const TRANSIENT_BASE_DELAY_MS = 10
  export const TRANSIENT_MAX_DELAY_MS = 250

  // Windows reports a path whose delete is still pending as EPERM (ACCESS_DENIED), a file another process holds open as
  // EBUSY (SHARING_VIOLATION or DELETE_PENDING), and a directory whose entries are still being deleted as ENOTEMPTY.
  // They clear once the other handle closes, usually within milliseconds. EMFILE and ENFILE clear once descriptors are
  // freed. A lock root that is really unwritable also reports EPERM on Windows, so these are retried for a short window
  // and then reported, never left to the five-minute lock timeout. EACCES is reported at once.
  const transient = new Set(["EBUSY", "EPERM", "ENOTEMPTY", "EMFILE", "ENFILE"])
  // The path, or a directory on the way to it, no longer exists.
  const gone = new Set(["ENOENT", "ENOTDIR"])

  function field(value: unknown, key: string): unknown {
    if (typeof value !== "object" || value === null) return undefined
    return Reflect.get(value, key)
  }

  /** The errno code of a Node error, or of the system error inside an Effect PlatformError. */
  export function code(err: unknown): string | undefined {
    const direct = field(err, "code")
    if (typeof direct === "string") return direct
    const nested = field(field(field(err, "reason"), "cause"), "code")
    if (typeof nested === "string") return nested
    return undefined
  }

  // An Effect PlatformError's reason tag, for an error that carries no errno code.
  function tag(err: unknown) {
    const value = field(field(err, "reason"), "_tag")
    return typeof value === "string" ? value : undefined
  }

  export function isGone(err: unknown) {
    const value = code(err)
    return value ? gone.has(value) : tag(err) === "NotFound"
  }

  export function isTransient(err: unknown) {
    const value = code(err)
    return value ? transient.has(value) : tag(err) === "Busy"
  }

  export function isExists(err: unknown) {
    const value = code(err)
    return value ? value === "EEXIST" : tag(err) === "AlreadyExists"
  }

  export function nextDelay(delay: number) {
    return Math.min(TRANSIENT_MAX_DELAY_MS, delay * 2)
  }

  /** The error's message, with its errno code when the message does not already name it. */
  export function describe(err: unknown) {
    const text = err instanceof Error ? err.message : String(err)
    const value = code(err)
    return value && !text.includes(value) ? `${text} (${value})` : text
  }

  export function compromised(lockDir: string, detail: string) {
    return `Lock compromised at ${lockDir}: ${detail}`
  }

  /**
   * Why an exclusive create of the lock's heartbeat or meta.json file failed, and, when deleting the lock dir after it
   * failed too, why.
   */
  export function writeFailed(name: string, err: unknown, removal?: { readonly error: unknown }) {
    const detail = isExists(err) ? `${name} already existed` : `${name} could not be created: ${describe(err)}`
    return removal ? `${detail}; removing the lock dir failed: ${describe(removal.error)}` : detail
  }

  export function notRemoved(lockDir: string, err: unknown) {
    return `Lock dir ${lockDir} could not be removed on release: ${describe(err)}`
  }

  /**
   * How long a lock folder that names no owner is left to the process that may still be writing it, which takes a few
   * milliseconds. Counted from the last change to the folder.
   */
  export const OWNERLESS_MS = 5_000

  // createdAt and token are for people and for the release, so a lock is judged without them.
  const Owner = Schema.Struct({
    token: Schema.optional(Schema.String),
    pid: Schema.Number,
    hostname: Schema.String,
    machine: Schema.optional(Schema.String),
    started: Schema.optional(Schema.Number),
  })
  const decodeJson = Schema.decodeUnknownOption(Schema.UnknownFromJsonString)
  const decodeOwner = Schema.decodeUnknownOption(Owner)

  export function wall() {
    return performance.timeOrigin + performance.now()
  }

  // Where this process's id can be looked up. On Linux two processes with one host name may not see each other's ids (a
  // container, a sandbox), so the running kernel and its process namespace are named; undefined when they cannot be read.
  function machine() {
    if (process.platform !== "linux") return `${process.platform}:${os.hostname()}`
    try {
      return `${readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()}:${readlinkSync("/proc/self/ns/pid")}`
    } catch {
      return undefined
    }
  }

  // What Linux says of a process: when it started, in clock ticks since the computer did, and whether it is a zombie, one
  // that has ended and that its parent has not asked about yet. The program's name comes before the fields read here, in
  // parentheses, and may hold any character. A zombie with threads left is still ending.
  function running(pid: number) {
    if (process.platform !== "linux") return undefined
    try {
      const fields = readFileSync(`/proc/${pid}/stat`, "utf8")
        .replace(/^.*\) /s, "")
        .split(" ")
      const started = Number(fields[19])
      return {
        zombie: fields[0] === "Z" && fields[17] === "1",
        started: Number.isSafeInteger(started) ? started : undefined,
      }
    } catch {
      return undefined
    }
  }

  /** The meta.json text by which this process owns a lock. */
  export function owner(token: string) {
    return JSON.stringify(
      {
        token,
        pid: process.pid,
        started: running(process.pid)?.started,
        hostname: os.hostname(),
        machine: machine(),
        createdAt: new Date().toISOString(),
      },
      null,
      2,
    )
  }

  // Whether the owner's process has ended, which only the same process table can prove: it has no such process, or on
  // Linux a zombie or one that started at another time. Elsewhere an id in use may belong to another program by now, on
  // Windows soon after, and macOS says nothing of a zombie: then the heartbeat decides, as it always did.
  function ended(value: typeof Owner.Type) {
    if (!Number.isSafeInteger(value.pid) || value.pid <= 0) return false
    // An older Vector named only the host, which is enough on macOS alone: Linux has process namespaces, and WSL gives
    // its processes the Windows host's name.
    const here = value.machine
      ? value.machine === machine()
      : process.platform === "darwin" && value.hostname === os.hostname()
    if (!here) return false
    try {
      process.kill(value.pid, 0)
    } catch (err) {
      if (code(err) === "ESRCH") return true
    }
    const now = running(value.pid)
    if (!now) return false
    return now.zombie || (value.started !== undefined && now.started !== undefined && value.started !== now.started)
  }

  export interface Seen {
    readonly ownerless: boolean
    readonly owner: typeof Owner.Type | undefined
    readonly heartbeat: number
    readonly changed: number
  }

  async function present<T>(run: Promise<T>) {
    return run.catch((err: unknown) => {
      if (isGone(err)) return undefined
      throw err
    })
  }

  /**
   * What the lock at this path says of itself, or undefined when there is none. The owner is read last: a process that
   * writes into the folder meanwhile is seen.
   */
  export async function inspect(target: string): Promise<Seen | undefined> {
    // Not followed, so that a link whose folder is gone still counts as a lock (without an owner).
    const entry = await present(fs.lstat(target))
    if (!entry) return undefined
    const heartbeat = await present(fs.stat(path.join(target, "heartbeat")))
    const meta = await present(fs.stat(path.join(target, "meta.json")))
    const text = await present(fs.readFile(path.join(target, "meta.json"), "utf8"))
    // A lock given back while it was read here is not one that never got an owner, nor the next one's.
    if ((!heartbeat || text === undefined) && (await present(fs.lstat(target)))?.mtimeMs !== entry.mtimeMs)
      return inspect(target)
    // Text that is no JSON was cut off while it was written: the owner never got the lock.
    const written = text === undefined ? Option.none() : decodeJson(text)
    return {
      ownerless: Option.isNone(written),
      owner: Option.getOrUndefined(Option.flatMap(written, decodeOwner)),
      heartbeat: heartbeat?.mtimeMs ?? meta?.mtimeMs ?? entry.mtimeMs,
      changed: Math.max(entry.mtimeMs, heartbeat?.mtimeMs ?? 0, meta?.mtimeMs ?? 0),
    }
  }

  /**
   * Whether nobody holds this lock any more: its process has ended, its heartbeat stopped staleMs ago, or it never got
   * an owner. The one rule by which a lock is taken from its owner.
   */
  export function abandoned(seen: Seen, staleMs: number) {
    if (seen.ownerless) return wall() - seen.changed > Math.min(staleMs, OWNERLESS_MS)
    return (seen.owner !== undefined && ended(seen.owner)) || wall() - seen.heartbeat > staleMs
  }

  /**
   * What to delete to clear away the lock at this path that was judged abandoned, or undefined when it is not that one any
   * more. Its owner may have given it back since it was read, and another process may have made the next one. Only for the
   * holder of its breaker.
   */
  export async function claim(target: string, judged: Seen, token: string, staleMs: number) {
    // Settled before the lock is read again: an owner that is gone by then cannot give back what is read.
    const over = judged.ownerless || (judged.owner !== undefined && ended(judged.owner))
    const same = (seen: Seen | undefined) =>
      seen !== undefined &&
      seen.ownerless === judged.ownerless &&
      seen.owner?.token === judged.owner?.token &&
      seen.owner?.pid === judged.owner?.pid
    const seen = await inspect(target)
    if (!seen || !same(seen) || !abandoned(seen, staleMs)) return undefined
    if (over) return target
    // The owner may be living, and late after the computer slept: it can give its lock back at any moment. Moved aside,
    // what was taken no longer changes, and can be looked at before it is deleted.
    const aside = `${target}.${token}.aside`
    await fs.rename(target, aside)
    if (same(await inspect(aside).catch(() => undefined))) return aside
    await giveBack(aside, target)
    return undefined
  }

  // Puts a lock back that belongs to another process. Never replaces one made meanwhile.
  async function giveBack(aside: string, target: string) {
    const to = await fs.readlink(aside).catch(() => undefined)
    if (to === undefined) return void (await fs.rename(aside, target).catch(() => undefined))
    await fs.symlink(to, target, "junction").catch(() => undefined)
    await fs.rm(aside, { recursive: true, force: true }).catch(() => undefined)
  }

  /** Whether the lock at this path names another owner than this token. */
  export async function heldByOther(target: string, token: string) {
    const seen = await inspect(target).catch(() => undefined)
    return seen?.owner !== undefined && seen.owner.token !== token
  }

  /** The folder an attempt fills with its owner before it links the lock to it. */
  export function prepared(lockDir: string, token: string) {
    return `${lockDir}.${token}`
  }

  /**
   * Makes the lock a link to the prepared folder: true when this call made it, false when the lock exists already in
   * whatever form. Never replaces anything. Fails where the file system has no links.
   */
  export async function link(folder: string, target: string) {
    // Windows lets every user make a junction, which names its folder in full. A plain link names its neighbour, so it
    // stays right when the lock folder is reached by another path.
    const to = process.platform === "win32" ? path.resolve(folder) : path.basename(folder)
    try {
      await fs.symlink(to, target, "junction")
      return true
    } catch (err) {
      if (isExists(err)) return false
      throw err
    }
  }

  /**
   * Deletes the prepared folders of this lock whose processes ended before they could, and abandoned locks they had moved
   * aside. Best effort: they hold nothing.
   * Only for the lock's owner right after it took the lock from an ended process, so no lock links to them.
   */
  export async function sweep(lockDir: string, staleMs: number) {
    const parent = path.dirname(lockDir)
    const names = await fs.readdir(parent).catch(() => [])
    await Promise.all(
      names
        .filter((name) => name.startsWith(path.basename(lockDir) + ".") && !name.endsWith(".breaker"))
        .map(async (name) => {
          const seen = await inspect(path.join(parent, name))
          if (seen && abandoned(seen, staleMs)) await fs.rm(path.join(parent, name), { recursive: true, force: true })
        }),
    ).catch(() => undefined)
  }
}
