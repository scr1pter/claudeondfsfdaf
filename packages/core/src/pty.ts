export * as Pty from "./pty"

import { makeLocationNode } from "./effect/app-node"
import type { Disp, Proc } from "#pty"
import path from "path"
import { Context, Effect, Layer, Schema, Types } from "effect"
import { Pty } from "@vectordevai/schema/pty"
import { Config } from "./config"
import { EventV2 } from "./event"
import { Location } from "./location"
import { untrustedChildEnvironment } from "./child-environment"
import { ProcessIsolation } from "./process-isolation"
import { CommandFailure } from "./pty/command-failure"
import { CommandSecrets } from "./pty/command-secrets"
import { CommandMarks } from "./pty/command-marks"
import { PtyID } from "./pty/schema"
import { ShellIntegration } from "./pty/shell-integration"
import type { VisibleText } from "./pty/visible-text"
import { Shell } from "./shell"
import { lazy } from "./util/lazy"

const BUFFER_LIMIT = 1024 * 1024 * 2
// Exited sessions stay observable (status, exit code, retained output) until removed explicitly.
// Cap retention so abandoned terminals do not accumulate unbounded buffers.
const EXITED_LIMIT = 25
// What both terminal libraries start a terminal with until a client says its size.
const DEFAULT_SIZE: VisibleText.Size = { cols: 80, rows: 24 }
// The prompt and the command line as typed, right before a command starts.
const PROMPT_LIMIT = 16 * 1024
const pty = lazy(() => import("#pty"))

type Subscriber = {
  readonly onData: (chunk: string) => void
  readonly onEnd: (event: { exitCode?: number }) => void
  active: boolean
  detached: boolean
  pending: string[]
  end?: { exitCode?: number }
}

// The commands the user runs in a shell that marks them (ShellIntegration).
type Commands = {
  readonly reader: ReturnType<typeof CommandMarks.reader>
  // What the shell started with, whose secrets are masked in a failed command and its output.
  readonly env: Record<string, string | undefined>
  count: number
  // Where the last command ended, and so where the prompt after it starts, in absolute output cursors.
  prompt: number
  running?: {
    readonly mark: Extract<CommandMarks.Mark, { type: "start" }>
    readonly start: number
    readonly prompt: string
  }
  // The failed command's raw output, read as text only when someone asks for it.
  failed?: { readonly raw: string; readonly size: VisibleText.Size; text?: CommandFailure.Output }
}

type Active = {
  info: Info
  // The location it was opened in.
  readonly place: string
  // Takes it out of the services that opened it.
  readonly drop: () => void
  size: VisibleText.Size
  commands?: Commands
  process: Proc
  buffer: string
  bufferCursor: number
  cursor: number
  subscribers: Map<object, Subscriber>
  listeners: Disp[]
  // Someone typed into it through an attachment.
  typed: boolean
}

