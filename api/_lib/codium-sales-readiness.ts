import { Schema } from "effect"
import { ENTITLEMENTS, type PerkId } from "../../packages/schema/src/codium-entitlements.js"
import { CodiumPlan } from "../../packages/schema/src/codium-plan.js"
import { listedPerks, type ListedPerksOptions } from "./codium-perks.js"
import { readDisabledSet, readSwitch, type SwitchValue } from "./codium-switches.js"
import { COMPUTER_PREFIX, hostedProvider, hostedProviderProblems, type HostedProvider } from "./hosted-provider.js"
import { hostedRatesProblems } from "./hosted-rates.js"
import { hostedSessionProblems } from "./hosted-sessions.js"
import {
  planView,
  servedPlanModels,
  verifiedGatewayModel,
  type ModelPlanCatalogOptions,
} from "./model-plan-catalog-policy.js"
import { modelPlans, type ModelPlanModel } from "./model-plan-config.js"
import { listStripe, modelPlanStripe, stripeRecord } from "./model-plan-stripe.js"

/*
 * The sales readiness guard (owner safeguard of 25 Nov 2026): a Codium plan is sold, by checkout or upgrade, only while
 * Vector can serve it now. The funding check (codium-funding.ts) measures this beside the OpenRouter balance and saves it
 * in the same private record; every sale then checks the saved reading for its plan and re-checks the cheap parts live.
 *
 * A plan can be served when (R1) the `codium` switch is on and at least one paid model the plan may use is served now:
 * the catalog less `models-off`, qualified by accepted route evidence (ROUTE_ACCEPTANCES), which is the rule chat and
 * the public page already apply. A plan with cloud computer hours (Max and Ultra) also needs (R2) a cloud computer a new
 * subscriber can start: its settings complete and valid, the `hosted` switch on, `computer` listed, and, at the
 * scheduled check only, a provider that answers a listing in time. Anything that cannot be read counts as not ready (R4).
 *
 * Nothing here changes an amount, a rate or a plan, and nothing here can open sales: every answer is one more refusal on
 * top of the existing ones. The saved detail carries setting names only, never values, and no amounts. This module does
 * no work at load beyond constants, since it sits on an import cycle (model-plan-account, codium-perks, hosted-sessions).
 */

export const SALES_READINESS_PROBLEMS = [
  // R1: the `codium` switch is off, so chat and keys refuse every request (MODEL_PLANS_DISABLED).
  "codium-off",
  // R1: no paid model this plan may use is served now.
  "no-served-model",
  // R2: hostedSessionProblems, the provider's settings, hostedRatesProblems or VECTOR_HOSTED_MIN_GENERATION.
  "computer-settings",
  // R2: the `hosted` switch is not `on` (`no-new` or `stop`), or could not be read.
  "computer-switch",
  // R2: `computer` is not listed (or perks-off could not be read).
  "computer-not-listed",
  // R2: the provider's listing threw or took longer than the probe's time (scheduled check only).
  "computer-provider",
  // R4: the readiness check itself could not finish.
  "check-failed",
] as const
export type SalesReadinessProblem = (typeof SALES_READINESS_PROBLEMS)[number]

const PLAN_IDS = CodiumPlan.PLANS.map((plan) => plan.id) as [CodiumPlan.PlanId, ...CodiumPlan.PlanId[]]

/** Saved inside the funding record. Setting names only, never values; no amounts. */
export const SalesReadiness = Schema.Struct({
  // "" when every plan is ready; else "vector-100:computer-not-listed|vector-200:computer-not-listed" (sorted).
  signature: Schema.String,
  plans: Schema.Array(
    Schema.Struct({
      plan: Schema.Literals(PLAN_IDS),
      ready: Schema.Boolean,
      problems: Schema.Array(Schema.Literals(SALES_READINESS_PROBLEMS)),
    }),
  ),
  // Missing or invalid cloud computer settings, by env name, at most MAX_SETTINGS.
  settings: Schema.Array(Schema.String),
  // Plans not ready now that were ready at an earlier reading, so subscribers may hold them (the funding check keeps it).
  closedSinceReady: Schema.optional(Schema.Array(Schema.Literals(PLAN_IDS))),
})
export type SalesReadiness = typeof SalesReadiness.Type

/** External facts a test may fake. Production passes nothing. */
export type SalesReadinessInputs = {
  /** The catalog and its route qualification (ROUTE_ACCEPTANCES in production). */
  catalog?: ModelPlanCatalogOptions
  /** The hosted provider; production uses the one VECTOR_HOSTED_PROVIDER names. */
  provider?: HostedProvider
  /** Perk services for listedPerks. */
  perks?: ListedPerksOptions
  /** How long the provider's listing may take at the scheduled check. */
  probeTimeoutMs?: number
  /** How long the whole scheduled check may take before every plan counts as not checked. */
  timeoutMs?: number
}

