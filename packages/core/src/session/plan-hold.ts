export * as PlanHold from "./plan-hold"

import { and, asc, eq, inArray, sql } from "drizzle-orm"
import { Effect } from "effect"
import type { Database } from "../database/database"
import type { PermissionV1 } from "../v1/permission"
import { Plan } from "./plan"
import type { SessionSchema } from "./schema"
import { MessageTable, PartTable, SessionTable } from "./sql"

/** The permission a planning conversation's helper is denied in its own session, which keeps it to reading for good. */
export const PERMISSION = "plan_mode"
export const RULE: PermissionV1.Rule = { permission: PERMISSION, pattern: "*", action: "deny" }

const PLANNING =
  "This conversation is planning. Approve or discard the plan, or go on with it in the app, before you send a message here. Nothing was sent."
const MODE =
  "This conversation is still in Plan mode. Send a message in another mode in the app before you send one here. Nothing was sent."
const HELPER =
  "This helper reads for a conversation that is planning, so it cannot be continued here. Continue it through that conversation. Nothing was sent."

/** Whether a session's own rules hold it read-only. */
export function held(rules: PermissionV1.Ruleset | undefined | null) {
  return rules?.some((rule) => rule.permission === PERMISSION && rule.action === "deny") === true
}

/** Whether a session's saved summary has a plan nobody approved yet, being written or ready. */
export function waits(metadata: Record<string, unknown> | undefined | null) {
  const plan = metadata?.plan
  return (
    typeof plan === "object" && plan !== null && "state" in plan && ["drafting", "ready"].includes(String(plan.state))
  )
}

/**
 * Why this session may not take a turn from the V2 runner, or undefined when it may. Only the engine's own loop holds
 * a planning turn to reading; this runner knows nothing of plans, so it must not run one at all.
 */
export const refusal = Effect.fn("PlanHold.refusal")(function* (
  db: Database.Interface["db"],
  sessionID: SessionSchema.ID,
) {
  const session = yield* db
    .select({ metadata: SessionTable.metadata, permission: SessionTable.permission })
    .from(SessionTable)
    .where(eq(SessionTable.id, sessionID))
    .get()
    .pipe(Effect.orDie)
  if (!session) return undefined
  if (held(session.permission)) return HELPER
  if (waits(session.metadata)) return PLANNING
  // A turn can still be a planning one without a plan that waits: one discarded, or a question about an approved one.
  const messages = yield* db
    .select({ id: MessageTable.id, data: MessageTable.data })
    .from(MessageTable)
    .where(and(eq(MessageTable.session_id, sessionID), sql`json_extract(${MessageTable.data}, '$.role') = 'user'`))
    .orderBy(asc(MessageTable.time_created), asc(MessageTable.id))
    .all()
    .pipe(Effect.orDie)
  // This is asked before every turn. Most conversations never went to the plan agent, and for the others the files and
  // images of a message say nothing about a plan.
  if (!messages.some((message) => message.data.role === "user" && message.data.agent === "plan")) return undefined
  const parts = yield* db
    .select({
      messageID: PartTable.message_id,
      data: sql`json_remove(${PartTable.data}, '$.url', '$.source')`.mapWith(PartTable.data),
    })
    .from(PartTable)
    .where(
      inArray(
        PartTable.message_id,
        db
          .select({ id: MessageTable.id })
          .from(MessageTable)
          .where(
            and(eq(MessageTable.session_id, sessionID), sql`json_extract(${MessageTable.data}, '$.role') = 'user'`),
          ),
      ),
    )
    .orderBy(asc(PartTable.id))
    .all()
    .pipe(Effect.orDie)
  const owned = Map.groupBy(parts, (part) => part.messageID)
  return Plan.planning(
    messages.map((message) => ({
      info: { ...message.data, id: message.id },
      parts: (owned.get(message.id) ?? []).map((part) => part.data),
    })),
  )
    ? MODE
    : undefined
})
