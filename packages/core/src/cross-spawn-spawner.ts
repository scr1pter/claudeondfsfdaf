import type * as Arr from "effect/Array"
import { NodeSink, NodeStream } from "./effect/platform-node"
import * as Deferred from "effect/Deferred"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Path from "effect/Path"
import * as PlatformError from "effect/PlatformError"
import * as Predicate from "effect/Predicate"
import type * as Scope from "effect/Scope"
import * as Sink from "effect/Sink"
import * as Stream from "effect/Stream"
import * as ChildProcess from "effect/unstable/process/ChildProcess"
import type { ChildProcessHandle } from "effect/unstable/process/ChildProcessSpawner"
import {
  ChildProcessSpawner,
  ExitCode,
  make as makeSpawner,
  makeHandle,
  ProcessId,
} from "effect/unstable/process/ChildProcessSpawner"
import * as NodeChildProcess from "node:child_process"
import { PassThrough } from "node:stream"
import { Duration, Semaphore } from "effect"
import launch from "cross-spawn"
import { untrustedChildEnvironment } from "./child-environment"
import { GitGuard } from "./git-guard"
import { GitPrograms } from "./git-programs"
import { OwnedProcess } from "./owned-process"
import { ProcessIsolation } from "./process-isolation"
import { taskkill, taskkillArgs } from "./windows-system"
import { UntrustedGit } from "./untrusted-git"
import { makeGlobalNode } from "./effect/app-node"
import { filesystem, path } from "./effect/app-node-platform"

const toError = (err: unknown): Error => (err instanceof globalThis.Error ? err : new globalThis.Error(String(err)))

const toTag = (err: NodeJS.ErrnoException): PlatformError.SystemErrorTag => {
  switch (err.code) {
    case "ENOENT":
      return "NotFound"
    case "EACCES":
      return "PermissionDenied"
    case "EEXIST":
      return "AlreadyExists"
    case "EISDIR":
      return "BadResource"
    case "ENOTDIR":
      return "BadResource"
    case "EBUSY":
      return "Busy"
    case "ELOOP":
      return "BadResource"
    default:
      return "Unknown"
  }
}

const flatten = (command: ChildProcess.Command) => {
  const commands: Array<ChildProcess.StandardCommand> = []
  const opts: Array<ChildProcess.PipeOptions> = []

  const walk = (cmd: ChildProcess.Command): void => {
    switch (cmd._tag) {
      case "StandardCommand":
        commands.push(cmd)
        return
      case "PipedCommand":
        walk(cmd.left)
        opts.push(cmd.options)
        walk(cmd.right)
        return
    }
  }

  walk(command)
  if (commands.length === 0) throw new Error("flatten produced empty commands array")
  const [head, ...tail] = commands
  return {
    commands: [head, ...tail] as Arr.NonEmptyReadonlyArray<ChildProcess.StandardCommand>,
    opts,
  }
}

const nativeStdio = (value: unknown, direction: "input" | "output"): "pipe" | "inherit" | "ignore" => {
  const configured =
    value !== null &&
    typeof value === "object" &&
    "stream" in value &&
    !(direction === "input" ? Stream.isStream(value) : Sink.isSink(value))
      ? value.stream
      : value
  if (configured === undefined || (direction === "input" ? Stream.isStream(configured) : Sink.isSink(configured)))
    return "pipe"
  if (configured === "pipe" || configured === "inherit" || configured === "ignore") return configured
  throw new Error(ProcessIsolation.REFUSAL)
}

const nativeStopPolicy = (options?: ChildProcess.KillOptions) => {
  const signal = options?.killSignal ?? "SIGTERM"
  const requested = Duration.toMillis(options?.forceKillAfter ?? "3 seconds")
  if (!["SIGTERM", "SIGINT", "SIGHUP", "SIGKILL"].includes(signal) || !Number.isFinite(requested) || requested < 0)
    throw new Error(ProcessIsolation.REFUSAL)
  return { signal, milliseconds: signal === "SIGKILL" ? 0 : Math.min(requested, 3_000) }
}

