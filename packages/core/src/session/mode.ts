export * as SessionMode from "./mode"

import { isDeepStrictEqual } from "node:util"
import { eq } from "drizzle-orm"
import { Context, Effect } from "effect"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import type { Database } from "../database/database"
import { SessionTable } from "./sql"

type Node = PermissionMode.Node & { readonly parentID?: string | null }

/**
 * The mode a conversation runs in: its own mark, or that of the nearest session above it, so a helper follows the
 * conversation that started it at every question. A session that is gone ends the walk. A lineage that loops, or is
 * deeper than any real one, is Manual: it is never taken for a conversation without a mode.
 */
export const effective = <E>(lookup: (id: string) => Effect.Effect<Node | undefined, E>, sessionID: string) => {
  const walk = (id: string, seen: readonly string[]): Effect.Effect<PermissionMode.Mark | undefined, E> => {
    if (seen.includes(id) || seen.length >= 64) return Effect.succeed(PermissionMode.LOCKED)
    return lookup(id).pipe(
      Effect.flatMap((node) => {
        if (!node?.parentID || PermissionMode.decides(node)) return Effect.succeed(PermissionMode.read(node))
        return walk(node.parentID, [...seen, id])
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
 * have written it. Must run inside the event's write transaction, before it is projected or anybody hears of it.
 */
export const normalize = Effect.fn("SessionMode.normalize")(function* (
  db: Database.Interface["db"],
  type: string,
  data: Record<string, unknown>,
  replay: { readonly strictOwner?: boolean } | undefined,
) {
  if (type !== "session.updated" || (yield* Setting)) return data
  const info = data.info as { readonly id: string; readonly metadata?: Readonly<Record<string, unknown>> }
  if (!info.metadata) return data
  const row = yield* db
    .select({ metadata: SessionTable.metadata })
    .from(SessionTable)
    .where(eq(SessionTable.id, info.id as typeof SessionTable.$inferSelect.id))
    .get()
    .pipe(Effect.orDie)
  const held = row?.metadata?.[PermissionMode.KEY]
  if (isDeepStrictEqual(info.metadata[PermissionMode.KEY], held)) return data
  const next = PermissionMode.read(info)
  const stored = PermissionMode.read(row)
  if (replay && next && (stored?.mode !== "manual" || (!replay.strictOwner && stored.by === next.by))) return data
  const { [PermissionMode.KEY]: _, ...metadata } = info.metadata
  return {
    ...data,
    info: { ...info, metadata: held === undefined ? metadata : { ...metadata, [PermissionMode.KEY]: held } },
  }
})
