export * as ZdrMark from "./zdr-mark"

import { sql } from "drizzle-orm"
import { Effect, Option, Schema } from "effect"
import type { Database } from "../database/database"
import { ReviewSessionAdmission } from "../review/session-admission"

const decode = Schema.decodeUnknownOption(Schema.UnknownFromJsonString)

/**
 * Zero data retention's mark (ZDR_STICKY_METADATA) on a session that has sent under it, or on the nearest one above it:
 * a child made before its parent first sent under it has none of its own. Undefined when there is none.
 */
export const find = Effect.fn("ZdrMark.find")(function* (db: Database.Interface["db"], sessionID: string) {
  const path = ReviewSessionAdmission.ZDR_STICKY_METADATA_PATH
  const row = yield* db.get<{ mark: string } | undefined>(
    sql`WITH RECURSIVE line(id, depth) AS (
      SELECT ${sessionID}, 0
      UNION ALL
      SELECT session.parent_id, line.depth + 1 FROM session JOIN line ON session.id = line.id
      WHERE session.parent_id IS NOT NULL AND line.depth < 100
    )
    SELECT session.metadata -> ${path} AS mark FROM line JOIN session ON session.id = line.id
    WHERE json_type(session.metadata, ${path}) IS NOT NULL
    ORDER BY line.depth LIMIT 1`,
  )
  if (!row) return undefined
  // Any value marks it (ZdrState.sticky), so one that cannot be read does too.
  return Option.getOrElse(decode(row.mark), () => ({}))
})

/** The metadata of a new session that works for another: that one's mark, and nothing else of it. */
export const inherited = Effect.fn("ZdrMark.inherited")(function* (
  db: Database.Interface["db"],
  sessionID: string | undefined,
) {
  const mark = sessionID === undefined ? undefined : yield* find(db, sessionID).pipe(Effect.orDie)
  return mark === undefined ? undefined : { [ReviewSessionAdmission.ZDR_STICKY_METADATA]: mark }
})
