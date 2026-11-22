import type { EntitlementSnapshot } from "../../packages/schema/src/codium-entitlements.js"
import {
  OPS_INTERNAL_PREFIX,
  type ConfigBody,
  type OpsAction,
  type OpsPlan,
  type ReleaseAnswer,
  type ReleaseBody,
} from "../../packages/ops-worker/src/protocol.js"
import { readSwitch } from "./codium-switches.js"
import { internalConfigured, internalFetch } from "./hosted-internal.js"
import { ApiError } from "./http.js"
import { opsWorkerAccountsKey } from "./ops-accounts.js"
import { persistentStore } from "./persistent-store.js"

/*
 * Vector's server side of the ops Worker (WP A47; the Worker is A46, `packages/ops-worker`, and its interface is
 * `packages/ops-worker/src/protocol.ts`). Every call is one of the Worker's signed internal actions (A37's HMAC under the
 * `ops` service key, VECTOR_OPS_SHARED_SECRET), sent to `<VECTOR_OPS_WORKER_URL>/internal/v1/<action>`. A47 sends:
 *
 *   config {account, domains, monitors}   the verified domains and On Call URLs (ops-settings.ts), after every change
 *   release {account, repositoryId, ...}   a production deployment that succeeded (github-webhook-handlers/ops.ts)
 *   flags {kill}                           the owner's `ops` switch (codium-owner-api.ts)
 *
 * A48 adds `plan` (the ops provisioner, codium-provisioners.ts, from `opsPlanFor`) and `erase` (the same provisioner on
 * account deletion). `state` and `suspend` belong to the screens and the guard (A50); `opsCall` is ready for them.
 * R46-2: `GET /api/ops/monitors` also reads `state`, softly, for monitors stuck on the resolver (`opsResolverStuck`).
 * Nothing here logs an account, a URL or an answer.
 */

const ACCOUNT = /^[\x21-\x7e]{1,128}$/
const ANSWER_BYTES = 64 * 1024
/**
 * The actions that can leave an account's data at the Worker (its plan, config, releases and baselines, its hold).
 * OPS-WORKER-ERASE-GAP: each is recorded in `ops:worker` (ops-accounts.ts) before it is sent.
 */
const HOLDING: ReadonlySet<OpsAction> = new Set(["plan", "config", "release", "suspend"])
const RELEASE_REASONS = new Set(["not-in-plan", "off", "stale", "older", "duplicate", "daily-limit", "not-verified"])

/** VECTOR_OPS_ENABLED=true: the owner says the ops services are set up. The `ops` switch turns them off at runtime. */
export function opsEnabled() {
  return process.env.VECTOR_OPS_ENABLED === "true"
}

/**
 * The Worker's origin from VECTOR_OPS_WORKER_URL: `https:` with no path, query or credentials (plain `http:` to
 * localhost only outside production, for a local Worker). Undefined when it is missing or not valid.
 */
export function opsWorkerOrigin(): URL | undefined {
  const value = process.env.VECTOR_OPS_WORKER_URL?.trim()
  if (!value) return undefined
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  const production = process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production"
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local && !production)) return undefined
  if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== ""))
    return undefined
  return new URL(url.origin)
}

/** Whether this server can call the Worker: VECTOR_OPS_ENABLED, its address and the shared secret. */
export function opsConfigured() {
  return opsEnabled() && opsErasable()
}

/**
 * Whether the Worker can still be asked to erase an account: its address and the shared secret, whether or not
 * VECTOR_OPS_ENABLED is still true, so account deletion (P5, WP A57) erases what the Worker holds after the owner turns
 * the ops services off. Every other action needs `opsConfigured()`.
 */
export function opsErasable() {
  return opsWorkerOrigin() !== undefined && internalConfigured("ops")
}

function unavailable() {
  return new ApiError(503, "OPS_UNAVAILABLE", "Vector's production checks are temporarily unavailable.")
}

/**
 * Refuses with 503 `OPS_UNAVAILABLE` while the ops services are not configured, and `OPS_PAUSED` while the owner's `ops`
 * switch is off. Writes that add work check this; removing settings and reading them never do.
 */