/** Strict policy only: this helper cannot spawn, select native mode, or grant private-channel authority. */
export function assertNativePipeline(command: ChildProcess.Command) {
  const flat = flatten(command)
  for (const stage of flat.commands) {
    if (OwnedProcess.options(stage)) throw new Error(ProcessIsolation.REFUSAL)
    nativeStopPolicy(stage.options)
    const extra = stage.options.additionalFds
    if (extra !== undefined && Reflect.ownKeys(extra).length !== 0) throw new Error(ProcessIsolation.REFUSAL)
    nativeStdio(stage.options.stdin, "input")
    nativeStdio(stage.options.stdout, "output")
    nativeStdio(stage.options.stderr, "output")
  }
  for (const pipe of flat.opts)
    if (!["stdout", "stderr", "all"].includes(pipe.from ?? "stdout") || (pipe.to ?? "stdin") !== "stdin")
      throw new Error(ProcessIsolation.REFUSAL)
}

export interface NativeOwnerPorts<E> {
  readonly completed: Effect.Effect<boolean>
  readonly closed: Effect.Effect<void>
  readonly exited: () => boolean
  readonly send: (signal: NodeJS.Signals) => Effect.Effect<void, E>
  readonly drain: Effect.Effect<void>
  readonly dispose: Effect.Effect<void>
  readonly error: (message: string) => E
}

/** Owned-child teardown only. No process-launch port, group kill or implementation/authority toggle exists. */
export function nativeOwner<E>(ports: NativeOwnerPorts<E>) {
  const lock = Semaphore.makeUnsafe(1)
  let disposed = false
  const stop = Effect.fnUntraced(function* (options?: ChildProcess.KillOptions) {
    const policy = yield* Effect.try({
      try: () => nativeStopPolicy(options),
      catch: () => ports.error("The native command cannot use this stop policy."),
    })
    if (yield* ports.completed) return
    // Stop feeding bounded captures, but retain their buffered bytes until actual owned close. Draining the
    // raw pipes prevents an abandoned/backpressured reader from withholding Node's child close event.
    yield* ports.drain
    const send = (value: NodeJS.Signals) =>
      Effect.catch(ports.send(value), (error) =>
        Effect.suspend(() => (ports.exited() ? Effect.void : Effect.fail(error))),
      )
    if (!ports.exited()) yield* send(policy.signal)
    yield* Effect.timeoutOrElse(ports.closed.pipe(Effect.interruptible), {
      duration: policy.milliseconds,
      orElse: () =>
        Effect.gen(function* () {
          if (!ports.exited() && policy.signal !== "SIGKILL") yield* send("SIGKILL")
          yield* Effect.timeoutOrElse(ports.closed.pipe(Effect.interruptible), {
            duration: "2 seconds",
            orElse: () => Effect.fail(ports.error("The owned native command did not prove close.")),
          })
        }),
    })
  })
  return Object.freeze({
    stop: (options?: ChildProcess.KillOptions) => lock.withPermit(stop(options)).pipe(Effect.uninterruptible),
    cleanup: (options?: ChildProcess.KillOptions) =>
      lock
        .withPermit(
          Effect.gen(function* () {
            yield* stop(options)
            if (disposed) return
            yield* ports.dispose
            disposed = true
          }),
        )
        .pipe(Effect.uninterruptible),
  })
}

const toPlatformError = (
  method: string,
  err: NodeJS.ErrnoException,
  command: ChildProcess.Command,
): PlatformError.PlatformError => {
  const cmd = flatten(command)
    .commands.map((x) => `${x.command} ${x.args.join(" ")}`)
    .join(" | ")
  return PlatformError.systemError({
    _tag: toTag(err),
    module: "ChildProcess",
    method,
    pathOrDescriptor: cmd,
    description: err instanceof GitGuard.Refused ? err.message : undefined,
    syscall: err.syscall,
    cause: err,
  })
}

type ExitSignal = Deferred.Deferred<readonly [code: number | null, signal: NodeJS.Signals | null]>
type NativeLifetime = ReturnType<typeof nativeOwner<PlatformError.PlatformError>>

