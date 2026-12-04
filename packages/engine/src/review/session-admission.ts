// The V2 session routes consult zero data retention for this computer, the active review policy, the server policy, and
// the session's durable holds.
import { and, eq, or, sql } from "drizzle-orm"
import { Effect, Layer } from "effect"
import { Database } from "@vectordevai/core/database/database"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { SCOPE } from "@vectordevai/core/review/prompt"
import { ReviewSessionAdmission } from "@vectordevai/core/review/session-admission"
import { MessageTable, PartTable, SessionTable } from "@vectordevai/core/session/sql"
import { Config } from "@/config/config"
import { SessionID } from "@/session/schema"
import { ZdrState } from "@/zdr/state"
import { ReviewRoutes } from "./route"

// Whether the session's stored record holds it to a zero data retention route: its review's durable "zdr" mark, the
// mark of a session that has sent under zero data retention (any value, as ZdrState.sticky reads it), or an older
// desktop review's prompt that asked for "zdr".
export const storedZdr = Effect.fn("ReviewSessionAdmission.storedZdr")(function* (
  database: Database.Interface,
  sessionID: SessionID,
) {
  const durablyMarked = yield* database.db
    .select({ id: SessionTable.id })
    .from(SessionTable)
    .where(
      and(
        eq(SessionTable.id, sessionID),
        or(
          sql`json_type(${SessionTable.metadata}, ${ReviewSessionAdmission.ZDR_METADATA_PATH}) = 'true'`,
          sql`json_type(${SessionTable.metadata}, ${ReviewSessionAdmission.ZDR_STICKY_METADATA_PATH}) IS NOT NULL`,
        ),
      ),
    )
    .get()
  if (durablyMarked) return true

  // Older desktop reviews recorded their raise-only policy on the V1 user prompt instead of the session.
  const legacyPrompt = yield* database.db
    .select({ id: PartTable.id })
    .from(PartTable)
    .innerJoin(MessageTable, eq(PartTable.message_id, MessageTable.id))
    .where(
      and(
        eq(PartTable.session_id, sessionID),
        eq(MessageTable.session_id, sessionID),
        sql`json_extract(${MessageTable.data}, '$.role') = 'user'`,
        sql`json_extract(${PartTable.data}, '$.type') = 'text'`,
        sql`json_extract(${PartTable.data}, ${`$.metadata."${SCOPE}".privacy`}) = 'zdr'`,
      ),
    )
    .get()
  return legacyPrompt !== undefined
})

const layer = Layer.effect(
  ReviewSessionAdmission.Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const database = yield* Database.Service
    return ReviewSessionAdmission.Service.of({
      zdr: Effect.fn("ReviewSessionAdmission.zdr")(function* (sessionID) {
        if (ReviewRoutes.zdr(sessionID) || ReviewRoutes.held(sessionID)) return true
        const id = SessionID.make(sessionID)
        // A record that cannot be read holds the session.
        if (yield* storedZdr(database, id).pipe(Effect.orElseSucceed(() => true))) return true
        // The server's review policy holds review sessions only.
        const review = yield* database.db
          .select({ internal: SessionTable.internal })
          .from(SessionTable)
          .where(eq(SessionTable.id, id))
          .get()
          .pipe(
            Effect.map((row) => ReviewSessionAdmission.isReviewSession(row?.internal ?? undefined)),
            Effect.orElseSucceed(() => true),
          )
        if (!review) return false
        return ReviewRoutes.serverPolicy((yield* config.getGlobal()).review).privacy === "zdr"
      }),
      // Read live, as the transport reads it (ReviewRoutes.held), so a policy the owner just changed applies at once.
      everySession: () => Effect.sync(() => ZdrState.current().enabled),
    })
  }),
)

export const node = LayerNode.make({ service: ReviewSessionAdmission.Service, layer, deps: [Config.node, Database.node] })

export * as ReviewSessionAdmissionLive from "./session-admission"
