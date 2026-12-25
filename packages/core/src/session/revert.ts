export * as SessionRevert from "./revert"

import { and, asc, eq, gt } from "drizzle-orm"
import { DateTime, Effect, Schema } from "effect"
import { Database } from "../database/database"
import { EventV2 } from "../event"
import { RelativePath } from "../schema"
import { Snapshot } from "../snapshot"
import { SessionEvent } from "./event"
import { SessionMessage } from "./message"
import { SessionSchema } from "./schema"
import { SessionMessageTable } from "./sql"

export class MessageNotFoundError extends Schema.TaggedErrorClass<MessageNotFoundError>()(
  "Session.MessageNotFoundError",
  {
    sessionID: SessionSchema.ID,
    messageID: SessionMessage.ID,
  },
) {}

interface BoundaryInput {
  readonly sessionID: SessionSchema.ID
  readonly messageID: SessionMessage.ID
}

const plan = Effect.fn("SessionRevert.plan")(function* (input: BoundaryInput) {
  const db = (yield* Database.Service).db
  const boundary = yield* db
    .select({ seq: SessionMessageTable.seq })
    .from(SessionMessageTable)
    .where(and(eq(SessionMessageTable.session_id, input.sessionID), eq(SessionMessageTable.id, input.messageID)))
    .get()
    .pipe(Effect.orDie)
  if (!boundary) return yield* new MessageNotFoundError(input)
  const rows = yield* db
    .select()
    .from(SessionMessageTable)
    .where(
      and(
        eq(SessionMessageTable.session_id, input.sessionID),
        eq(SessionMessageTable.type, "assistant"),
        gt(SessionMessageTable.seq, boundary.seq),
      ),
    )
    .orderBy(asc(SessionMessageTable.seq))
    .all()
    .pipe(Effect.orDie)
  const decode = Schema.decodeUnknownEffect(SessionMessage.Message)
  const files = new Map<RelativePath, Snapshot.ID>()
  for (const row of rows) {
    const message = yield* decode({ ...row.data, id: row.id, type: row.type }).pipe(Effect.orDie)
    if (message.type !== "assistant" || !message.snapshot?.start) continue
    for (const file of message.snapshot.files ?? [])
      if (!files.has(file)) files.set(file, Snapshot.ID.make(message.snapshot.start))
  }
  return files
})

/**
 * Takes a staged revert's file changes back. The files that changed since it stay as they are, and are the answer. A
 * revert staged without the folder after it cannot tell, so all its files stay.
 */
const takeBack = Effect.fn("SessionRevert.takeBack")(function* (revert: SessionSchema.Info["revert"]) {
  const paths = (revert?.files ?? []).map((file) => file.path)
  if (!revert?.snapshot || !paths.length) return []
  const snapshot = yield* Snapshot.Service
  const original = Snapshot.ID.make(revert.snapshot)
  const changed = revert.after ? yield* snapshot.changed({ from: Snapshot.ID.make(revert.after), paths }) : paths
  const kept = yield* snapshot.changed({ from: original, paths: changed })
  const back = paths.filter((file) => !kept.includes(file))
  if (back.length) yield* snapshot.restore({ files: new Map(back.map((file) => [file, original])) })
  return kept
})

export const stage = Effect.fn("SessionRevert.stage")(function* (input: {
  readonly session: SessionSchema.Info
  readonly messageID: SessionMessage.ID
  readonly files?: boolean
}) {
  const snapshot = yield* Snapshot.Service
  const events = yield* EventV2.Service
  const pending = input.session.revert
  const planned = yield* plan({ sessionID: input.session.id, messageID: input.messageID })
  const kept = new Set<string>([...(pending?.kept ?? []), ...(yield* takeBack(pending))])
  // Taken anew after that, so clearing this revert also brings back what changed since the one before it.
  const original = (yield* snapshot.capture()) ?? (pending?.snapshot ? Snapshot.ID.make(pending.snapshot) : undefined)
  const next = new Map([...planned].filter(([file]) => input.files !== false && !kept.has(file)))
  if (next.size) yield* snapshot.restore({ files: next })
  const after = yield* snapshot.capture()
  const files = original
    ? yield* snapshot.diff({ from: original, to: after ?? original, paths: Array.from(next.keys()) })
    : []
  const revert = {
    messageID: input.messageID,
    snapshot: original,
    after,
    ...(kept.size ? { kept: [...kept] } : {}),
    diff: files
      .map((file) => file.patch)
      .join("")
      .trim(),
    files,
  } satisfies SessionSchema.Info["revert"]
  yield* events.publish(SessionEvent.RevertEvent.Staged, {
    sessionID: input.session.id,
    timestamp: yield* DateTime.now,
    revert,
  })
  return revert
})

export const clear = Effect.fn("SessionRevert.clear")(function* (session: SessionSchema.Info) {
  if (!session.revert) return
  yield* takeBack(session.revert)
  const events = yield* EventV2.Service
  yield* events.publish(SessionEvent.RevertEvent.Cleared, {
    sessionID: session.id,
    timestamp: yield* DateTime.now,
  })
})

export const commit = Effect.fn("SessionRevert.commit")(function* (session: SessionSchema.Info) {
  if (!session.revert) return
  const events = yield* EventV2.Service
  yield* events.publish(SessionEvent.RevertEvent.Committed, {
    sessionID: session.id,
    messageID: session.revert.messageID,
    timestamp: yield* DateTime.now,
  })
})
