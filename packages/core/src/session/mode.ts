export * as SessionMode from "./mode"

import { isDeepStrictEqual } from "node:util"
import { eq } from "drizzle-orm"
import { Context, Effect } from "effect"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import type { Database } from "../database/database"
import { SessionTable } from "./sql"

type Node = PermissionMode.Node & { readonly parentID?: string | null }

/**
 * The mode a session runs in, as PermissionMode.of has it: the highest mark of itself and the sessions above it, so a
 * helper follows the conversation it works for at every question. A session that is gone ends the walk. A lineage that
 * loops, or is deeper than any real one, is Manual: it is never taken for a conversation without a mode.
 */
export const effective = <E>(lookup: (id: string) => Effect.Effect<Node | undefined, E>, sessionID: string) => {
  const walk = (
    id: string,
    seen: readonly string[],
    below?: PermissionMode.Mark,
  ): Effect.Effect<PermissionMode.Mark | undefined, E> => {
    if (seen.includes(id) || seen.length >= 64) return Effect.succeed(PermissionMode.LOCKED)
    return lookup(id).pipe(
      Effect.flatMap((node) => {
        const mark = PermissionMode.read(node) ?? below
        if (!node?.parentID || PermissionMode.separate(node)) return Effect.succeed(mark)
        return walk(node.parentID, [...seen, id], mark)
      }),
    )
  }
  return walk(sessionID, [])
}

/** The same, read from the database alone. */
export const stored = (db: Database.Interface["db"], sessionID: string) =>
  effective(
    (id) =>
      db
        .select({
          parentID: SessionTable.parent_id,
          metadata: SessionTable.metadata,
          internal: SessionTable.internal,
        })
        .from(SessionTable)
        .where(eq(SessionTable.id, id as typeof SessionTable.$inferSelect.id))
        .get()
        .pipe(Effect.orDie),
    sessionID,
  )

/** Provided around the one session update that sets the mode, which the engine's Manual.set publishes. */
export const Setting = Context.Reference<boolean>("@vector/SessionMode/Setting", { defaultValue: () => false })

/**
 * What a session update may say about the mode. Every update carries the session's whole metadata, from a client, from
 * the engine or from a snapshot read earlier, so the stored mark stands and none is brought in. A replay brings the
 * conversation's own history, so it may change the mark, but it never takes Manual from the window that set it. One a
 * client of this server sent (`strictOwner`) never loosens Manual at all: anyone who can read the conversation could
 * have written it. Manual with nobody's key (PermissionMode.STARTED) is no window's, so no replay changes it: only a
 * window does, through the engine's Manual.set. What a session hangs under, and whether it is one of Vector's own runs,
 * is settled when it is made, so no update takes a helper away from the conversation whose mode it follows. Must run
 * inside the event's write transaction, before it is projected or anybody hears of it.
 */
export const normalize = Effect.fn("SessionMode.normalize")(function* (
  db: Database.Interface["db"],
  type: string,
  data: Record<string, unknown>,
  replay: { readonly strictOwner?: boolean } | undefined,
) {
  if (type !== "session.updated" || (yield* Setting)) return data
  const sent = data.info as Node & { readonly id: string }
  const row = yield* db
    .select({
      parentID: SessionTable.parent_id,
      internal: SessionTable.internal,
      metadata: SessionTable.metadata,
    })
    .from(SessionTable)
    .where(eq(SessionTable.id, sent.id as typeof SessionTable.$inferSelect.id))
    .get()
    .pipe(Effect.orDie)
  if (!row) return data
  const info = {
    ...sent,
    ...(sent.parentID !== undefined ? { parentID: row.parentID ?? undefined } : {}),
    ...(sent.internal !== undefined ? { internal: row.internal ?? undefined } : {}),
    // One that names no metadata leaves the stored one, and says so to every window. A replay is kept as it came.
    ...(sent.metadata || replay || !row.metadata ? {} : { metadata: row.metadata }),
  }
  if (!info.metadata) return { ...data, info }
  const held = row.metadata?.[PermissionMode.KEY]
  if (isDeepStrictEqual(info.metadata[PermissionMode.KEY], held)) return { ...data, info }
  const next = PermissionMode.read(info)
  const stored = PermissionMode.read(row)
  if (replay && next && (stored?.mode !== "manual" || (!replay.strictOwner && stored.by === next.by)))
    return { ...data, info }
  const { [PermissionMode.KEY]: _, ...metadata } = info.metadata
  return {
    ...data,
    info: { ...info, metadata: held === undefined ? metadata : { ...metadata, [PermissionMode.KEY]: held } },
  }
})