export function captureOutput(proc: Pick<NodeChildProcess.ChildProcess, "stdout" | "stderr">) {
  const captures = [proc.stdout, proc.stderr].map((stream) => {
    if (!stream) return
    const tap = new PassThrough()
    // Preserve an error emitted before the lazy Effect reader subscribes. The reader
    // checks errored below; this listener prevents an unhandled native stream error.
    tap.on("error", () => {})
    stream.on("error", (error) => tap.destroy(toError(error)))
    stream.pipe(tap)
    let draining = false
    return {
      tap,
      drain() {
        if (draining) return
        draining = true
        stream.unpipe(tap)
        if (stream.readableEnded) tap.end()
        else stream.once("end", () => tap.end())
        stream.resume()
      },
      dispose() {
        stream.unpipe(tap)
        tap.destroy()
        stream.destroy()
      },
    }
  })
  return {
    stdout: captures[0]?.tap,
    stderr: captures[1]?.tap,
    drain: () => captures.forEach((capture) => capture?.drain()),
    dispose: () => captures.forEach((capture) => capture?.dispose()),
  }
}

// The engine's own git (its snapshots, status, worktrees) is started by name and runs outside any sandbox, in a
// repository an agent may write. A git found in a PATH folder there, or through a relative entry, would run in its
// place, so it is the one UntrustedGit.outside takes, or none. With Vector Local on, GitGuard also keeps it out of
// settings a command may have left for it. A hosted or native child finds its own inside its isolation, and a shell
// command line is the shell tool's, which the sandbox wraps.
function program(command: ChildProcess.StandardCommand, opts: NodeChildProcess.SpawnOptions) {
  if (command.command !== "git" || opts.shell || ProcessIsolation.required())
    return { file: command.command, args: command.args, env: opts.env }
  const cwd = typeof opts.cwd === "string" ? opts.cwd : process.cwd()
  // As cross-spawn looks a name up: on the child's PATH, or this process's where the child has none.
  const search = opts.env?.PATH ?? opts.env?.Path ?? process.env.PATH ?? process.env.Path
  const git = UntrustedGit.outside(cwd, { PATH: search })
  if (git === undefined)
    throw Object.assign(new Error("git is not on PATH outside the repository it runs in"), {
      code: "ENOENT",
      syscall: "spawn git",
    })
  const guarded = GitGuard.start(command.args, cwd, opts.env ?? process.env)
  if (guarded.refused !== undefined) throw new GitGuard.Refused(guarded.refused)
  return { file: git, args: guarded.args, env: guarded.env }
}

