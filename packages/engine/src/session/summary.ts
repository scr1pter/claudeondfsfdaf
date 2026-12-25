import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Effect, Layer, Context, Schema } from "effect"
import { diffLines } from "diff"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { MessageOrder } from "@vectordevai/core/session/message-order"
import { EventV2 } from "@vectordevai/core/event"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Snapshot } from "@/snapshot"
import { Session } from "./session"
import { SessionID, MessageID } from "./schema"
import { Config } from "@/config/config"
import { Database } from "@vectordevai/core/database/database"
import { NotFoundError } from "@/storage/storage"
import { MessageV2 } from "./message-v2"

function unquoteGitPath(input: string) {
  if (!input.startsWith('"')) return input
  if (!input.endsWith('"')) return input
  const body = input.slice(1, -1)
  const bytes: number[] = []

  for (let i = 0; i < body.length; i++) {
    const char = body[i]!
    if (char !== "\\") {
      bytes.push(char.charCodeAt(0))
      continue
    }

    const next = body[i + 1]
    if (!next) {
      bytes.push("\\".charCodeAt(0))
      continue
    }

    if (next >= "0" && next <= "7") {
      const chunk = body.slice(i + 1, i + 4)
      const match = chunk.match(/^[0-7]{1,3}/)
      if (!match) {
        bytes.push(next.charCodeAt(0))
        i++
        continue
      }
      bytes.push(parseInt(match[0], 8))
      i += match[0].length
      continue
    }

    const escaped =
      next === "n"
        ? "\n"
        : next === "r"
          ? "\r"
          : next === "t"
            ? "\t"
            : next === "b"
              ? "\b"
              : next === "f"
                ? "\f"
                : next === "v"
                  ? "\v"
                  : next === "\\" || next === '"'
                    ? next
                    : undefined

    bytes.push((escaped ?? next).charCodeAt(0))
    i++
  }

  return Buffer.from(bytes).toString()
}

// Past this many changed lines a file's own counts are added up instead of compared again. The comparison runs after
// every step and its cost grows with the square of the changed lines: some 15 ms a file here, over 600 at 2,000.
const COMPARE_LINES = 300

/** A file's text before and after, from a stored patch, which always carries the whole file. */
function sides(patch: string) {
  const lines = patch.split("\n")
  const start = lines.findIndex((line) => line.startsWith("@@"))
  if (start === -1) return
  const body = lines.slice(start + 1).filter((line) => line !== "" && !line.startsWith("\\"))
  if (body.some((line) => line.startsWith("@@"))) return
  const side = (skip: string) => body.flatMap((line) => (line.startsWith(skip) ? [] : [`${line.slice(1)}\n`])).join("")
  return { before: side("+"), after: side("-") }
}

/**
 * What a session changed, one entry a file, from what each of its requests changed. A file that several requests
 * changed counts by how it differs now from how it was before the first of them; one that is as before is left out.
 */
export function total(requests: readonly (readonly Snapshot.FileDiff[])[]): Snapshot.FileDiff[] {
  const files = Map.groupBy(
    requests.flat().filter((item) => item.file !== undefined),
    (item) => unquoteGitPath(item.file ?? ""),
  )
  return [...files].flatMap(([file, items]) => {
    const first = items[0]
    const last = items[items.length - 1]
    if (first.status === "added" && last.status === "deleted") return []
    const status = first.status === "added" ? "added" : last.status === "deleted" ? "deleted" : "modified"
    const counted = {
      file,
      patch: "",
      status: items.length === 1 ? first.status : status,
      additions: items.reduce((sum, item) => sum + item.additions, 0),
      deletions: items.reduce((sum, item) => sum + item.deletions, 0),
    }
    if (items.length === 1) return [counted]
    const before = sides(first.patch ?? "")?.before
    const after = sides(last.patch ?? "")?.after
    if (before === undefined || after === undefined) return [counted]
    if (before === after && status === "modified") return []
    const changes = diffLines(before, after, { maxEditLength: COMPARE_LINES })
    if (!changes) return [counted]
    return [
      {
        ...counted,
        additions: changes.reduce((sum, change) => sum + (change.added ? change.count : 0), 0),
        deletions: changes.reduce((sum, change) => sum + (change.removed ? change.count : 0), 0),
      },
    ]
  })
}

export function counts(diffs: readonly Snapshot.FileDiff[]) {
  return {
    additions: diffs.reduce((sum, item) => sum + item.additions, 0),
    deletions: diffs.reduce((sum, item) => sum + item.deletions, 0),
    files: diffs.length,
  }
}

/** What these messages changed, from the first step's opening snapshot to `to` or the last step's closing one. */
const changes = Effect.fnUntraced(function* (
  snapshot: Snapshot.Interface,
  messages: readonly SessionV1.WithParts[],
  to?: string,
) {
  const parts = messages.flatMap((message) => message.parts)
  const from = parts.flatMap((part) => (part.type === "step-start" && part.snapshot ? [part.snapshot] : [])).at(0)
  const end =
    to ?? parts.flatMap((part) => (part.type === "step-finish" && part.snapshot ? [part.snapshot] : [])).at(-1)
  return from && end ? yield* snapshot.diffFull(from, end) : []
})