export const SALES_READINESS_PROBE_MS = 10_000
export const SALES_READINESS_TIMEOUT_MS = 20_000
const MAX_SETTINGS = 20
// What one scheduled check does at most to close checkouts of a plan that closed (R9); the next check does the rest.
const EXPIRE_PAGES = 3
const MAX_EXPIRES = 25
// hosted-sessions.ts's image floor refuses every job start above this generation (its GENERATION_MAX).
const GENERATION_MAX = 1_000_000

const PROBLEM_LINES: Readonly<Record<SalesReadinessProblem, string>> = {
  "codium-off": "the codium switch is off, so chat and keys refuse every request",
  "no-served-model": "no paid model it can use is served (accepted routes in ROUTE_ACCEPTANCES, less models-off)",
  "computer-settings": "the cloud computer's settings are incomplete or invalid",
  "computer-switch": "the hosted switch is not on (no-new or stop, from the owner page or the Vercel spend webhook)",
  "computer-not-listed": "the cloud computer is not listed (computer in CODIUM_LISTED_PERKS, after its reviews)",
  "computer-provider": "the cloud computer's provider did not answer a listing within the check's time",
  "check-failed": "the readiness check could not finish",
}

let override: "ready" | SalesReadinessInputs | undefined

/** Whether a plan includes cloud computer hours (today Max and Ultra), so it also needs a ready computer (R2). */
export function planIncludesComputer(plan: CodiumPlan.PlanId) {
  return (ENTITLEMENTS[plan].hosted?.hours ?? 0) > 0
}

/**
 * The plans with at least one served model they may use (R1): the rule `publicCodiumTiers` uses for `available` and
 * chat applies, so the page and the guard cannot disagree.
 */
export function servedPlanIds(
  models: readonly ModelPlanModel[],
  qualify: (model: ModelPlanModel) => boolean,
  now: number,
): Set<CodiumPlan.PlanId> {
  return new Set(
    PLAN_IDS.filter((plan) =>
      models.some((model) => {
        const view = planView(model, plan, qualify, now)
        return view.access && view.served
      }),
    ),
  )
}

/** VECTOR_HOSTED_MIN_GENERATION as hosted-sessions.ts parses it: invalid stops every job start there (a test pins it). */
export function hostedMinGenerationProblems(env: Record<string, string | undefined> = process.env) {
  const configured = env.VECTOR_HOSTED_MIN_GENERATION?.trim()
  if (!configured) return []
  return !/^\d+$/.test(configured) || Number(configured) > GENERATION_MAX
    ? ["VECTOR_HOSTED_MIN_GENERATION is invalid"]
    : []
}

/** Cloud computer settings a listing of `computer` does not already require: the rates and the image floor. */
export function computerSettingsProblems(env: Record<string, string | undefined> = process.env) {
  return [...hostedRatesProblems(env), ...hostedMinGenerationProblems(env)]
}

/**
 * Whether the public page may offer a plan with a cloud computer: `computer` listed (which already needs the hosted
 * settings and the `hosted` switch on, codium-perks.ts) and its rates and image floor valid.
 */
export function computerListedReady(listed: ReadonlySet<string>) {
  if (override === "ready") return true
  return listed.has("computer") && computerSettingsProblems().length === 0
}

/**
 * The scheduled check (with the provider probe). Never throws: anything that cannot be read marks the plans it decides
 * as not ready. The caller (the funding check) also bounds it in time.
 */
export async function measureSalesReadiness(fetcher: typeof fetch, now: number): Promise<SalesReadiness> {
  if (override === "ready") return everyPlan([])
  const inputs = override ?? {}
  try {
    // Fresh reads first: what the owner switched off a moment ago counts now, and the reads below that go through the
    // 30-second cache (servedPlanModels, listedPerks) find these values in it.
    const [modelsOff, codium, hosted, perksOff] = await Promise.all([
      readDisabledSet("models-off", fetcher, { fresh: true, now }),
      readSwitch("codium", fetcher, { fresh: true, now }),
      readSwitch("hosted", fetcher, { fresh: true, now }).catch(() => undefined),
      readDisabledSet("perks-off", fetcher, { fresh: true, now }).catch(() => undefined),
    ])
    const [served, computer] = await Promise.all([
      servedPlans(inputs, modelsOff, fetcher, now),
      computerReadiness(inputs, { hosted, perksOff, probe: true }, fetcher),
    ])
    const plans = PLAN_IDS.map((plan) => {
      const problems: SalesReadinessProblem[] = [
        ...(codium === "on" ? [] : (["codium-off"] as const)),
        ...(served.has(plan) ? [] : (["no-served-model"] as const)),
        ...(planIncludesComputer(plan) ? computer.problems : []),
      ]
      return { plan, ready: problems.length === 0, problems: [...new Set(problems)].sort() }
    })
    return { signature: signature(plans), plans, settings: computer.settings }
  } catch {
    return everyPlanCheckFailed()
  }
}

