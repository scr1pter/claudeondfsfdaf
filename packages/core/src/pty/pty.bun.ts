import { existsSync, readFileSync } from "node:fs"
import { spawn as create } from "bun-pty"
import type { Opts, Proc } from "./pty"

export type { Disp, Exit, Opts, Proc } from "./pty"

const ENV = "/usr/bin/env"
const STARTED = "/proc/self/environ"
// A name may be taken out of process.env before the first terminal starts, or after it.
const loaded = Object.keys(process.env)

// The library lays the environment it is given over the one this process was started with, whatever has become of
// process.env since. A program gets the given one alone: `env` takes the other names away and becomes the program. Where
// it cannot, they are empty.
function only(file: string, args: string[], opts: Opts) {
  if (opts.env === undefined) return { file, args, env: undefined }
  const windows = process.platform === "win32"
  const spelled = (name: string) => (windows ? name.toUpperCase() : name)
  const given = new Set(Object.keys(opts.env).map(spelled))
  const started = existsSync(STARTED)
    ? readFileSync(STARTED, "utf8")
        .split("\0")
        .map((entry) => entry.split("=")[0])
    : [...loaded, ...Object.keys(process.env)]
  const others = [...new Set(started)].filter((name) => name !== "" && !given.has(spelled(name)))
  // `env` takes such names for something of its own. A program that is not there is the library's to refuse.
  const found = !windows && !/^-|=/.test(file) && Bun.which(file, { PATH: opts.env.PATH, cwd: opts.cwd })
  if (found && existsSync(ENV))
    return { file: ENV, args: [...others.flatMap((name) => ["-u", name]), file, ...args], env: opts.env }
  return { file, args, env: { ...Object.fromEntries(others.map((name) => [name, ""])), ...opts.env } }
}

export function spawn(file: string, args: string[], opts: Opts): Proc {
  const start = only(file, args, opts)
  const pty = create(start.file, start.args, { ...opts, env: start.env })
  return {
    pid: pty.pid,
    onData(listener) {
      return pty.onData(listener)
    },
    onExit(listener) {
      return pty.onExit(listener)
    },
    write(data) {
      pty.write(data)
    },
    resize(cols, rows) {
      pty.resize(cols, rows)
    },
    kill(signal) {
      pty.kill(signal)
    },
  }
}