/**
 * What each request changed that counts now. While an undo is pending only the requests before it count, and of one
 * that is cut in the middle, the part before the cut.
 */
export const left = Effect.fnUntraced(function* (
  snapshot: Snapshot.Interface,
  messages: readonly SessionV1.WithParts[],
  revert: Session.Info["revert"],
) {
  if (!revert) return requests(messages)
  const order = MessageOrder.to(messages, revert.messageID)
  const kept = messages.flatMap((message) => {
    if (order(message) < 0) return [message]
    const index =
      message.info.id === revert.messageID ? message.parts.findIndex((part) => part.id === revert.partID) : -1
    return index > 0 ? [{ ...message, parts: message.parts.slice(0, index) }] : []
  })
  if (!revert.partID) return requests(kept)
  const from = Math.max(
    0,
    kept.findLastIndex((message) => message.info.role === "user"),
  )
  return [...requests(kept.slice(0, from)), yield* changes(snapshot, kept.slice(from))]
})

/** Tells everyone what the session changed. */
export const publish = Effect.fnUntraced(function* (
  sessions: Session.Interface,
  events: EventV2.Interface,
  input: { sessionID: SessionID; diff: Snapshot.FileDiff[] },
) {
  yield* sessions.setSummary({ sessionID: input.sessionID, summary: counts(input.diff) })
  yield* events.publish(Session.Event.Diff, input)
})

/** What each request of these messages changed, as the last summary stored it. */
export function requests(messages: readonly SessionV1.WithParts[]) {
  return messages.map((message) => (message.info.role === "user" ? (message.info.summary?.diffs ?? []) : []))
}

export interface Interface {
  /** `to` is the snapshot a request that was stopped ended with, which no step of it recorded. */
  readonly summarize: (input: { sessionID: SessionID; messageID: MessageID; to?: string }) => Effect.Effect<void>
  readonly diff: (input: { sessionID: SessionID; messageID?: MessageID }) => Effect.Effect<Snapshot.FileDiff[]>
  readonly computeDiff: (input: { messages: SessionV1.WithParts[] }) => Effect.Effect<Snapshot.FileDiff[]>
}

export class Service extends Context.Service<Service, Interface>()("@vector/SessionSummary") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const snapshot = yield* Snapshot.Service
    const events = yield* EventV2Bridge.Service
    const config = yield* Config.Service
    const database = yield* Database.Service

    const computeDiff = Effect.fn("SessionSummary.computeDiff")((input: { messages: SessionV1.WithParts[] }) =>
      changes(snapshot, input.messages),
    )

    const summarize = Effect.fn("SessionSummary.summarize")(function* (input: {
      sessionID: SessionID
      messageID: MessageID
      to?: string
    }) {
      if ((yield* config.get()).snapshot === false) {
        yield* publish(sessions, events, { sessionID: input.sessionID, diff: [] })
        return
      }
      const all = yield* sessions.messages({ sessionID: input.sessionID }).pipe(Effect.orDie)
      if (!all.length) return

      const messages = all.filter(
        (m) => m.info.id === input.messageID || (m.info.role === "assistant" && m.info.parentID === input.messageID),
      )
      const target = messages.find((m) => m.info.id === input.messageID)
      if (!target || target.info.role !== "user") return
      const msgDiffs = yield* changes(snapshot, messages, input.to)
      target.info.summary = { ...target.info.summary, diffs: msgDiffs }
      yield* sessions.updateMessage(target.info)
      // An undo that came while this was counted has already said what is left.
      if ((yield* sessions.get(input.sessionID).pipe(Effect.orDie)).revert) return
      yield* publish(sessions, events, { sessionID: input.sessionID, diff: total(requests(all)) })
    })

    const diff = Effect.fn("SessionSummary.diff")(function* (input: { sessionID: SessionID; messageID?: MessageID }) {
      if (!input.messageID) {
        const revert = yield* sessions.get(input.sessionID).pipe(
          Effect.map((session) => session.revert),
          Effect.catchCause(() => Effect.void),
        )
        const all = yield* sessions.messages({ sessionID: input.sessionID }).pipe(Effect.orElseSucceed(() => []))
        return total(yield* left(snapshot, all, revert || undefined))
      }
      const message = yield* MessageV2.getInfo({ sessionID: input.sessionID, messageID: input.messageID }).pipe(
        Effect.provideService(Database.Service, database),
        Effect.catchIf(NotFoundError.isInstance, () => sessions.get(input.sessionID).pipe(Effect.as(undefined))),
        Effect.orDie,
      )
      if (!message || message.role !== "user") return []
      const diffs = message.summary?.diffs ?? []
      return diffs.map((item) => {
        if (item.file === undefined) return item
        const file = unquoteGitPath(item.file)
        if (file === item.file) return item
        return { ...item, file }
      })
    })

    return Service.of({ summarize, diff, computeDiff })
  }),
)

export const DiffInput = Schema.Struct({
  sessionID: SessionID,
  messageID: Schema.optional(MessageID),
})
export type DiffInput = Schema.Schema.Type<typeof DiffInput>

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [Session.node, Snapshot.node, EventV2Bridge.node, Config.node, Database.node],
})

export * as SessionSummary from "./summary"