/** Every plan not ready because the check could not finish: what a failed or late readiness check saves. */
export function everyPlanCheckFailed(): SalesReadiness {
  return everyPlan(["check-failed"])
}

/** How long the funding check waits for measureSalesReadiness before it saves everyPlanCheckFailed instead. */
export function salesReadinessTimeoutMs() {
  return (override !== "ready" && override?.timeoutMs) || SALES_READINESS_TIMEOUT_MS
}

/**
 * What a saved reading says about selling `plan`, or with no plan about selling every plan: `unknown` when it carries no
 * readiness (an older record), which a sale treats as stale (R4).
 */
export function savedPlanReadiness(readiness: SalesReadiness | undefined, plan?: string): "ready" | "closed" | "unknown" {
  if (override === "ready") return "ready"
  if (!readiness) return "unknown"
  const wanted = readiness.plans.filter((entry) => plan === undefined || entry.plan === plan)
  const complete = plan === undefined ? PLAN_IDS.every((id) => wanted.some((entry) => entry.plan === id)) : true
  return complete && wanted.length > 0 && wanted.every((entry) => entry.ready) ? "ready" : "closed"
}

/**
 * The live re-check at every sale (cheap, no provider probe): R1 for this plan, and for a plan with a cloud computer its
 * settings, the `hosted` switch and the listing. Every switch and kill set is read fresh. Throws propagate; the caller
 * refuses on a throw.
 */
export async function planSellableNow(plan: CodiumPlan.PlanId, fetcher: typeof fetch, now: number) {
  if (override === "ready") return true
  const inputs = override ?? {}
  const computer = planIncludesComputer(plan)
  // Fresh reads first, which also refresh the 30-second cache that servedPlanModels and listedPerks read through.
  const [modelsOff, codium, hosted, perksOff] = await Promise.all([
    readDisabledSet("models-off", fetcher, { fresh: true, now }),
    readSwitch("codium", fetcher, { fresh: true, now }),
    computer ? readSwitch("hosted", fetcher, { fresh: true, now }) : undefined,
    computer ? readDisabledSet("perks-off", fetcher, { fresh: true, now }) : undefined,
  ])
  if (codium !== "on" || !(await servedPlans(inputs, modelsOff, fetcher, now)).has(plan)) return false
  if (!computer) return true
  if (hosted !== "on" || perksOff?.has("computer") || computerSettings(inputs).length > 0) return false
  return (await listedPerks(fetcher, inputs.perks)).has("computer")
}

/** The owner email's lines: one per plan that is not ready, and the missing settings by name. No values, no amounts. */
export function readinessLines(readiness: SalesReadiness) {
  const lines = readiness.plans
    .filter((entry) => !entry.ready)
    .map(
      (entry) =>
        `${CodiumPlan.name(entry.plan)}: ${entry.problems.map((problem) => PROBLEM_LINES[problem]).join("; ")}.`,
    )
  if (readiness.settings.length) lines.push(`Missing or invalid cloud computer settings: ${readiness.settings.join("; ")}.`)
  return lines
}

/**
 * Closes the open checkouts of plans that closed after they were on sale (R9), so a buyer whose Stripe page was already
 * open cannot pay for a plan Vector cannot serve. It lists open Checkout Sessions and expires those whose
 * `metadata.vector_price_id` is one of these plans' prices, with the same call and idempotency key the checkout path
 * uses, so the restricted key needs no new permission. Bounded per call (a few pages, at most MAX_EXPIRES sessions, all
 * at once); `left` says some may still be open, and the next scheduled check tries again. Never throws.
 */
export async function expireClosedPlanCheckouts(plans: readonly CodiumPlan.PlanId[], fetcher: typeof fetch) {
  const prices = new Set(
    modelPlans().flatMap((plan) => (plans.includes(plan.id) && plan.priceID ? [plan.priceID] : [])),
  )
  if (!prices.size) return { expired: 0, left: false }
  try {
    const open = await listStripe("checkout/sessions", [["status", "open"]], { maxPages: EXPIRE_PAGES }, fetcher)
    const targets = open.data.flatMap((session) =>
      typeof session.id === "string" &&
      session.status === "open" &&
      session.mode === "subscription" &&
      stripeRecord(session.metadata) &&
      typeof session.metadata.vector_price_id === "string" &&
      prices.has(session.metadata.vector_price_id)
        ? [session.id]
        : [],
    )
    const settled = await Promise.allSettled(
      targets.slice(0, MAX_EXPIRES).map((id) =>
        modelPlanStripe(
          `checkout/sessions/${encodeURIComponent(id)}/expire`,
          { method: "POST", idempotency: `vector-expire-${id}` },
          fetcher,
        ),
      ),
    )
    const expired = settled.filter((result) => result.status === "fulfilled").length
    return { expired, left: !open.complete || expired < targets.length }
  } catch {
    return { expired: 0, left: true }
  }
}