export const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const cwd = Effect.fnUntraced(function* (opts: ChildProcess.CommandOptions) {
    if (Predicate.isUndefined(opts.cwd)) return undefined
    yield* fs.access(opts.cwd)
    return path.resolve(opts.cwd)
  })

  const env = (opts: ChildProcess.CommandOptions) =>
    untrustedChildEnvironment(opts.extendEnv || !opts.env ? globalThis.process.env : undefined, opts.env)

  const input = (x: ChildProcess.CommandInput | undefined): NodeChildProcess.IOType | undefined =>
    Stream.isStream(x) ? "pipe" : x

  const output = (x: ChildProcess.CommandOutput | undefined): NodeChildProcess.IOType | undefined =>
    Sink.isSink(x) ? "pipe" : x

  const stdin = (opts: ChildProcess.CommandOptions): ChildProcess.StdinConfig => {
    const cfg: ChildProcess.StdinConfig = { stream: "pipe", encoding: "utf-8", endOnDone: true }
    if (Predicate.isUndefined(opts.stdin)) return cfg
    if (typeof opts.stdin === "string") return { ...cfg, stream: opts.stdin }
    if (Stream.isStream(opts.stdin)) return { ...cfg, stream: opts.stdin }
    return {
      stream: opts.stdin.stream,
      encoding: opts.stdin.encoding ?? cfg.encoding,
      endOnDone: opts.stdin.endOnDone ?? cfg.endOnDone,
    }
  }

  const stdio = (opts: ChildProcess.CommandOptions, key: "stdout" | "stderr"): ChildProcess.StdoutConfig => {
    const cfg = opts[key]
    if (Predicate.isUndefined(cfg)) return { stream: "pipe" }
    if (typeof cfg === "string") return { stream: cfg }
    if (Sink.isSink(cfg)) return { stream: cfg }
    return { stream: cfg.stream }
  }

  const fds = (opts: ChildProcess.CommandOptions) => {
    if (Predicate.isUndefined(opts.additionalFds)) return []
    return Object.entries(opts.additionalFds)
      .flatMap(([name, config]) => {
        const fd = ChildProcess.parseFdName(name)
        return Predicate.isUndefined(fd) ? [] : [{ fd, config }]
      })
      .toSorted((a, b) => a.fd - b.fd)
  }

  const stdios = (
    sin: ChildProcess.StdinConfig,
    sout: ChildProcess.StdoutConfig,
    serr: ChildProcess.StderrConfig,
    extra: ReadonlyArray<{ fd: number; config: ChildProcess.AdditionalFdConfig }>,
  ): NodeChildProcess.StdioOptions => {
    const pipe = (x: NodeChildProcess.IOType | undefined) =>
      process.platform === "win32" && x === "pipe" ? "overlapped" : x
    const arr: Array<NodeChildProcess.IOType | undefined> = [
      pipe(input(sin.stream)),
      pipe(output(sout.stream)),
      pipe(output(serr.stream)),
    ]
    if (extra.length === 0) return arr as NodeChildProcess.StdioOptions
    const max = extra.reduce((acc, x) => Math.max(acc, x.fd), 2)
    for (let i = 3; i <= max; i++) arr[i] = "ignore"
    for (const x of extra) arr[x.fd] = pipe("pipe")
    return arr as NodeChildProcess.StdioOptions
  }

  const setupFds = Effect.fnUntraced(function* (
    command: ChildProcess.StandardCommand,
    proc: NodeChildProcess.ChildProcess,
    extra: ReadonlyArray<{ fd: number; config: ChildProcess.AdditionalFdConfig }>,
  ) {
    if (extra.length === 0) {
      return {
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      }
    }

    const ins = new Map<number, Sink.Sink<void, Uint8Array, never, PlatformError.PlatformError>>()
    const outs = new Map<number, Stream.Stream<Uint8Array, PlatformError.PlatformError>>()

    for (const x of extra) {
      const node = proc.stdio[x.fd]
      switch (x.config.type) {
        case "input": {
          let sink: Sink.Sink<void, Uint8Array, never, PlatformError.PlatformError> = Sink.drain
          if (node && "write" in node) {
            sink = NodeSink.fromWritable({
              evaluate: () => node,
              onError: (err) => toPlatformError(`fromWritable(fd${x.fd})`, toError(err), command),
              endOnDone: true,
            })
          }
          if (x.config.stream) yield* Effect.forkScoped(Stream.run(x.config.stream, sink))
          ins.set(x.fd, sink)
          break
        }
        case "output": {
          let stream: Stream.Stream<Uint8Array, PlatformError.PlatformError> = Stream.empty
          if (node && "read" in node) {
            const tap = new PassThrough()
            node.on("error", (err) => tap.destroy(toError(err)))
            node.pipe(tap)
            stream = NodeStream.fromReadable({
              evaluate: () => tap,
              onError: (err) => toPlatformError(`fromReadable(fd${x.fd})`, toError(err), command),
            })
          }
          if (x.config.sink) stream = Stream.transduce(stream, x.config.sink)
          outs.set(x.fd, stream)
          break
        }
      }
    }

    return {
      getInputFd: (fd: number) => ins.get(fd) ?? Sink.drain,
      getOutputFd: (fd: number) => outs.get(fd) ?? Stream.empty,
    }
  })

  const setupStdin = (
    command: ChildProcess.StandardCommand,
    proc: NodeChildProcess.ChildProcess,
    cfg: ChildProcess.StdinConfig,
  ) =>
    Effect.suspend(() => {
      let sink: Sink.Sink<void, unknown, never, PlatformError.PlatformError> = Sink.drain
      if (Predicate.isNotNull(proc.stdin)) {
        sink = NodeSink.fromWritable({
          evaluate: () => proc.stdin!,
          onError: (err) => toPlatformError("fromWritable(stdin)", toError(err), command),
          endOnDone: cfg.endOnDone,
          encoding: cfg.encoding,
        })
      }
      if (Stream.isStream(cfg.stream)) return Effect.as(Effect.forkScoped(Stream.run(cfg.stream, sink)), sink)
      return Effect.succeed(sink)
    })

  const setupOutput = (
    command: ChildProcess.StandardCommand,
    captured: ReturnType<typeof captureOutput>,
    out: ChildProcess.StdoutConfig,
    err: ChildProcess.StderrConfig,
  ) => {
    const from = (stream: PassThrough | undefined, name: string) =>
      Stream.suspend(() => {
        if (!stream) return Stream.empty
        if (stream.errored)
          return Stream.fail(toPlatformError(`fromReadable(${name})`, toError(stream.errored), command))
        return NodeStream.fromReadable({
          evaluate: () => stream,
          onError: (cause) => toPlatformError(`fromReadable(${name})`, toError(cause), command),
        })
      })
    let stdout = from(captured.stdout, "stdout")
    let stderr = from(captured.stderr, "stderr")

    if (Sink.isSink(out.stream)) stdout = Stream.transduce(stdout, out.stream)
    if (Sink.isSink(err.stream)) stderr = Stream.transduce(stderr, err.stream)

    return { stdout, stderr, all: Stream.merge(stdout, stderr) }
  }

  // Nothing is started yet that would have to be stopped, so this comes before the start and ends with its caller. A
  // cleanup that no Stop may cut off is not cut off here either.
  const decided = (command: ChildProcess.StandardCommand, opts: NodeChildProcess.SpawnOptions) =>
    command.command !== "git" || (ProcessIsolation.required() && ProcessIsolation.nativeBuild().enabled)
      ? Effect.succeed(undefined)
      : Effect.tryPromise({
          try: (signal) => GitPrograms.aside(() => program(command, opts), signal),
          catch: (error) => toPlatformError("spawn", toError(error), command),
        })

  const spawn = Effect.fnUntraced(function* (
    command: ChildProcess.StandardCommand,
    opts: NodeChildProcess.SpawnOptions,
    git: ReturnType<typeof program> | undefined,
  ) {
    const ownership = OwnedProcess.options(command)
    const native = ProcessIsolation.required() && ProcessIsolation.nativeBuild().enabled
    const isolated = yield* Effect.try({
      try: () => {
        if (native) {
          // Native lifetime signals cannot also be owned by the background-job controller. Until a qualified
          // delegated control adapter exists, refuse this combination before any process is created (section 4.4).
          if (ownership) throw new Error(ProcessIsolation.REFUSAL)
          assertNativePipeline(command)
          const selected = ProcessIsolation.commandPlan(command.command, command.args, {
            cwd: typeof opts.cwd === "string" ? opts.cwd : undefined,
            shell: opts.shell,
            env: opts.env,
            stdio: [
              nativeStdio(command.options.stdin, "input"),
              nativeStdio(command.options.stdout, "output"),
              nativeStdio(command.options.stderr, "output"),
            ],
            additionalFDs: [],
          })
          if (
            selected.isolation !== "native" ||
            selected.cancellation !== "native-owner" ||
            selected.options.shell !== false
          )
            throw new Error(ProcessIsolation.REFUSAL)
          return { ...selected, cancellation: "native-owner" as const, release: nativeStopPolicy(command.options) }
        }
        const started = git ?? program(command, opts)
        const selected = ProcessIsolation.launch(started.file, started.args, {
          cwd: typeof opts.cwd === "string" ? opts.cwd : undefined,
          shell: opts.shell,
          env: started.env,
        })
        return {
          ...selected,
          options: { shell: selected.shell, env: started.env },
          cancellation: "process-group" as const,
        }
      },
      catch: (error) => toPlatformError("spawn", toError(error), command),
    })
    return yield* Effect.callback<
      readonly [
        NodeChildProcess.ChildProcess,
        ExitSignal,
        ReturnType<typeof captureOutput>,
        NativeLifetime | undefined,
        OwnedProcess.Control | undefined,
      ],
      PlatformError.PlatformError
    >((resume) => {
      const signal = Deferred.makeUnsafe<readonly [code: number | null, signal: NodeJS.Signals | null]>()
      const proc = launch(isolated.file, [...isolated.args], { ...opts, ...isolated.options })
      // Bun resumes stdio at native exit, before a delayed Effect reader can attach.
      // Pipe immediately into bounded streams; retain backpressure until consumed.
      const captured = captureOutput(proc)
      const owned = ownership && proc.pid ? OwnedProcess.track(proc, captured.dispose, ownership) : undefined
      const owner: NativeLifetime | undefined =
        isolated.cancellation === "native-owner"
          ? (() => {
              const lifetime = nativeOwner({
                completed: Deferred.isDone(signal),
                closed: Effect.asVoid(Deferred.await(signal)),
                exited: () =>
                  typeof proc.exitCode === "number" ||
                  typeof proc.signalCode === "string" ||
                  typeof proc.pid !== "number",
                send: (value) => killOne(command, proc, value),
                drain: Effect.sync(captured.drain),
                dispose: Effect.sync(captured.dispose),
                error: (message) => toPlatformError("kill", new Error(message), command),
              })
              // Release policy, like lifetime kind, belongs to this actual spawn and cannot be retargeted later.
              const release = Object.freeze({
                killSignal: isolated.release.signal,
                forceKillAfter: isolated.release.milliseconds,
              })
              return { stop: lifetime.stop, cleanup: () => lifetime.cleanup(release) }
            })()
          : undefined
      let end = false
      let spawned = false
      let exit: readonly [code: number | null, signal: NodeJS.Signals | null] | undefined
      proc.on("error", (err) => {
        // Once the child runs, an error is not a failure to start. On Windows cross-spawn emits ENOENT in place of
        // exit for exit status 1 from any command run under a shell, and a failed kill emits one too. Destroying the
        // output here would leave its readers waiting for an end that never comes; close still settles the exit.
        if (spawned) return
        if (owner) {
          resume(owner.cleanup().pipe(Effect.andThen(Effect.fail(toPlatformError("spawn", err, command)))))
          return
        }
        captured.dispose()
        resume(Effect.fail(toPlatformError("spawn", err, command)))
      })
      proc.on("exit", (...args) => {
        exit = args
      })
      proc.on("close", (...args) => {
        if (end) return
        end = true
        Deferred.doneUnsafe(signal, Exit.succeed(exit ?? args))
      })
      proc.on("spawn", () => {
        spawned = true
        resume(Effect.succeed([proc, signal, captured, owner, owned]))
      })
      if (owner) return owner.cleanup().pipe(Effect.orDie)
      if (owned) return Effect.promise(owned.stop).pipe(Effect.asVoid, Effect.ensuring(Effect.sync(captured.dispose)))
      return Effect.sync(() => {
        proc.kill("SIGTERM")
        captured.dispose()
      })
    })
  })

  const killGroup = (
    command: ChildProcess.StandardCommand,
    proc: NodeChildProcess.ChildProcess,
    signal: NodeJS.Signals,
  ) => {
    if (globalThis.process.platform === "win32") {
      return Effect.callback<void, PlatformError.PlatformError>((resume) => {
        // The system taskkill.exe, never a `taskkill` found on PATH or in the working folder, and no shell (F7).
        NodeChildProcess.execFile(
          taskkill(),
          taskkillArgs(proc.pid!),
          { windowsHide: true, env: untrustedChildEnvironment(), shell: false },
          (err) => {
            if (err) return resume(Effect.fail(toPlatformError("kill", toError(err), command)))
            resume(Effect.void)
          },
        )
      })
    }

    return Effect.try({
      try: () => {
        globalThis.process.kill(-proc.pid!, signal)
      },
      catch: (err) => toPlatformError("kill", toError(err), command),
    })
  }

  const killOne = (
    command: ChildProcess.StandardCommand,
    proc: NodeChildProcess.ChildProcess,
    signal: NodeJS.Signals,
  ) =>
    Effect.suspend(() => {
      if (proc.kill(signal)) return Effect.void
      return Effect.fail(toPlatformError("kill", new Error("Failed to kill child process"), command))
    })

  const timeout =
    (
      proc: NodeChildProcess.ChildProcess,
      command: ChildProcess.StandardCommand,
      opts: ChildProcess.KillOptions | undefined,
    ) =>
    <A, E, R>(
      f: (
        command: ChildProcess.StandardCommand,
        proc: NodeChildProcess.ChildProcess,
        signal: NodeJS.Signals,
      ) => Effect.Effect<A, E, R>,
    ) => {
      const signal = opts?.killSignal ?? "SIGTERM"
      if (Predicate.isUndefined(opts?.forceKillAfter)) return f(command, proc, signal)
      return Effect.timeoutOrElse(f(command, proc, signal), {
        duration: opts.forceKillAfter,
        orElse: () => f(command, proc, "SIGKILL"),
      })
    }

  const source = (handle: ChildProcessHandle, from: ChildProcess.PipeFromOption | undefined) => {
    const opt = from ?? "stdout"
    switch (opt) {
      case "stdout":
        return handle.stdout
      case "stderr":
        return handle.stderr
      case "all":
        return handle.all
      default: {
        const fd = ChildProcess.parseFdName(opt)
        return Predicate.isNotUndefined(fd) ? handle.getOutputFd(fd) : handle.stdout
      }
    }
  }

  const spawnCommand: (
    command: ChildProcess.Command,
  ) => Effect.Effect<ChildProcessHandle, PlatformError.PlatformError, Scope.Scope> = Effect.fnUntraced(
    function* (command) {
      switch (command._tag) {
        case "StandardCommand": {
          const sin = stdin(command.options)
          const sout = stdio(command.options, "stdout")
          const serr = stdio(command.options, "stderr")
          const extra = fds(command.options)
          const dir = yield* cwd(command.options)

          const opts = {
            cwd: dir,
            env: env(command.options),
            stdio: stdios(sin, sout, serr, extra),
            detached: command.options.detached ?? process.platform !== "win32",
            shell: command.options.shell,
            windowsHide: process.platform === "win32",
          }
          const git = yield* decided(command, opts)
          const [proc, signal, captured, owner, owned] = yield* Effect.acquireRelease(
            spawn(command, opts, git),
            Effect.fnUntraced(function* ([proc, signal, captured, owner, owned]) {
              if (owner) return yield* owner.cleanup().pipe(Effect.orDie)
              if (owned) {
                yield* Effect.promise(owned.stop)
                yield* Effect.sync(captured.dispose)
                return
              }
              // A caller may never consume the pipes. Release their backpressure before
              // waiting for native close, which also waits for stdio to close.
              yield* Effect.sync(captured.dispose)
              const done = yield* Deferred.isDone(signal)
              const kill = timeout(proc, command, command.options)
              if (done) {
                const [code] = yield* Deferred.await(signal)
                if (process.platform === "win32") return yield* Effect.void
                if (code !== 0 && Predicate.isNotNull(code)) return yield* Effect.ignore(kill(killGroup))
                return yield* Effect.void
              }
              const send = (s: NodeJS.Signals) =>
                Effect.catch(killGroup(command, proc, s), () => killOne(command, proc, s))
              const sig = command.options.killSignal ?? "SIGTERM"
              const attempt = send(sig).pipe(Effect.andThen(Deferred.await(signal)), Effect.asVoid)
              const escalated = command.options.forceKillAfter
                ? Effect.timeoutOrElse(attempt, {
                    duration: command.options.forceKillAfter,
                    orElse: () => send("SIGKILL").pipe(Effect.andThen(Deferred.await(signal)), Effect.asVoid),
                  })
                : attempt
              return yield* Effect.ignore(escalated)
            }),
          )

          const fd = yield* setupFds(command, proc, extra)
          const out = setupOutput(command, captured, sout, serr)
          let ref = true
          const handle = makeHandle({
            pid: ProcessId(proc.pid!),
            stdin: yield* setupStdin(command, proc, sin),
            stdout: out.stdout,
            stderr: out.stderr,
            all: out.all,
            getInputFd: fd.getInputFd,
            getOutputFd: fd.getOutputFd,
            isRunning: Effect.map(Deferred.isDone(signal), (done) => !done),
            exitCode: Effect.flatMap(Deferred.await(signal), ([code, signal]) => {
              if (Predicate.isNotNull(code)) return Effect.succeed(ExitCode(code))
              return Effect.fail(
                toPlatformError(
                  "exitCode",
                  new Error(`Process interrupted due to receipt of signal: '${signal}'`),
                  command,
                ),
              )
            }),
            kill: (opts?: ChildProcess.KillOptions) => {
              if (owner) return owner.stop(opts)
              if (owned)
                return Effect.promise(owned.stop).pipe(
                  Effect.flatMap((result) =>
                    result.terminated
                      ? Effect.void
                      : Effect.fail(
                          toPlatformError("kill", new Error(result.error ?? "Command cleanup failed"), command),
                        ),
                  ),
                )
              const sig = opts?.killSignal ?? "SIGTERM"
              const send = (s: NodeJS.Signals) =>
                Effect.catch(killGroup(command, proc, s), () => killOne(command, proc, s))
              const attempt = send(sig).pipe(Effect.andThen(Deferred.await(signal)), Effect.asVoid)
              if (!opts?.forceKillAfter) return attempt
              return Effect.timeoutOrElse(attempt, {
                duration: opts.forceKillAfter,
                orElse: () => send("SIGKILL").pipe(Effect.andThen(Deferred.await(signal)), Effect.asVoid),
              })
            },
            unref: Effect.sync(() => {
              if (ref) {
                proc.unref()
                ref = false
              }
              return Effect.sync(() => {
                if (!ref) {
                  proc.ref()
                  ref = true
                }
              })
            }),
          })
          if (owned) OwnedProcess.bind(handle, owned)
          return handle
        }
        case "PipedCommand": {
          const flat = flatten(command)
          const [head, ...tail] = flat.commands
          let handle = spawnCommand(head)
          for (let i = 0; i < tail.length; i++) {
            const next = tail[i]
            const opts = flat.opts[i] ?? {}
            const sin = stdin(next.options)
            const stream = Stream.unwrap(Effect.map(handle, (x) => source(x, opts.from)))
            const to = opts.to ?? "stdin"
            if (to === "stdin") {
              handle = spawnCommand(
                ChildProcess.make(next.command, next.args, {
                  ...next.options,
                  stdin: { ...sin, stream },
                }),
              )
              continue
            }
            const fd = ChildProcess.parseFdName(to)
            if (Predicate.isUndefined(fd)) {
              handle = spawnCommand(
                ChildProcess.make(next.command, next.args, {
                  ...next.options,
                  stdin: { ...sin, stream },
                }),
              )
              continue
            }
            handle = spawnCommand(
              ChildProcess.make(next.command, next.args, {
                ...next.options,
                additionalFds: {
                  ...next.options.additionalFds,
                  [ChildProcess.fdName(fd) as `fd${number}`]: { type: "input", stream },
                },
              }),
            )
          }
          return yield* handle
        }
      }
    },
  )

  const dispatch = Effect.fnUntraced(function* (command: ChildProcess.Command) {
    if (ProcessIsolation.required() && ProcessIsolation.nativeBuild().enabled)
      yield* Effect.try({
        try: () => assertNativePipeline(command),
        catch: (error) => toPlatformError("spawn", toError(error), command),
      })
    return yield* spawnCommand(command)
  })
  const helpers = makeSpawner((command) =>
    dispatch(command).pipe(
      Effect.map((handle) =>
        makeHandle({
          ...handle,
          // Drain ignored stderr, but preserve completion at stdout EOF. includeStderr
          // continues to select the unchanged combined stream.
          stdout: Stream.merge(handle.stdout, Stream.drain(handle.stderr), { haltStrategy: "left" }),
          exitCode: Effect.all([handle.exitCode, Stream.runDrain(handle.all)], { concurrency: 2 }).pipe(
            Effect.map((result) => result[0]),
          ),
        }),
      ),
    ),
  )
  // Direct handles retain normal backpressure and caller-controlled stream consumption.
  return { ...helpers, spawn: dispatch }
})

const layer: Layer.Layer<ChildProcessSpawner, never, FileSystem.FileSystem | Path.Path> = Layer.effect(
  ChildProcessSpawner,
  make,
)

export const node = makeGlobalNode({ service: ChildProcessSpawner, layer, deps: [filesystem, path] })

export * as CrossSpawnSpawner from "./cross-spawn-spawner"