export async function requireOpsService(fetcher: typeof fetch = fetch, now = Date.now()) {
  if (!opsConfigured()) throw unavailable()
  if ((await readSwitch("ops", fetcher, { now })) !== "on")
    throw new ApiError(503, "OPS_PAUSED", "Vector's production checks are paused. Try again later.")
}

/**
 * One signed call to the Worker. The answer must be a 2xx JSON object; anything else (the Worker unreachable, a
 * refusal, a malformed answer) is 503 `OPS_UNAVAILABLE`, so a caller never acts on a half-applied change. Before a
 * `plan`, `config`, `release` or `suspend` is sent, the account is recorded in `ops:worker` (NX keeps the first call),
 * so its deletion waits for the Worker's erase even after the daily cleanup drops it from `ops:accounts`. A store that
 * cannot take that write is 503 `OPS_UNAVAILABLE` too, and the Worker is not called (fail closed), as with any
 * other failure here.
 */
export async function opsCall(
  action: OpsAction,
  body: Readonly<Record<string, unknown>>,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<Record<string, unknown>> {
  const origin = opsWorkerOrigin()
  if ((!opsEnabled() && action !== "erase") || !origin || !internalConfigured("ops")) throw unavailable()
  if (action !== "flags" && (typeof body.account !== "string" || !ACCOUNT.test(body.account))) throw unavailable()
  if (HOLDING.has(action))
    await persistentStore(["ZADD", opsWorkerAccountsKey(), "NX", now, body.account as string], fetcher).catch(() => {
      throw unavailable()
    })
  let response: Response
  try {
    response = await internalFetch(
      "ops",
      new URL(`${OPS_INTERNAL_PREFIX}${action}`, origin),
      { method: "POST", body: JSON.stringify(body) },
      fetcher,
      now,
    )
  } catch {
    throw unavailable()
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw unavailable()
  }
  const text = await response.text().catch(() => "")
  if (!text || text.length > ANSWER_BYTES) throw unavailable()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw unavailable()
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw unavailable()
  return parsed as Record<string, unknown>
}

/** Replaces the account's verified domains and On Call URLs on the Worker. Answers how many monitors it now probes. */
export async function opsConfig(body: ConfigBody, fetcher: typeof fetch = fetch, now = Date.now()) {
  const answer = await opsCall("config", body, fetcher, now)
  if (!Number.isSafeInteger(answer.monitors)) throw unavailable()
  return {
    monitors: answer.monitors as number,
    probed: Number.isSafeInteger(answer.probed) ? (answer.probed as number) : 0,
  }
}

/** Asks the Worker to watch a production release (Release Guard). Its answer says whether it will, or why not. */
export async function opsRelease(body: ReleaseBody, fetcher: typeof fetch = fetch, now = Date.now()) {
  const answer = await opsCall("release", body, fetcher, now)
  if (answer.accepted === true && Number.isSafeInteger(answer.startAt) && Number.isSafeInteger(answer.endAt))
    return { accepted: true, startAt: answer.startAt as number, endAt: answer.endAt as number } satisfies ReleaseAnswer
  if (answer.accepted === false && typeof answer.reason === "string" && RELEASE_REASONS.has(answer.reason))
    return { accepted: false, reason: answer.reason } as ReleaseAnswer
  throw unavailable()
}

/** R46-2: the checks in a row with no answer from the Worker's resolver after which a monitor shows as stuck there. */
export const OPS_RESOLVER_STUCK_CHECKS = 6

/**
 * R46-2: the account's monitors whose host the Worker could not look up `OPS_RESOLVER_STUCK_CHECKS` checks in a row
 * (its `state` answers each monitor's `resolverStreak`), by monitor id. Such a monitor is never probed or reported, so
 * this is the only sign of it. Read soft: empty while the ops services are not configured, the Worker cannot be
 * reached or its answer is not readable, so the monitors list never fails because of it.
 */
export async function opsResolverStuck(
  account: string,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<ReadonlySet<string>> {
  if (!opsConfigured()) return new Set()
  try {
    const answer = await opsCall("state", { account }, fetcher, now)
    const monitors: unknown[] = Array.isArray(answer.monitors) ? answer.monitors : []
    return new Set(
      monitors.flatMap((monitor) => {
        const { id, resolverStreak } = (monitor ?? {}) as { id?: unknown; resolverStreak?: unknown }
        return typeof id === "string" &&
          typeof resolverStreak === "number" &&
          Number.isSafeInteger(resolverStreak) &&
          resolverStreak >= OPS_RESOLVER_STUCK_CHECKS
          ? [id]
          : []
      }),
    )
  } catch {
    return new Set()
  }
}

/**
 * Copies the owner's `ops` switch to the Worker's own kill flag, which every account reads at each wake. The switch
 * already stops new settings and releases here; "failed" tells the owner to apply it again (or to set the flag
 * directly, owner-actions/hosted-ops.md).
 */
export async function syncOpsKillFlag(
  switchedOff: boolean,
  fetcher: typeof fetch = fetch,
  now = Date.now(),
): Promise<"updated" | "failed" | "not-configured"> {
  if (!opsConfigured()) return "not-configured"
  try {
    const answer = await opsCall("flags", { kill: switchedOff }, fetcher, now)
    return answer.kill === switchedOff ? "updated" : "failed"
  } catch {
    return "failed"
  }
}

const DAY_MS = 86_400_000
/** A pushed plan lasts until the period's end plus this (A46: periodEnd + 24 h), so a lost update stops by itself. */
export const OPS_PLAN_GRACE_MS = DAY_MS
/**
 * While a payment is retried On Call keeps checking (§4.4), for at most this long from the push; the plan ends sooner
 * when the subscription ends. The Worker refuses a validUntil more than 40 days ahead.
 */
export const OPS_PAUSED_MS = 35 * DAY_MS
const OPS_MAX_AHEAD_MS = 39 * DAY_MS

/**
 * What the ops Worker may do for an account, from its entitlement snapshot (§4.4's On Call and Release Guard rows):
 * - active and renewing: the plan's On Call checks and Release Guard watches, until the period's end plus a day;
 * - paused: On Call keeps checking through Stripe's retry window, Release Guard starts no new watch;
 * - ended, frozen, no plan, or a plan without ops: nothing, from now.
 * Caps are the snapshot's own (ENTITLEMENTS ops, ramp applied), never the public copy, so a perk that is not listed yet
 * still has its caps here; nothing reaches the Worker until the account sets something up (H1 is the listing's job).
 */
export function opsPlanFor(snapshot: EntitlementSnapshot, now = Date.now()): OpsPlan {
  const ops = snapshot.plan ? snapshot.caps.ops : null
  const off: OpsPlan = {
    version: snapshot.version,
    domains: 0,
    onCall: null,
    releaseGuard: null,
    validUntil: Math.max(0, Math.min(now, snapshot.updatedAt)),
  }
  if (!ops) return off
  const onCall =
    ops.onCall.urls > 0 && ops.onCall.intervalSec > 0
      ? { urls: ops.onCall.urls, intervalSec: ops.onCall.intervalSec }
      : null
  const releaseGuard =
    ops.releaseGuard.perDay > 0 && ops.releaseGuard.watchMin > 0 && ops.releaseGuard.paths > 0
      ? { perDay: ops.releaseGuard.perDay, watchMin: ops.releaseGuard.watchMin, paths: ops.releaseGuard.paths }
      : null
  const domains = ops.onCall.domains
  if (snapshot.state === "active" || snapshot.state === "renewing")
    return {
      version: snapshot.version,
      domains,
      onCall,
      releaseGuard,
      validUntil: Math.min(snapshot.periodEnd + OPS_PLAN_GRACE_MS, now + OPS_MAX_AHEAD_MS),
    }
  if (snapshot.state === "paused")
    return { version: snapshot.version, domains, onCall, releaseGuard: null, validUntil: now + OPS_PAUSED_MS }
  return off
}