/**
 * Test seam (R8): "ready" fakes the external facts (route acceptance and the cloud computer) as "every plan can be
 * served", and inputs fake them one by one. Returns the previous value so a restore can put it back. Only the test
 * runner may install one (NODE_ENV=test, which `bun test` sets); putting production back is always allowed. No
 * production module calls this, which a test checks.
 */
export function swapSalesReadinessForTest(next: "ready" | SalesReadinessInputs | undefined) {
  if (next !== undefined && process.env.NODE_ENV !== "test")
    throw new Error("The sales readiness test seam runs only under the test runner.")
  const previous = override
  override = next
  return previous
}

// ── Internals ──────────────────────────────────────────────────────────────────────────────────────────────────────

function everyPlan(problems: SalesReadinessProblem[]): SalesReadiness {
  const plans = PLAN_IDS.map((plan) => ({ plan, ready: problems.length === 0, problems: [...problems] }))
  return { signature: signature(plans), plans, settings: [] }
}

function signature(plans: SalesReadiness["plans"]) {
  return plans
    .filter((entry) => !entry.ready)
    .map((entry) => `${entry.plan}:${[...entry.problems].sort().join(",")}`)
    .join("|")
}

/** R1's served plans, with `models-off` as just read fresh applied again on top of servedPlanModels' cached read. */
async function servedPlans(
  inputs: SalesReadinessInputs,
  modelsOff: ReadonlySet<string>,
  fetcher: typeof fetch,
  now: number,
) {
  const models = (await servedPlanModels(inputs.catalog ?? {}, fetcher)).filter(
    (model) => !modelsOff.has(model.id) && !(model.upstream && modelsOff.has(model.upstream)),
  )
  return servedPlanIds(models, inputs.catalog?.qualify ?? verifiedGatewayModel, now)
}

/** R2's settings, by name only: the session settings, the provider's own (unless a provider is given), rates, floor. */
function computerSettings(inputs: SalesReadinessInputs) {
  return [
    ...new Set([
      ...hostedSessionProblems(inputs.provider ? { provider: inputs.provider } : {}),
      ...(inputs.provider ? [] : hostedProviderProblems()),
      ...computerSettingsProblems(),
    ]),
  ].slice(0, MAX_SETTINGS)
}

/** R2 for the scheduled check. Never throws. */
async function computerReadiness(
  inputs: SalesReadinessInputs,
  state: { hosted: SwitchValue | undefined; perksOff: ReadonlySet<string> | undefined; probe: boolean },
  fetcher: typeof fetch,
): Promise<{ problems: SalesReadinessProblem[]; settings: string[] }> {
  try {
    const settings = computerSettings(inputs)
    const [listed, answered] = await Promise.all([
      // An unreadable perks-off set, or `computer` in it, is not listed (R4), whatever the cached listing says.
      state.perksOff && !state.perksOff.has("computer") ? listedPerks(fetcher, inputs.perks) : new Set<PerkId>(),
      // Only once the settings are complete, so nothing reaches a provider before the owner configured one.
      state.probe && settings.length === 0
        ? providerAnswers(inputs.provider ?? hostedProvider(), inputs.probeTimeoutMs ?? SALES_READINESS_PROBE_MS)
        : true,
    ])
    const problems: SalesReadinessProblem[] = []
    if (settings.length) problems.push("computer-settings")
    if (state.hosted !== "on") problems.push("computer-switch")
    if (!listed.has("computer")) problems.push("computer-not-listed")
    if (!answered) problems.push("computer-provider")
    return { problems, settings }
  } catch {
    return { problems: ["check-failed"], settings: [] }
  }
}

/**
 * Whether the provider answers a listing within `timeoutMs`: its token, team and project work right now. The prefix
 * matches no computer (account prefixes are hex), so the listing is always one page. It only lists: it never starts,
 * stops or deletes anything.
 */
async function providerAnswers(provider: HostedProvider | undefined, timeoutMs: number) {
  if (!provider) return false
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs)
  })
  try {
    return await Promise.race([
      provider.list(`${COMPUTER_PREFIX}probe-`).then(
        (found) => Array.isArray(found),
        () => false,
      ),
      late,
    ])
  } finally {
    clearTimeout(timer)
  }
}
