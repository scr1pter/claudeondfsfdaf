import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync, readlinkSync } from "node:fs"
import path from "node:path"
import { Effect } from "effect"
import { untrustedChildEnvironment } from "../child-environment"

export * as PtyProcess from "./process"

/**
 * Whether a terminal library's pid may be signalled or probed. The pid comes from the library unchecked (bun-pty reports
 * -1 until it has one), and `process.kill` reads 0 or less as a process group or every process: 0 would probe and then
 * kill the engine's own group, -1 every process the user may signal.
 */
export function usable(pid: number) {
  return Number.isInteger(pid) && pid > 0
}

/** Whether the process still runs. Signal 0 sends nothing; EPERM means it runs as someone else. */
export function alive(pid: number) {
  if (!usable(pid)) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === "EPERM"
  }
}

/**
 * Sends a signal to a terminal's program and its process group: a terminal's program leads a session of its own, so
 * the group holds what it started (a dev server's workers, a watcher). Falls back to the program alone. Nothing on
 * Windows, where closing the terminal ends its console's processes, and nothing for a pid that is not usable.
 * Returns whether a signal was sent.
 */
export function signal(pid: number, name: "SIGINT" | "SIGTERM" | "SIGKILL") {
  if (process.platform === "win32" || !usable(pid)) return false
  try {
    process.kill(-pid, name)
    return true
  } catch {
    try {
      process.kill(pid, name)
      return true
    } catch {
      return false
    }
  }
}

/** What the system tells of a process. `holder`: the process group that holds its terminal. */
type Row = {
  readonly pid: number
  readonly parent: number
  readonly group: number
  readonly holder: number
  readonly state: string
  readonly name: string
}

/**
 * One process, or all of them: from /proc on Linux, else from `/bin/ps` with the untrusted-child environment, never a
 * `ps` found on PATH, which a repository's folder may lead with (F8). None where they cannot be read, and on Windows.
 */
function look(pid?: number): readonly Row[] {
  if (process.platform === "win32" || (pid !== undefined && !usable(pid))) return []
  // A login shell's name starts with a dash, and macOS gives the whole path.
  const named = (name: string) => path.basename(name).replace(/^-/, "").toLowerCase()
  if (process.platform === "linux")
    return (pid === undefined ? (attempt(() => readdirSync("/proc")) ?? []) : [String(pid)]).flatMap((entry) => {
      if (!/^\d+$/.test(entry)) return []
      // The name stands in brackets and may hold any character, brackets too.
      const [, name, rest] =
        /^\d+ \((.*)\) (.*)$/s.exec(attempt(() => readFileSync(`/proc/${entry}/stat`, "utf8")) ?? "") ?? []
      if (rest === undefined) return []
      const [state, parent, group, , , holder] = rest.split(" ")
      return [
        {
          pid: Number(entry),
          parent: Number(parent),
          group: Number(group),
          holder: Number(holder),
          state,
          name: named(name),
        },
      ]
    })
  const columns = ["pid", "ppid", "pgid", "tpgid", "stat", "comm"].flatMap((column) => ["-o", `${column}=`])
  return (system("/bin/ps", [...(pid === undefined ? ["-ax"] : ["-p", String(pid)]), ...columns]) ?? "")
    .split("\n")
    .flatMap((line) => {
      const [, pid, parent, group, holder, state, name] =
        /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(\S+)\s+(.*?)\s*$/.exec(line) ?? []
      if (name === undefined) return []
      return [
        {
          pid: Number(pid),
          parent: Number(parent),
          group: Number(group),
          holder: Number(holder),
          state,
          name: named(name),
        },
      ]
    })
}

