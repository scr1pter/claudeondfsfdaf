export * as V2Transcript from "./v2-transcript"

import { DateTime, Effect, Option, Schema } from "effect"
import { and, asc, desc, eq, inArray, lt, or } from "drizzle-orm"
import { Database } from "@vectordevai/core/database/database"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import { SessionMessage } from "@vectordevai/core/session/message"
import { MessageOrder } from "@vectordevai/core/session/message-order"
import { MessageTable, SessionMessageTable } from "@vectordevai/core/session/sql"
import { Hash } from "@vectordevai/core/util/hash"
import { MessageV2 } from "./message-v2"
import { MessageID, PartID, type SessionID } from "./schema"
import type { SessionV1 } from "@vectordevai/core/v1/session"

// The V2 engine runs the Vector agents the desktop launches and its automations, and keeps their messages in a table of
// its own. The app reads a session over the classic routes, so these give it that work in the classic shape, beside
// whatever the classic engine did in the same session. The classic engine's own reads do not come through here.

type Session = Pick<SessionV1.SessionInfo, "id" | "directory" | "model" | "agent">
type Position = { readonly id: string; readonly time: number }
type Entry = Position & { readonly message: SessionV1.WithParts }

// A prompt or a compaction starts a turn, and the assistant steps after it belong to it. The other types are the
// engine's own notes: context updates and agent and model switches.
const TURNS = ["user", "compaction"] as const
const SHOWN = [...TURNS, "assistant"] as const

const decode = Schema.decodeUnknownEffect(SessionMessage.Message)

/** The session's newest `limit` messages before the cursor, oldest first, and a cursor when it holds older ones. */
export const page = Effect.fn("V2Transcript.page")(function* (input: {
  session: Session
  limit: number
  before?: string
}) {
  const classic = yield* MessageV2.page({ sessionID: input.session.id, limit: input.limit, before: input.before })
  const steps = yield* entries(input.session, {
    limit: input.limit + 1,
    before: input.before ? MessageV2.cursor.decode(input.before) : undefined,
  })
  if (steps.length === 0) return classic
  const merged = merge(classic.items, steps)
  const kept = merged.slice(-input.limit)
  const more = classic.more || merged.length > kept.length
  return {
    items: kept.map((entry) => entry.message),
    more,
    cursor: more ? MessageV2.cursor.encode({ id: MessageID.make(kept[0].id), time: kept[0].time }) : undefined,
  }
})

/** Every message of the session, given its classic ones. */
export const all = Effect.fn("V2Transcript.all")(function* (session: Session, classic: SessionV1.WithParts[]) {
  const steps = yield* entries(session)
  if (steps.length === 0) return classic
  return merge(classic, steps).map((entry) => entry.message)
})

/** One V2 message, by the id these reads give it. */
export const get = Effect.fn("V2Transcript.get")(function* (session: Session, messageID: MessageID) {
  return (yield* entries(session)).find((entry) => entry.message.info.id === messageID)?.message
})

/**
 * Whether the V2 engine began the session, as it does a launched agent's and an automation's own. The classic engine
 * would answer a message there without the history. A chat of the user's own that an automation added to is classic.
 */
export const began = Effect.fn("V2Transcript.began")(function* (sessionID: SessionID) {
  const { db } = yield* Database.Service
  const first = yield* db
    .select({ time: SessionMessageTable.time_created })
    .from(SessionMessageTable)
    .where(and(eq(SessionMessageTable.session_id, sessionID), inArray(SessionMessageTable.type, SHOWN)))
    .orderBy(asc(SessionMessageTable.seq))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  if (!first) return false
  const earlier = yield* db
    .select({ id: MessageTable.id })
    .from(MessageTable)
    .where(and(eq(MessageTable.session_id, sessionID), lt(MessageTable.time_created, first.time)))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  return earlier === undefined
})

/** The ids of the session's V2 messages. */
export const ids = Effect.fn("V2Transcript.ids")(function* (session: Session) {
  return (yield* entries(session)).map((entry) => entry.message.info.id)
})

/**
 * Where each of the session's V2 messages stands to one message of it (MessageOrder.to). The classic engine's fork and
 * undo leave the V2 messages out.
 */
export const around = Effect.fn("V2Transcript.around")(function* (session: Session, messageID: MessageID) {
  const steps = (yield* entries(session)).map((entry) => entry.message)
  if (steps.length === 0) return []
  const named = yield* MessageV2.getInfo({ sessionID: session.id, messageID }).pipe(Effect.option)
  return steps.map(MessageOrder.to([...steps, ...Option.toArray(Option.map(named, (info) => ({ info })))], messageID))
})

const merge = (classic: SessionV1.WithParts[], steps: Entry[]) =>
  [
    ...classic.map((message): Entry => ({ id: message.info.id, time: message.info.time.created, message })),
    ...steps,
  ].toSorted((a, b) => a.time - b.time || (a.id < b.id ? -1 : 1))