// What the view of a terminal answers its program by itself: the cursor, the kind of terminal, modes, sizes, the focus
// and colors. Nobody typed it.
const ANSWERS = /^(?:\x1b\[[?>]?[\d;]*\$?[cnRyIOt]|\x1b\[\?\d+u|\x1b[\]P][^\x07\x1b]*(?:\x07|\x1b\\))+$/

export const Info = Pty.Info
export type Info = Types.DeepMutable<typeof Info.Type>

export const CreateInput = Pty.CreateInput

export type CreateInput = Types.DeepMutable<typeof CreateInput.Type>

export const UpdateInput = Pty.UpdateInput

export type UpdateInput = Types.DeepMutable<typeof UpdateInput.Type>

export const Event = Pty.Event

export const FailureOutput = Pty.FailureOutput

export type FailureOutput = Types.DeepMutable<typeof FailureOutput.Type>

export const Owner = Pty.Owner

export type Owner = Types.DeepMutable<typeof Owner.Type>

export type AttachInput = {
  // Absolute output cursor to replay from. -1 tails from the current end; omitted replays the full retained buffer.
  readonly cursor?: number
  // Callbacks fire synchronously from the native PTY data path; keep them non-blocking.
  readonly onData: (chunk: string) => void
  // Fired once when the session stops producing output: process exit (exitCode set), removal, or service teardown.
  readonly onEnd: (event: { exitCode?: number }) => void
}

export type Attachment = {
  // Retained output from the requested cursor to the current end.
  readonly replay: string
  // Absolute output cursor after replay.
  readonly cursor: number
  readonly write: (data: string) => void
  // Starts live delivery after the caller has applied replay and cursor metadata.
  readonly activate: () => void
  readonly detach: () => void
}

export type ReadInput = {
  // Absolute output cursor to read from. Omitted: the retained tail, cut to `lines`.
  readonly cursor?: number
  // Without a cursor: the most trailing lines to return. Omitted: no line limit.
  readonly lines?: number
  // The most output to return, in UTF-16 units, at most BUFFER_LIMIT. From a cursor the first units are kept, for a
  // tail the last ones.
  readonly limit?: number
}

export type ReadOutput = {
  readonly info: Info
  // Raw retained output from `start` to `cursor`, escape sequences included.
  readonly output: string
  // Absolute cursor of output's first unit: above the requested cursor when that output was already trimmed.
  readonly start: number
  // Absolute cursor after `output`: the cursor to read from next.
  readonly cursor: number
  // Absolute cursor at the end of everything the session wrote. `cursor < end` means more is retained.
  readonly end: number
}

export class NotFoundError extends Schema.TaggedErrorClass<NotFoundError>()("Pty.NotFoundError", {
  ptyID: PtyID,
}) {}

export class ExitedError extends Schema.TaggedErrorClass<ExitedError>()("Pty.ExitedError", {
  ptyID: PtyID,
}) {}

export class NoFailureError extends Schema.TaggedErrorClass<NoFailureError>()("Pty.NoFailureError", {
  ptyID: PtyID,
}) {}

export interface Interface {
  readonly list: () => Effect.Effect<Info[]>
  readonly get: (id: PtyID) => Effect.Effect<Info, NotFoundError>
  // `owner` is set only in process (the engine's terminal tool); HTTP routes never pass it.
  // The internal hook checks dynamic authority after asynchronous setup, immediately before the native spawn.
  readonly create: (input: CreateInput, owner?: Owner, beforeSpawn?: Effect.Effect<void>) => Effect.Effect<Info>
  readonly update: (id: PtyID, input: UpdateInput) => Effect.Effect<Info, NotFoundError>
  readonly remove: (id: PtyID) => Effect.Effect<void, NotFoundError>
  readonly write: (id: PtyID, data: string) => Effect.Effect<void, NotFoundError>
  // Whether someone typed into it through an attachment, so that what `write` sent is not all its program read.
  readonly typed: (id: PtyID) => Effect.Effect<boolean, NotFoundError>
  readonly attach: (id: PtyID, input: AttachInput) => Effect.Effect<Attachment, NotFoundError | ExitedError>
  // Retained output without subscribing, for a running or an exited session.
  readonly read: (id: PtyID, input?: ReadInput) => Effect.Effect<ReadOutput, NotFoundError>
  // The command `info.failure` names, with the end of its output as text.
  readonly failure: (id: PtyID) => Effect.Effect<FailureOutput, NotFoundError | NoFailureError>
  // Publishes Event.Revealed. Works for exited sessions too.
  readonly reveal: (id: PtyID, input?: { readonly focus?: boolean }) => Effect.Effect<void, NotFoundError>
}

export class Service extends Context.Service<Service, Interface>()("@vector/v2/Pty") {}

// Every location's terminals by id. A saved setting gives a location new services, while a terminal that still runs
// stays in the ones that opened it (PtyHold): the new ones do not list it, but reach it here by its id. Another
// location's services do not.
const opened = new Map<PtyID, Active>()

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const events = yield* EventV2.Service
    const location = yield* Location.Service
    const config = yield* Config.Service
    const context = yield* Effect.context()
    const runFork = Effect.runForkWith(context)
    const place = JSON.stringify([location.directory, location.workspaceID])
    const sessions = new Map<PtyID, Active>()
    const exitOrder: PtyID[] = []

    function notifyEnd(session: Active, event: { exitCode?: number }) {
      for (const subscriber of session.subscribers.values()) {
        if (!subscriber.active) {
          subscriber.end = event
          continue
        }
        try {
          subscriber.onEnd(event)
        } catch {}
      }
      session.subscribers.clear()
    }

    function output(session: Active, chunk: string) {
      session.cursor += chunk.length
      for (const [token, subscriber] of session.subscribers.entries()) {
        if (!subscriber.active) {
          subscriber.pending.push(chunk)
          continue
        }
        try {
          subscriber.onData(chunk)
        } catch {
          session.subscribers.delete(token)
        }
      }
      session.buffer += chunk
      if (session.buffer.length <= BUFFER_LIMIT) return
      const excess = session.buffer.length - BUFFER_LIMIT
      session.buffer = session.buffer.slice(excess)
      session.bufferCursor += excess
    }

    const changed = (session: Active) => events.publish(Event.Updated, { info: session.info })

    function teardown(session: Active) {
      for (const listener of session.listeners) listener.dispose()
      session.listeners.length = 0
      if (session.info.status === "running") {
        try {
          session.process.kill()
        } catch {}
      }
      notifyEnd(session, {})
    }

    // The location's services end (an hour after their last use, or on a reload): every terminal ends with them, and
    // clients and the agent are told each is gone rather than finding out on their next call.
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        const ended = Array.from(sessions.values())
        for (const session of ended) {
          opened.delete(session.info.id)
          teardown(session)
        }
        sessions.clear()
        exitOrder.length = 0
        yield* Effect.forEach(
          ended,
          (session) => events.publish(Event.Deleted, { id: session.info.id }).pipe(Effect.ignore),
          { discard: true },
        )
      }),
    )

    const requireSession = Effect.fn("Pty.requireSession")(function* (id: PtyID) {
      const session = opened.get(id)
      if (session?.place !== place) return yield* new NotFoundError({ ptyID: id })
      return session
    })

    const removeSession = Effect.fnUntraced(function* (session: Active) {
      const id = session.info.id
      session.drop()
      yield* Effect.logInfo("removing session", { id })
      teardown(session)
      yield* events.publish(Event.Deleted, { id })
    })

    const remove = Effect.fn("Pty.remove")(function* (id: PtyID) {
      yield* removeSession(yield* requireSession(id))
    })

    const list = Effect.fn("Pty.list")(function* () {
      return Array.from(sessions.values()).map((session) => session.info)
    })

    const get = Effect.fn("Pty.get")(function* (id: PtyID) {
      return (yield* requireSession(id)).info
    })

    const create = Effect.fn("Pty.create")(function* (
      input: CreateInput,
      owner?: Owner,
      beforeSpawn?: Effect.Effect<void>,
    ) {
      const id = PtyID.ascending()
      const shell = (yield* config.entries())
        .filter(
          (entry): entry is Config.Document =>
            entry.type === "document" &&
            entry.info.shell !== undefined &&
            (config.executable?.(entry) ?? config.scope?.(entry) !== "project"),
        )
        .at(-1)
      const command =
        input.command || Shell.preferred(shell?.info.shell, shell?.path ? path.dirname(shell.path) : location.directory)
      // The default interactive shell starts as a login shell. Arguments a caller passes are the program's whole
      // argv: the terminal tool scans exactly them, so nothing is added after them.
      const args = input.args === undefined && Shell.login(command) ? ["-l"] : [...(input.args ?? [])]
      const cwd = input.cwd || location.directory
      // The terminal runs whatever the user or a project script launches, so it must not inherit
      // Vector's vault key, server passwords or bridge tokens that live in this process. The shared
      // filter also drops BLOB_READ_WRITE_TOKEN and any *_SERVER_PASSWORD, *_SERVER_GUEST_PASSWORD,
      // *_CONSOLE_TOKEN or *_AUTH_CONTENT variable, whoever set it, as it does for other children.
      const env = {
        ...untrustedChildEnvironment(process.env, input.env),
        TERM: "xterm-256color",
        VECTOR_TERMINAL: "1",
        // `cd -` leads to a folder that this terminal has been in, not to one Vector was in. Left out, it may still come
        // from this process.
        OLDPWD: "",
        ...(process.platform === "win32" ? { LC_ALL: "C.UTF-8", LC_CTYPE: "C.UTF-8", LANG: "C.UTF-8" } : {}),
      }
      yield* Effect.logInfo("creating session", { id, cmd: command, args, cwd })
      // Only the user's own shell marks its commands. A program a caller names (an install, a sign-in, another agent, the
      // agent's terminal) runs as given, and so does a shell in a sandbox, which could not read the scripts.
      const integration =
        input.command || input.args || owner || ProcessIsolation.required()
          ? undefined
          : yield* ShellIntegration.prepare(command, args, env)
      const { spawn } = yield* Effect.promise(() => pty())
      if (beforeSpawn) yield* beforeSpawn
      const launch = { args: integration?.args ?? args, env: { ...env, ...integration?.env } }
      const isolated = ProcessIsolation.launch(command, launch.args, { cwd, env: launch.env })
      const proc = yield* Effect.sync(() =>
        spawn(isolated.file, isolated.args, { name: "xterm-256color", cwd, env: launch.env }),
      )
      const info: Info = {
        id,
        title: input.title || `Terminal ${id.slice(-4)}`,
        command,
        args,
        cwd,
        status: "running",
        pid: proc.pid,
        ...(owner ? { owner } : {}),
      }
      const session: Active = {
        info,
        place,
        drop: () => {
          opened.delete(id)
          sessions.delete(id)
          const index = exitOrder.indexOf(id)
          if (index !== -1) exitOrder.splice(index, 1)
        },
        process: proc,
        buffer: "",
        bufferCursor: 0,
        cursor: 0,
        subscribers: new Map(),
        listeners: [],
        typed: false,
        size: DEFAULT_SIZE,
        ...(integration
          ? { commands: { reader: CommandMarks.reader(integration.nonce), env, count: 0, prompt: 0 } }
          : {}),
      }
      opened.set(id, session)
      sessions.set(id, session)
      session.listeners.push(
        proc.onData((chunk) => {
          if (!session.commands) return output(session, chunk)
          for (const piece of session.commands.reader.push(chunk)) {
            if (typeof piece === "string") output(session, piece)
            else if (mark(session, session.commands, piece)) runFork(changed(session))
          }
        }),
        proc.onExit(({ exitCode }) => {
          if (session.info.status === "exited") return
          const held = session.commands?.reader.rest()
          if (held) output(session, held)
          session.info.status = "exited"
          session.info.exitCode = exitCode
          notifyEnd(session, { exitCode })
          exitOrder.push(id)
          runFork(
            Effect.gen(function* () {
              yield* Effect.logInfo("session exited", { id, exitCode })
              yield* events.publish(Event.Exited, { id, exitCode })
              while (exitOrder.length > EXITED_LIMIT) {
                const oldest = sessions.get(exitOrder[0])
                if (!oldest) break
                yield* removeSession(oldest)
              }
            }),
          )
        }),
      )
      yield* events.publish(Event.Created, { info })
      return info
    })

    const update = Effect.fn("Pty.update")(function* (id: PtyID, input: UpdateInput) {
      const session = yield* requireSession(id)
      if (input.title) session.info.title = input.title
      if (input.size && session.info.status === "running") {
        session.process.resize(input.size.cols, input.size.rows)
        session.size = input.size
      }
      if (input.dismissedFailure !== undefined && input.dismissedFailure === session.info.failure?.id) forget(session)
      yield* changed(session)
      return session.info
    })

    const write = Effect.fn("Pty.write")(function* (id: PtyID, data: string) {
      const session = yield* requireSession(id)
      if (session.info.status === "running") session.process.write(data)
    })

    const typed = Effect.fn("Pty.typed")(function* (id: PtyID) {
      return (yield* requireSession(id)).typed
    })

    const attach = Effect.fn("Pty.attach")(function* (id: PtyID, input: AttachInput) {
      const session = yield* requireSession(id)
      if (session.info.status !== "running") return yield* new ExitedError({ ptyID: id })
      yield* Effect.logInfo("client attached to session", { id, directory: location.directory })
      const token = {}
      const subscriber: Subscriber = {
        onData: input.onData,
        onEnd: input.onEnd,
        active: false,
        detached: false,
        pending: [],
      }
      session.subscribers.set(token, subscriber)
      const start = session.bufferCursor
      const end = session.cursor
      const from =
        input.cursor === -1
          ? end
          : typeof input.cursor === "number" && Number.isSafeInteger(input.cursor)
            ? Math.max(0, input.cursor)
            : 0
      const replay = (() => {
        if (!session.buffer || from >= end) return ""
        const offset = Math.max(0, from - start)
        if (offset >= session.buffer.length) return ""
        return session.buffer.slice(offset)
      })()
      return {
        replay,
        cursor: end,
        write: (data: string) => {
          if (session.info.status !== "running") return
          session.typed ||= !ANSWERS.test(data)
          session.process.write(data)
        },
        activate: () => {
          if (subscriber.active || subscriber.detached) return
          subscriber.active = true
          try {
            for (const chunk of subscriber.pending) subscriber.onData(chunk)
            subscriber.pending.length = 0
            if (subscriber.end) subscriber.onEnd(subscriber.end)
          } catch {
            session.subscribers.delete(token)
          }
        },
        detach: () => {
          subscriber.detached = true
          subscriber.pending.length = 0
          subscriber.end = undefined
          session.subscribers.delete(token)
        },
      }
    })

    const read = Effect.fn("Pty.read")(function* (id: PtyID, input?: ReadInput) {
      const session = yield* requireSession(id)
      const end = session.cursor
      const limit = Math.max(0, Math.min(input?.limit ?? BUFFER_LIMIT, BUFFER_LIMIT))
      if (input?.cursor === undefined) {
        const tail = tailLines(session.buffer, input?.lines)
        const output = tail.slice(Math.max(0, tail.length - limit))
        return { info: session.info, output, start: end - output.length, cursor: end, end }
      }
      // Output before bufferCursor is gone: start where retention starts, so `start > cursor` reports the loss.
      const start = Math.min(Math.max(input.cursor, session.bufferCursor), end)
      const output = session.buffer.slice(start - session.bufferCursor, start - session.bufferCursor + limit)
      return { info: session.info, output, start, cursor: start + output.length, end }
    })

    const failure = Effect.fn("Pty.failure")(function* (id: PtyID) {
      const session = yield* requireSession(id)
      const failed = session.commands?.failed
      if (!session.commands || !failed || !session.info.failure) return yield* new NoFailureError({ ptyID: id })
      failed.text ??= CommandFailure.output(failed.raw, failed.size, session.commands.env)
      return { ...session.info.failure, ...failed.text }
    })

    const reveal = Effect.fn("Pty.reveal")(function* (id: PtyID, input?: { readonly focus?: boolean }) {
      yield* requireSession(id)
      yield* events.publish(Event.Revealed, { id, focus: input?.focus === true })
    })

    return Service.of({ list, get, create, update, remove, write, typed, attach, read, failure, reveal })
  }),
)

