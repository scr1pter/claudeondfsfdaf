// The V2 session API's hold on zero data retention (scope-finish takeover, after VS-23d). Only the engine's V1 routes
// hold a session's model calls to a zero data retention route (ReviewRoutes): the V2 runner sends through
// @vectordevai/llm, which nothing there holds. So the server package refuses a V2 prompt, resume or compaction of every
// session while zero data retention is on for this computer, of a session that has sent under it, and of a
// `vectorscope.*` session while its review policy is "zdr". The engine answers through this port. A host without it
// cannot read the review policy, so it refuses review sessions only: it has no zero data retention of its own.
import { Context, Effect } from "effect"
import { ZdrPolicy } from "../zdr/policy"

export interface Interface {
  /**
   * Whether this session's model calls must stay on a zero data retention route: it has sent under zero data retention
   * (ZDR_STICKY_METADATA), or it is a review session whose review policy is "zdr".
   */
  readonly zdr: (sessionID: string) => Effect.Effect<boolean>
  /** Whether zero data retention is on for this computer, which holds every session's model calls. */
  readonly everySession: () => Effect.Effect<boolean>
}

export class Service extends Context.Service<Service, Interface>()("@vector/ReviewSessionAdmission") {}

export const ZDR_METADATA = "vector.review.zdr"
export const ZDR_METADATA_PATH = `$."${ZDR_METADATA}"`

/**
 * Zero data retention's mark on a session that has sent while it was on (`{ since }`): the session stays held to it
 * after it is turned off, and its children and forks carry the mark. No later snapshot of the session clears it.
 */
export const ZDR_STICKY_METADATA = "vector.zdr"
export const ZDR_STICKY_METADATA_PATH = `$."${ZDR_STICKY_METADATA}"`

export const REFUSAL =
  "This review session runs under zero data retention, which this session API cannot hold to. Nothing was sent."

/** The V2 session API's refusal of every session while zero data retention is on, until it holds model calls (F1). */
export const GLOBAL_REFUSAL =
  "Zero data retention is on, and this session API can't hold to it yet. Nothing was sent. Use a conversation in the Vector app or terminal, or turn off zero data retention in Settings › Zero data retention."

/** The V2 session API's refusal of a session that has sent under zero data retention, after it was turned off. */
export const STICKY_REFUSAL =
  "This conversation ran under zero data retention, and this session API can't hold to it yet. Nothing was sent. Continue it in the Vector app or terminal."

// Zero data retention for this computer as the engine last applied it (engine zdr/state.ts), for core code that cannot
// reach this port, such as a share link's live updates, which store the conversation on Vector's servers.
const computer = { held: false }

/** The engine sets whether zero data retention is on for this computer, each time the policy in effect changes. */
export function holdEverySession(enabled: boolean) {
  computer.held = enabled
}

/** Whether zero data retention is on for this computer: as the engine last set it, or as VECTOR_ZDR raises it. */
export function everySessionHeld() {
  return computer.held || ZdrPolicy.effective(undefined, ZdrPolicy.OFF, process.env).enabled
}

export function isReviewSession(internal: string | undefined) {
  return internal?.startsWith("vectorscope.") === true
}

export * as ReviewSessionAdmission from "./session-admission"