function system(file: string, args: string[]) {
  return attempt(() =>
    execFileSync(file, args, {
      encoding: "utf8",
      timeout: 2000,
      env: untrustedChildEnvironment(),
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  )
}

function attempt<T>(read: () => T) {
  try {
    return read()
  } catch {
    return
  }
}

/**
 * The terminal's foreground process group: the job an interactive shell runs right now (its own group, apart from the
 * shell's), or the program's own group when nothing else holds the terminal. The program's pid when that cannot be read.
 * Never on Windows.
 */
export function foreground(pid: number) {
  const group = look(pid)[0]?.holder ?? -1
  return usable(group) ? group : pid
}

/**
 * Whether a terminal's shell reads what is typed there itself: no job it runs holds the terminal, and no program took
 * its place (`exec`). False when that cannot be read, and on Windows.
 */
export function prompting(pid: number, shell: string) {
  const row = look(pid)[0]
  return row !== undefined && row.holder === pid && row.name === shell
}

/** Shells that wait at their prompt in a read of the terminal or in a wait for it with no time limit. */
const SHELLS = new Set(["ash", "bash", "dash", "ksh", "ksh93", "mksh", "sh", "zsh"])
/** Shells that may wait otherwise. */
const OTHERS = new Set(["fish", "nu", "pwsh", "tcsh"])

/**
 * Whether a terminal's shell has come to the end of what was typed there and waits for more, as far as the system
 * tells: it is at its prompt (see prompting) and asleep. False when that cannot be read, and on Windows.
 */
export function waiting(pid: number, shell: string) {
  const row = look(pid)[0]
  return row !== undefined && row.holder === pid && row.name === shell && waits(row, () => look()) !== "no"
}

/**
 * Whether a shell that holds its terminal waits for the next line. `surely`: only Linux tells what a process sleeps in.
 * `maybe`: it sleeps and is alone in its group, where `$(...)` runs too.
 */
function waits(shell: Row, all: () => readonly Row[]) {
  if (!/^[SI]/.test(shell.state)) return "no"
  const listens = process.platform === "linux" ? listening(shell.pid) : undefined
  if (listens) return "surely"
  if (listens === false && SHELLS.has(shell.name)) return "no"
  const group = all().filter((row) => row.group === shell.pid && !row.state.startsWith("Z"))
  if (group.length !== 1) return "no"
  const channel = process.platform === "linux" ? attempt(() => readFileSync(`/proc/${shell.pid}/wchan`, "utf8")) : ""
  // Asleep in a wait for another process, for a signal, for what one prints or for a time.
  return /^(?:do_wait|sigsuspend|anon_pipe|pipe_|hrtimer|do_nanosleep)/.test(channel ?? "") ? "no" : "maybe"
}

// The system calls a shell waits for a key in, by their numbers.
const CALLS =
  process.arch === "arm64"
    ? { read: 63, select: [72], poll: -1, ppoll: 73 }
    : { read: 0, select: [23, 270], poll: 7, ppoll: 271 }

// What a process on Linux sleeps in: a read of a terminal, by the most it takes, or a wait for input that has no time
// limit, as readline's has none and that of `read -t` has one. Undefined where the system does not say.
function listening(pid: number): number | "wait" | false | undefined {
  const call = attempt(() => readFileSync(`/proc/${pid}/syscall`, "utf8"))
    ?.trim()
    .split(" ")
  if (!call) return
  const [number, first, , third, , fifth] = call
  const limitless = (free: boolean) => free && "wait"
  // Not asleep in one.
  if (fifth === undefined) return false
  if (Number(number) === CALLS.read)
    return (
      /^\/dev\/(?:pts\/|tty)/.test(attempt(() => readlinkSync(`/proc/${pid}/fd/${Number(first)}`)) ?? "") &&
      Number(third)
    )
  if (CALLS.select.includes(Number(number))) return limitless(Number(fifth) === 0)
  if (Number(number) === CALLS.ppoll) return limitless(Number(third) === 0)
  return limitless(Number(number) === CALLS.poll && BigInt.asIntN(32, BigInt(third)) < 0n)
}

/**
 * Whether a shell waits for a line as it does at its prompt: with a line editor, or as dash, which has none, for 8,192
 * letters at once. `read x` takes fewer, and `read -e` has the editor too. Undefined but on Linux.
 */
export function editing(pid: number) {
  const listens = process.platform === "linux" && usable(pid) ? listening(pid) : undefined
  return listens === undefined ? undefined : listens === "wait" || (listens !== false && listens >= 8_192)
}

/**
 * Who reads what is typed in a terminal whose program is a shell. `places`: the processes from that shell down to the
 * one that holds the terminal, each with the folder it is in where that can be read: a shell started by a typed line
 * reads the next ones, and once it ends the one above it does. `waits`: whether the last of them is a shell that has
 * come to the end of what was typed (see waits). Never on Windows.
 */
export function reader(pid: number, shell: string) {
  const listed = process.platform === "linux" ? undefined : look()
  const row = (pid: number) => (listed ? listed.find((row) => row.pid === pid) : look(pid)[0])
  const program = row(pid)
  const last = program && row(program.holder)
  const above = (at: Row | undefined, most = 50): readonly number[] | undefined => {
    if (!at || most === 0) return
    if (at.pid === pid) return [pid]
    const found = above(row(at.parent), most - 1)
    return found && [...found, at.pid]
  }
  const pids = above(last) ?? [pid, ...(last ? [last.pid] : [])]
  const known = last && (last.name === shell || SHELLS.has(last.name) || OTHERS.has(last.name))
  const waited = known ? waits(last, () => listed ?? look()) : "no"
  // Read after that, so they are where the shell came to.
  const at = folders(pids)
  return {
    places: pids.map((pid) => ({ pid, folder: at.get(pid) })),
    waits: at.has(pids[pids.length - 1]) ? waited : "no",
  }
}

// The folders processes are in, where that can be read.
function folders(pids: readonly number[]) {
  const usables = pids.filter(usable)
  if (process.platform === "win32" || usables.length === 0) return new Map<number, string>()
  if (process.platform === "linux")
    return new Map(
      usables.flatMap((pid) => {
        const folder = attempt(() => readlinkSync(`/proc/${pid}/cwd`))
        return folder === undefined ? [] : [[pid, folder] as const]
      }),
    )
  // A line `p` and the pid, and below it one `n` and the folder.
  return new Map(
    (system("/usr/sbin/lsof", ["-a", "-d", "cwd", "-Fn", "-p", usables.join(",")]) ?? "")
      .split(/^p(?=\d+$)/m)
      .flatMap((item) => {
        const [, pid, folder] = /^(\d+)\n(?:.*\n)*?n(\/.*)$/m.exec(item) ?? []
        return folder === undefined ? [] : [[Number(pid), folder] as const]
      }),
  )
}

/** Waits up to `polls` × 20 ms for the program to end. */
export const exited = (pid: number, polls: number) =>
  Effect.gen(function* () {
    for (let poll = 0; poll < polls; poll++) {
      if (!alive(pid)) return true
      yield* Effect.sleep("20 millis")
    }
    return !alive(pid)
  })

/**
 * After a terminal is closed: the close sent its program the terminal library's hangup or terminate. One that ignores
 * it is killed, with its process group, after a second; on Windows the close already ends the console's processes.
 * Returns whether the program is gone.
 */
export const ended = Effect.fn("PtyProcess.ended")(function* (pid: number) {
  if (!usable(pid)) {
    yield* Effect.logWarning("a closed terminal reported no usable pid; its program was not waited for", { pid })
    return false
  }
  if (yield* exited(pid, 50)) return true
  signal(pid, "SIGKILL")
  if (yield* exited(pid, 100)) return true
  yield* Effect.logWarning("a closed terminal's program is still running", { pid })
  return false
})