const entries = Effect.fnUntraced(function* (
  session: Session,
  range: { readonly limit?: number; readonly before?: Position } = {},
) {
  const { db } = yield* Database.Service
  const before = range.before
  const query = db
    .select()
    .from(SessionMessageTable)
    .where(
      and(
        eq(SessionMessageTable.session_id, session.id),
        inArray(SessionMessageTable.type, SHOWN),
        before
          ? or(
              lt(SessionMessageTable.time_created, before.time),
              and(
                eq(SessionMessageTable.time_created, before.time),
                lt(SessionMessageTable.id, SessionMessage.ID.make(before.id)),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(SessionMessageTable.time_created), desc(SessionMessageTable.id))
  const newest = yield* (range.limit === undefined ? query : query.limit(range.limit)).all().pipe(Effect.orDie)
  const rows = newest.toSorted((a, b) => a.seq - b.seq)
  if (rows.length === 0) return []
  // The page may start in the middle of a turn, whose steps still have to name the message that started it.
  const turn = yield* db
    .select()
    .from(SessionMessageTable)
    .where(
      and(
        eq(SessionMessageTable.session_id, session.id),
        inArray(SessionMessageTable.type, TURNS),
        lt(SessionMessageTable.seq, rows[0].seq),
      ),
    )
    .orderBy(desc(SessionMessageTable.seq))
    .limit(1)
    .get()
    .pipe(Effect.orDie)
  const messages = yield* Effect.forEach(rows, (row) =>
    decode({ ...row.data, id: row.id, type: row.type }).pipe(
      // Another version of Vector may have written the row. Its place is kept, so the rest of the session still reads.
      Effect.tapError(() => Effect.logWarning("v2 message could not be read", { sessionID: session.id, id: row.id })),
      Effect.orElseSucceed(() => unreadable(session, row)),
      Effect.map((message) => ({ row, message })),
    ),
  )
  return messages.flatMap(({ row, message }, index): Entry[] => {
    const position = { id: row.id, time: row.time_created }
    if (message.type === "assistant") {
      const parent = rows.slice(0, index).findLast((item) => item.type !== "assistant") ?? turn
      return [{ ...position, message: assistant(session, message, parent ? turnID(parent) : MessageID.make(row.id)) }]
    }
    if (message.type !== "user" && message.type !== "compaction") return []
    // An answer that could not be read may name no model.
    const answer = messages
      .slice(index + 1)
      .find((item) => item.message.type === "assistant" && item.message.model.id)?.message
    return [
      {
        ...position,
        message: start(session, message, turnID(row), answer?.type === "assistant" ? answer : undefined),
      },
    ]
  })
})

/** What stands in the place of a message that cannot be read. */
function unreadable(
  session: Session,
  row: Pick<typeof SessionMessageTable.$inferSelect, "id" | "type" | "time_created">,
) {
  const text = "This message could not be read."
  const created = DateTime.makeUnsafe(row.time_created)
  if (row.type !== "assistant") return SessionMessage.User.make({ id: row.id, type: "user", text, time: { created } })
  return SessionMessage.Assistant.make({
    id: row.id,
    type: "assistant",
    agent: session.agent ?? "build",
    model: {
      id: session.model?.id ?? ModelV2.ID.make(""),
      providerID: session.model?.providerID ?? ProviderV2.ID.make(""),
    },
    content: [SessionMessage.AssistantText.make({ type: "text", id: row.id, text })],
    time: { created, completed: created },
  })
}

/**
 * The app orders and finds messages by id as well as by time. A caller may name a prompt as it likes, such as the
 * desktop's `msg_vector_<hash>`, so such a prompt is given the id it would have had when it was sent.
 */
function turnID(row: { readonly id: string; readonly time_created: number }) {
  if (/^msg_[0-9a-f]{12}[0-9A-Za-z]{14}$/.test(row.id)) return MessageID.make(row.id)
  const time = (BigInt(row.time_created) * 0x1000n) & 0xffffffffffffn
  return MessageID.make(`msg_${time.toString(16).padStart(12, "0")}${Hash.fast(row.id).slice(0, 14)}`)
}

/** A part's id follows its place in the message, which only grows, so a later read gives the same part the same id. */
const base = (session: Session, messageID: MessageID, index: number, nested?: number) => ({
  id: PartID.make(
    `prt_${messageID.slice(4)}${String(index).padStart(5, "0")}${nested === undefined ? "" : String(nested).padStart(3, "0")}`,
  ),
  sessionID: session.id,
  messageID,
})

function start(
  session: Session,
  message: SessionMessage.User | SessionMessage.Compaction,
  id: MessageID,
  answer: SessionMessage.Assistant | undefined,
): SessionV1.WithParts {
  const model = answer?.model ?? session.model
  return {
    info: {
      id,
      sessionID: session.id,
      role: "user",
      time: { created: DateTime.toEpochMillis(message.time.created) },
      agent: (message.type === "user" ? message.agent : undefined) ?? answer?.agent ?? session.agent ?? "build",
      model: {
        providerID: model?.providerID ?? ProviderV2.ID.make(""),
        modelID: model?.id ?? ModelV2.ID.make(""),
        ...(model?.variant ? { variant: model.variant } : {}),
      },
    },
    parts:
      message.type === "compaction"
        ? [{ ...base(session, id, 0), type: "compaction", auto: message.reason === "auto" }]
        : [
            { ...base(session, id, 0), type: "text", text: message.text },
            ...(message.files ?? []).map(
              (file, index): SessionV1.FilePart => ({
                ...base(session, id, index + 1),
                type: "file",
                mime: file.mime,
                url: file.uri,
                ...(file.name ? { filename: file.name } : {}),
              }),
            ),
          ],
  }
}

function assistant(session: Session, message: SessionMessage.Assistant, parentID: MessageID): SessionV1.WithParts {
  const id = MessageID.make(message.id)
  return {
    info: {
      id,
      sessionID: session.id,
      role: "assistant",
      parentID,
      time: {
        created: DateTime.toEpochMillis(message.time.created),
        ...(message.time.completed ? { completed: DateTime.toEpochMillis(message.time.completed) } : {}),
      },
      modelID: message.model.id,
      providerID: message.model.providerID,
      ...(message.model.variant ? { variant: message.model.variant } : {}),
      mode: message.agent,
      agent: message.agent,
      path: { cwd: session.directory, root: session.directory },
      cost: message.cost ?? 0,
      ...(message.unpriced ? { unpriced: true } : {}),
      ...(message.billing ? { billing: message.billing } : {}),
      tokens: {
        input: message.tokens?.input ?? 0,
        output: message.tokens?.output ?? 0,
        reasoning: message.tokens?.reasoning ?? 0,
        cache: { read: message.tokens?.cache.read ?? 0, write: message.tokens?.cache.write ?? 0 },
      },
      ...(message.finish ? { finish: message.finish } : {}),
      ...(message.error ? { error: failure(message.error) } : {}),
    },
    parts: message.content.map((content, index) => part(session, id, message, content, index)),
  }
}

function failure(error: SessionMessage.AssistantError): NonNullable<SessionV1.Assistant["error"]> {
  if (error.type !== "free_models_limit") return { name: "UnknownError", data: { message: error.message } }
  return {
    name: "FreeModelsLimitError",
    data: { code: error.code, reason: error.reason, resetAt: error.resetAt, message: error.message },
  }
}

function part(
  session: Session,
  messageID: MessageID,
  message: SessionMessage.Assistant,
  content: SessionMessage.AssistantContent,
  index: number,
): SessionV1.Part {
  const own = base(session, messageID, index)
  if (content.type === "text") return { ...own, type: "text", text: content.text }
  if (content.type === "reasoning") {
    const completed = content.time?.completed ?? message.time.completed
    return {
      ...own,
      type: "reasoning",
      text: content.text,
      time: {
        start: DateTime.toEpochMillis(content.time?.created ?? message.time.created),
        ...(completed ? { end: DateTime.toEpochMillis(completed) } : {}),
      },
    }
  }
  return {
    ...own,
    type: "tool",
    callID: content.id,
    tool: content.name,
    state: toolState(content, (nested) => base(session, messageID, index, nested)),
  }
}

function toolState(
  tool: SessionMessage.AssistantTool,
  nested: (index: number) => ReturnType<typeof base>,
): SessionV1.ToolState {
  const state = tool.state
  if (state.status === "pending") return { status: "pending", input: {}, raw: state.input }
  // The tool cards read the classic names: a file tool's `filePath`, and the diff an edit reports about its one file.
  const input = { ...state.input, ...(typeof state.input.path === "string" ? { filePath: state.input.path } : {}) }
  const metadata = {
    ...state.structured,
    ...(tool.name === "edit" && Array.isArray(state.structured.files) ? { filediff: state.structured.files[0] } : {}),
  }
  const started = DateTime.toEpochMillis(tool.time.ran ?? tool.time.created)
  if (state.status === "running") return { status: "running", input, metadata, time: { start: started } }
  const time = { start: started, end: tool.time.completed ? DateTime.toEpochMillis(tool.time.completed) : started }
  if (state.status === "error") return { status: "error", input, metadata, error: state.error.message, time }
  const files = state.content.flatMap((item) => (item.type === "file" ? [item] : []))
  return {
    status: "completed",
    input,
    metadata,
    title: "",
    output: state.content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n"),
    time: { ...time, ...(tool.time.pruned ? { compacted: DateTime.toEpochMillis(tool.time.pruned) } : {}) },
    ...(files.length
      ? {
          attachments: files.map(
            (file, index): SessionV1.FilePart => ({
              ...nested(index),
              type: "file",
              mime: file.mime,
              url: file.uri,
              ...(file.name ? { filename: file.name } : {}),
            }),
          ),
        }
      : {}),
  }
}
