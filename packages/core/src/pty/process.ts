import { execFileSync } from "node:child_process"
import { readFileSync, readlinkSync } from "node:fs"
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

/**
 * What `/bin/ps` says about a process, on macOS and Linux alike, with the untrusted-child environment: never a `ps` found
 * on PATH, which a repository's folder may lead with (F8). Undefined when it cannot be read, and on Windows.
 */
function ps(pid: number, ...columns: string[]) {
  if (process.platform === "win32" || !usable(pid)) return
  try {
    return execFileSync("/bin/ps", [...columns.flatMap((column) => ["-o", `${column}=`]), "-p", String(pid)], {
      encoding: "utf8",
      timeout: 2000,
      env: untrustedChildEnvironment(),
      killSignal: "SIGKILL",
      maxBuffer: 4096,
    }).trim()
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
  const group = Number(ps(pid, "tpgid"))
  return usable(group) ? group : pid
}

/**
 * Whether a terminal's shell reads what is typed there itself: no job it runs holds the terminal, and no program took
 * its place (`exec`). False when that cannot be read, and on Windows.
 */
export function prompting(pid: number, shell: string) {
  const [group, ...command] = (ps(pid, "tpgid", "comm") ?? "").split(/\s+/)
  // A login shell's name starts with a dash, and macOS gives the whole path.
  return Number(group) === pid && path.basename(command.join(" ")).replace(/^-/, "").toLowerCase() === shell
}

/**
 * Whether a terminal's shell has come to the end of what was typed there and waits for more: it is at its prompt
 * (see prompting), asleep, and neither reads what a program prints (`$(...)`, which runs in the shell's own group) nor
 * waits for one in the background, which only Linux tells. False when that cannot be read, and on Windows.
 */
export function waiting(pid: number, shell: string) {
  if (!prompting(pid, shell)) return false
  try {
    const group = execFileSync("/bin/ps", ["-ax", "-o", "pgid=", "-o", "stat="], {
      encoding: "utf8",
      timeout: 2000,
      env: untrustedChildEnvironment(),
      killSignal: "SIGKILL",
    })
      .split("\n")
      .map((line) => line.trim().split(/\s+/))
      .filter((row) => Number(row[0]) === pid && !row[1]?.startsWith("Z"))
    if (group.length !== 1 || !/^[SI]/.test(group[0][1])) return false
    return process.platform !== "linux" || readFileSync(`/proc/${pid}/wchan`, "utf8") !== "do_wait"
  } catch {
    return false
  }
}

/**
 * The folders a terminal's shell and the job it runs now are in, or none where that cannot be read, as on Windows.
 */
export function folders(pid: number) {
  if (process.platform === "win32" || !usable(pid)) return []
  const pids = [...new Set([pid, foreground(pid)])]
  if (process.platform === "linux")
    return pids.flatMap((pid) => {
      try {
        return [readlinkSync(`/proc/${pid}/cwd`)]
      } catch {
        return []
      }
    })
  try {
    return execFileSync("/usr/sbin/lsof", ["-a", "-d", "cwd", "-Fn", "-p", pids.join(",")], {
      encoding: "utf8",
      timeout: 2000,
      env: untrustedChildEnvironment(),
      killSignal: "SIGKILL",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\n")
      .flatMap((line) => (line.startsWith("n/") ? [line.slice(1)] : []))
  } catch {
    return []
  }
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