// Takes in where a command starts or ends. Returns whether the terminal's info changed.
function mark(session: Active, commands: Commands, mark: CommandMarks.Mark) {
  if (mark.type === "start") {
    const prompt = retained(session, Math.max(commands.prompt, session.cursor - PROMPT_LIMIT))
    commands.running = { mark, start: session.cursor, prompt }
    return forget(session)
  }
  const ran = commands.running
  commands.running = undefined
  commands.prompt = session.cursor
  // A prompt with no command before it: an empty line, or Ctrl+C while typing.
  if (!ran || !CommandFailure.failed(ran.mark.command, mark.exitCode)) return false
  commands.count += 1
  commands.failed = { raw: retained(session, ran.start), size: session.size }
  session.info.failure = {
    id: commands.count,
    command: CommandFailure.command({ ...ran.mark, prompt: ran.prompt, size: session.size, env: commands.env }),
    cwd: CommandSecrets.folder(ran.mark.cwd, commands.env),
    exitCode: mark.exitCode,
  }
  return true
}

function forget(session: Active) {
  if (session.commands) session.commands.failed = undefined
  if (!session.info.failure) return false
  delete session.info.failure
  return true
}

// Output from an absolute cursor to the end, as far as it is still kept.
function retained(session: Active, from: number) {
  return session.buffer.slice(Math.max(0, from - session.bufferCursor))
}

// The last `lines` lines of `buffer`. A trailing line break ends the last line; it does not start an empty one.
function tailLines(buffer: string, lines: number | undefined) {
  if (lines === undefined) return buffer
  let index = buffer.endsWith("\n") ? buffer.length - 1 : buffer.length
  for (let count = 0; count < lines; count++) {
    if (index <= 0) return buffer
    index = buffer.lastIndexOf("\n", index - 1)
    if (index === -1) return buffer
  }
  return buffer.slice(index + 1)
}

export const locationLayer = layer.pipe(Layer.provide(Config.locationLayer))

export const node = makeLocationNode({ service: Service, layer, deps: [EventV2.node, Location.node, Config.node] })
