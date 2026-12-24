export * as PlanSummary from "./plan-summary"

import { Effect } from "effect"
import { isDeepEqual } from "remeda"
import { Plan } from "@vectordevai/core/session/plan"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import { SubagentLifecycle } from "@/tool/subagent-lifecycle"
import { isRecord } from "@/util/record"
import type { Session } from "./session"
import type { SessionID } from "./schema"

/** Key of the plan's summary in a session's metadata. Only `sync` writes it. */
export const METADATA_KEY = "plan"

/** Metadata as a new session may take it: another session's summary, or one a client made up, is dropped. */
export function without(metadata: Record<string, unknown> | undefined) {
  if (!metadata || !Object.hasOwn(metadata, METADATA_KEY)) return metadata
  return Object.fromEntries(Object.entries(metadata).filter(([key]) => key !== METADATA_KEY))
}

type Sessions = Pick<Session.Interface, "get" | "messages" | "setMetadata">
type Stored = Pick<Session.Info, "directory" | "revert">

/** The session's plan, from its stored messages, so what a compaction folded away still counts. */
export function fold(session: Stored, messages: readonly SessionV1.WithParts[]) {
  return Plan.fold({
    messages,
    // Only the reader knows whether the session works, so a request without a plan is reported as drafting.
    working: true,
    root: session.directory,
    ...(session.revert ? { revert: session.revert } : {}),
  })
}

/** Works the plan out again and writes its summary to the session, when it changed. Never fails its caller. */
export function sync(sessions: Sessions, sessionID: SessionID) {
  return Effect.gen(function* () {
    const session = yield* sessions.get(sessionID)
    const next = Plan.summary(fold(session, yield* sessions.messages({ sessionID })))
    const { [METADATA_KEY]: current, ...rest } = session.metadata ?? {}
    if (isDeepEqual<unknown>(current, next)) return
    yield* sessions.setMetadata({ sessionID, metadata: next ? { ...rest, [METADATA_KEY]: next } : rest })
  }).pipe(
    SubagentLifecycle.metadataLocked,
    Effect.catchCause((cause) => Effect.logWarning("plan summary could not be written", { sessionID, cause })),
  )
}

/** Whether these messages hold any plan marker. */
export function marked(messages: readonly SessionV1.WithParts[]) {
  return messages.some((message) => message.info.role === "user" && Plan.opOf(message.parts) !== undefined)
}

/**
 * Whether the summary says that the plan is carried out. `sync` renews it after every message and plan tool, so until
 * then `offer` has nothing for an agent that carries plans out, and nobody needs to read the conversation to know.
 */
export function done(metadata: Record<string, unknown> | undefined) {
  const plan = metadata?.[METADATA_KEY]
  return isRecord(plan) && plan.state === "done"
}

/** Whether an agent of this name may carry a plan out: not the one that plans, nor one that builds nothing. */
export function carries(agent: string) {
  return agent !== "plan" && agent !== "quick" && agent !== "research"
}

/**
 * The plan tool one step of `agent` is offered, and whether an approved plan is running. Vector's own messages after
 * the person's do not change the answer.
 */
export function offer(input: { agent: string; session: Stored; messages: readonly SessionV1.WithParts[] }) {
  const view = fold(input.session, input.messages)
  const latest = input.messages.findLast((message) => message.info.role === "user" && Plan.spoken(message.parts))
  const op = latest && Plan.opOf(latest.parts)
  if (input.agent === "plan") return { tool: op?.op === "request" ? "plan_write" : undefined, running: false }
  if (!carries(input.agent) || !view.plan) return { tool: undefined, running: false }
  const running = view.approved !== undefined && !Plan.finished(view.plan, view.status)
  const typed = !view.approved && op?.op === "typed" && op.version === view.plan.version
  return { tool: running || typed ? "plan_step" : undefined, running }
}
