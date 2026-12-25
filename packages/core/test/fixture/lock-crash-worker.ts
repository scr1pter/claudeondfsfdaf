// Takes one lock, with either implementation, and can end itself with SIGKILL at a chosen file system call on the lock.
import { appendFileSync, readFileSync } from "fs"
import fs from "fs/promises"
import os from "os"

export type LockCrashInput = {
  readonly kind: "flock" | "effect-flock"
  readonly key: string
  readonly dir: string
  /** Which call to stop before, counted from 1. */
  readonly stopAt?: number
  /** As on a file system without links. */
  readonly noLinks?: boolean
  /** Say so, then take the lock again and again, and add a line to `clash` when a living process is found holding it too. */
  readonly loop?: { readonly active: string; readonly clash: string; readonly taken: string }
}

const input: LockCrashInput = JSON.parse(process.argv[2])

let calls = 0
function step(...args: unknown[]) {
  if (!args.some((arg) => typeof arg === "string" && arg.startsWith(input.dir) && arg !== input.dir)) return
  if (++calls === input.stopAt) process.kill(process.pid, "SIGKILL")
}

for (const name of ["lstat", "mkdir", "readFile", "rm", "stat", "symlink", "utimes", "writeFile"] as const) {
  const original = fs[name]
  Reflect.set(fs, name, (...args: unknown[]) => {
    step(...args)
    if (name === "symlink" && input.noLinks)
      return Promise.reject(Object.assign(new Error("EPERM: no links here"), { code: "EPERM" }))
    return Reflect.apply(original, fs, args)
  })
}

// On Linux a process that was killed keeps its id, as a zombie, until its parent has asked about it. With threads left it
// is still ending.
function alive(pid: number) {
  try {
    process.kill(pid, 0)
    if (process.platform !== "linux") return true
    const fields = readFileSync(`/proc/${pid}/stat`, "utf8")
      .replace(/^.*\) /s, "")
      .split(" ")
    return !(fields[0] === "Z" && fields[17] === "1")
  } catch {
    return false
  }
}

async function hold() {
  if (!input.loop) return
  const other = await fs.readFile(input.loop.active, "utf8").catch(() => "")
  if (other && alive(Number(other))) appendFileSync(input.loop.clash, `${process.pid} found ${other}\n`)
  await fs.writeFile(input.loop.active, String(process.pid))
  await Bun.sleep(3)
  const still = readFileSync(input.loop.active, "utf8")
  if (still !== String(process.pid)) appendFileSync(input.loop.clash, `${process.pid} was joined by ${still}\n`)
  await fs.rm(input.loop.active, { force: true })
  appendFileSync(input.loop.taken, `${process.pid}\n`)
}

// Loaded only when asked for: the Effect one takes a second to start.
async function taker() {
  if (input.kind === "flock") {
    const { Flock } = await import("@vectordevai/core/util/flock")
    return () => Flock.withLock(input.key, hold, { dir: input.dir })
  }

  const { Effect, Layer } = await import("effect")
  const { AppNodeBuilder } = await import("@vectordevai/core/effect/app-node-builder")
  const { FSUtil } = await import("@vectordevai/core/fs-util")
  const { Global } = await import("@vectordevai/core/global")
  const { EffectFlock } = await import("@vectordevai/core/util/effect-flock")
  const filesystem = Layer.effect(
    FSUtil.Service,
    Effect.gen(function* () {
      const service = yield* FSUtil.Service
      return FSUtil.Service.of({
        ...service,
        makeDirectory: (file, options) => Effect.suspend(() => (step(file), service.makeDirectory(file, options))),
        remove: (file, options) => Effect.suspend(() => (step(file), service.remove(file, options))),
        writeFileString: (file, data, options) =>
          Effect.suspend(() => (step(file), service.writeFileString(file, data, options))),
        readFileString: (file) => Effect.suspend(() => (step(file), service.readFileString(file))),
      })
    }),
  ).pipe(Layer.provide(AppNodeBuilder.build(FSUtil.node)))
  const folder = os.tmpdir()
  const global = Global.layerWith({
    home: folder,
    data: folder,
    cache: folder,
    config: folder,
    state: folder,
    bin: folder,
    log: folder,
  })
  const layer = AppNodeBuilder.build(EffectFlock.node, [
    [Global.node, global],
    [FSUtil.node, filesystem],
  ])
  return () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const flock = yield* EffectFlock.Service
        yield* flock.withLock(Effect.promise(hold), input.key, input.dir)
      }).pipe(Effect.provide(layer)),
    )
}

const once = await taker()
if (input.loop) process.stdout.write("runs\n")
do await once()
while (input.loop)
