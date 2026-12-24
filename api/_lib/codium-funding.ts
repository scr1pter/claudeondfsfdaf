import { rampOwedCents, rampVersion } from "./codium-ramp.js"
import { createHash, randomUUID } from "node:crypto"
import { Option, Schema } from "effect"
import { CodiumPlan, isPlanId } from "../../packages/schema/src/codium-plan.js"
import { codiumKey, owedKeyName } from "./codium-keys.js"
import { ApiError } from "./http.js"
import { MODEL_PLAN_ROOT, modelPlans } from "./model-plan-config.js"
import { notifyOwner } from "./codium-owner.js"
import {
  everyPlanCheckFailed,
  expireClosedPlanCheckouts,
  measureSalesReadiness,
  planSellableNow,
  readinessLines,
  salesReadinessTimeoutMs,
  savedPlanReadiness,
  SalesReadiness,
} from "./codium-sales-readiness.js"
import { stripeRecord } from "./model-plan-stripe.js"
import { persistentStore } from "./persistent-store.js"

/**
 * Whether Vector's OpenRouter balance can pay for every Codium credit customers still hold or are buying. OpenRouter
 * sells credits only through its dashboard (its auto top-up refills the balance; there is no API to buy credits), so
 * Vector cannot fund itself. Instead this check compares the balance with what is owed and pauses new Codium sales,
 * and tells the owner, until the balance covers it again. Every amount here is in cents and private to the server and
 * the owner. The same check measures which plans Vector can serve now (codium-sales-readiness.ts) and saves that too,
 * so a plan nobody can be served is not sold either.
 */
const Funding = Schema.Struct({
  status: Schema.Literals(["open", "paused"]),
  // Why sales are paused (the balance is short of what is needed, the check could not finish, or no plan can be
  // served), or, while sales are open, that some plans are closed because Vector cannot serve them now.
  reason: Schema.optional(Schema.Literals(["short", "unavailable", "no-servable-plan", "some-plans-closed"])),
  // The failed check's error code; the amounts of a failed check are unknown.
  error: Schema.optional(Schema.String),
  checkedAt: Schema.Number,
  since: Schema.Number,
  // When the status, the reason or which plans are closed last changed; an open notice is keyed to it.
  changedAt: Schema.optional(Schema.Number),
  balance: Schema.NullOr(Schema.Number),
  owed: Schema.NullOr(Schema.Number),
  // Credits in checkouts opened recently, which may still be paid for (see reserveCodiumSale).
  reserved: Schema.optional(Schema.NullOr(Schema.Number)),
  required: Schema.NullOr(Schema.Number),
  keys: Schema.NullOr(Schema.Number),
  notifiedAt: Schema.optional(Schema.Number),
  notificationPending: Schema.optional(Schema.Boolean),
  // Private amounts and rates are integer cents; runway is days, or unknown until spend has been observed.
  usage: Schema.optional(Schema.NullOr(Schema.Number)),
  totalCredits: Schema.optional(Schema.NullOr(Schema.Number)),
  usageResetAt: Schema.optional(Schema.Number),
  spendPerDay: Schema.optional(Schema.NullOr(Schema.Number)),
  spendPerHour: Schema.optional(Schema.NullOr(Schema.Number)),
  runwayDays: Schema.optional(Schema.NullOr(Schema.Number)),
  lowWater: Schema.optional(Schema.Boolean),
  spike: Schema.optional(Schema.Boolean),
  topupWatchdog: Schema.optional(
    Schema.Struct({
      threshold: Schema.Number,
      observedCredits: Schema.Number,
      since: Schema.optional(Schema.Number),
      overdue: Schema.Boolean,
    }),
  ),
  // Which plans Vector can serve now, and why not (setting names only, no amounts). Lazy: this module and
  // codium-sales-readiness.ts sit on one import cycle, so the schema is read only when a record is decoded.
  readiness: Schema.optional(Schema.suspend(() => SalesReadiness)),
})
export type CodiumFunding = typeof Funding.Type

const HistoryPoint = Schema.Struct({
  checkedAt: Schema.Number,
  balance: Schema.Number,
  owed: Schema.Number,
  reserved: Schema.Number,
  required: Schema.Number,
  keys: Schema.Number,
  usage: Schema.Number,
  totalCredits: Schema.Number,
})
export type CodiumFundingPoint = typeof HistoryPoint.Type

// Read at each call: the mode namespace comes from the environment.
const FUNDING_KEY = () => codiumKey("funding")
const HISTORY_KEY = () => codiumKey("funding", "history")
const LOCK_KEY = () => codiumKey("funding", "lock")
// One reservation per checkout, "<checkout's idempotency key>" -> "<lapses at>:<cents>". A buyer's new checkout gives
// back their earlier checkout's reservation only when that one can no longer be paid (it closed it, or Stripe had), so
// a buyer holds one unpaid open checkout while every purchase they paid for keeps counting.
const RESERVED_KEY = () => codiumKey("funding", "reserved")
// Drops lapsed reservations and the one given back (ARGV[3]) and adds up the others, leaving out ARGV[2]'s own, which a
// retry of the same checkout is reserving again.
const RESERVATIONS =
  "local reserved = 0 local entries = redis.call('HGETALL', KEYS[1]) for i = 1, #entries, 2 do local lapses, cents = string.match(entries[i + 1], '^(%d+):(%d+)$') if not lapses or tonumber(lapses) <= tonumber(ARGV[1]) or entries[i] == ARGV[3] then redis.call('HDEL', KEYS[1], entries[i]) elseif entries[i] ~= ARGV[2] then reserved = reserved + tonumber(cents) end end "
// Reserves ARGV[4] cents until ARGV[5] only while the reading's balance (ARGV[6]) covers what is owed (ARGV[7]), every
// other reservation and this one, with the margin (ARGV[8] percent plus ARGV[9] cents), all in one step so purchases
// made at the same moment cannot each pass against the same balance.
const RESERVE = `${RESERVATIONS}if tonumber(ARGV[6]) < math.ceil((tonumber(ARGV[7]) + reserved + tonumber(ARGV[4])) * (100 + tonumber(ARGV[8])) / 100) + tonumber(ARGV[9]) then return 0 end redis.call('HSET', KEYS[1], ARGV[2], ARGV[5] .. ':' .. ARGV[4]) return 1`
/** Shared with the store-boundary fixtures; both scripts also run on real Valkey in CI. */
export const FUNDING_SCRIPTS = {
  RESERVE,
  RESERVED: `${RESERVATIONS}return reserved`,
  RELEASE: "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0",
} as const
// The cron checks every ten minutes. A sale needs a reading from about one interval ago; an older one is stale, so the
// sale runs a check of its own first.
export const CODIUM_FUNDING_MAX_AGE_MS = 15 * 60_000
const REMINDER_MS = 24 * 60 * 60_000
const HOUR_MS = 60 * 60_000
const HISTORY_MS = 7 * REMINDER_MS
const HISTORY_INTERVAL_MS = 5 * 60_000
const MAX_HISTORY_POINTS = HISTORY_MS / HISTORY_INTERVAL_MS + 1
const TOPUP_DEADLINE_MS = 20 * 60_000
// Bounds the key listing; an account this large needs a different store of what is owed.
const MAX_KEYS = 50_000

export async function readCodiumFunding(fetcher: typeof fetch = fetch) {
  const saved = await persistentStore(["GET", FUNDING_KEY()], fetcher)
  if (saved === null) return undefined
  return Option.getOrUndefined(Schema.decodeUnknownOption(Schema.fromJsonString(Funding))(saved))
}

/** Private owner telemetry, coalesced into five-minute buckets and retained for seven days. */
export async function readCodiumFundingHistory(fetcher: typeof fetch = fetch, now = Date.now()) {
  const saved = await persistentStore(["GET", HISTORY_KEY()], fetcher)
  if (saved === null) return []
  const points = Option.getOrUndefined(
    Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(HistoryPoint)))(saved),
  )
  if (
    !points ||
    points.length > MAX_HISTORY_POINTS ||
    points.some(
      (point) =>
        Object.values(point).some((value) => !Number.isSafeInteger(value)) ||
        point.usage < 0 ||
        point.totalCredits < 0 ||
        point.owed < 0 ||
        point.reserved < 0 ||
        point.required < 0 ||
        point.keys < 0,
    )
  )
    throw new ApiError(503, "CODIUM_FUNDING_HISTORY_UNAVAILABLE", "Codium funding history could not be verified.")
  return points
    .filter((point) => point.checkedAt >= now - HISTORY_MS && point.checkedAt <= now)
    .sort((first, second) => first.checkedAt - second.checkedAt)
}

/** Reads the balance and what is owed, opens or pauses sales, and emails the owner when that changes. */
export async function checkCodiumFunding(fetcher: typeof fetch = fetch, now = Date.now()) {
  const lease = randomUUID()
  // One check at a time, so a change of state sends one email.
  const lock = LOCK_KEY()
  if ((await persistentStore(["SET", lock, lease, "NX", "PX", 60_000], fetcher)) !== "OK")
    return { ...(await readCodiumFunding(fetcher)), notified: false, alerts: 0, ran: false }
  return measureFunding(fetcher, now).finally(() =>
    persistentStore(["EVAL", FUNDING_SCRIPTS.RELEASE, 1, lock, lease], fetcher).catch(() => undefined),
  )
}

async function measureFunding(fetcher: typeof fetch, now: number) {
  const previous = await readCodiumFunding(fetcher)
  // A check that cannot finish pauses sales at once: without a reading, selling could promise credits Vector cannot pay.
  // Which plans can be served is measured beside it and never holds up the balance figures (renewals read them).
  const [reading, measured] = await Promise.all([
    fundingReading(fetcher, now, previous).then(
      (value) => ({
        ...value,
        status: value.balance >= value.required ? ("open" as const) : ("paused" as const),
        reason: value.balance >= value.required ? undefined : ("short" as const),
        error: undefined,
        failure: undefined,
      }),
      (failure: unknown) => ({
        status: "paused" as const,
        reason: "unavailable" as const,
        error: failure instanceof ApiError ? failure.code : "CODIUM_FUNDING_FAILED",
        balance: null,
        owed: null,
        reserved: null,
        required: null,
        keys: null,
        usage: null,
        totalCredits: null,
        usageResetAt: previous?.usageResetAt,
        spendPerDay: null,
        spendPerHour: null,
        runwayDays: null,
        lowWater: false,
        spike: false,
        topupWatchdog: previous?.topupWatchdog,
        failure,
      }),
    ),
    boundedReadiness(fetcher, now),
  ])
  const readiness = keepClosedSinceReady(measured, previous?.readiness)
  const ready = readiness.plans.filter((plan) => plan.ready).length
  // One reason per reading (R3): unavailable > short > no-servable-plan > some-plans-closed. The figures stay as read.
  const { status, reason } =
    reading.reason !== undefined
      ? { status: reading.status, reason: reading.reason }
      : ready === 0
        ? { status: "paused" as const, reason: "no-servable-plan" as const }
        : ready < readiness.plans.length
          ? { status: "open" as const, reason: "some-plans-closed" as const }
          : { status: "open" as const, reason: undefined }
  const changed =
    previous?.status !== status ||
    previous?.reason !== reason ||
    (previous?.readiness?.signature ?? "") !== readiness.signature
  const funding: CodiumFunding = {
    status,
    reason,
    error: reading.error,
    checkedAt: now,
    since: previous?.status === status ? previous.since : now,
    changedAt: changed ? now : (previous?.changedAt ?? previous?.since ?? now),
    balance: reading.balance,
    owed: reading.owed,
    reserved: reading.reserved,
    required: reading.required,
    keys: reading.keys,
    notifiedAt: changed ? undefined : previous?.notifiedAt,
    // The very first reading tells the owner of a pause and of closed plans; a healthy first reading says nothing.
    notificationPending: changed
      ? previous !== undefined || status === "paused" || reason === "some-plans-closed"
      : previous?.notificationPending,
    usage: reading.usage,
    totalCredits: reading.totalCredits,
    usageResetAt: reading.usageResetAt,
    spendPerDay: reading.spendPerDay,
    spendPerHour: reading.spendPerHour,
    runwayDays: reading.runwayDays,
    lowWater: reading.lowWater,
    spike: reading.spike,
    topupWatchdog: reading.topupWatchdog,
    readiness,
  }
  await persistentStore(["SET", FUNDING_KEY(), JSON.stringify(funding)], fetcher)
  // A plan that closed after it was on sale has its open checkouts closed, so nobody pays for what cannot be served
  // (R9). A plan closed only because the check could not finish keeps them until a reading says why.
  const closing = (readiness.closedSinceReady ?? []).filter((plan) =>
    readiness.plans.some((entry) => entry.plan === plan && entry.problems.some((problem) => problem !== "check-failed")),
  )
  const checkouts = closing.length ? await expireClosedPlanCheckouts(closing, fetcher) : undefined
  // Tell the owner when sales pause or the reason changes, each day they stay paused, and when they reopen. Plans that
  // closed after they were on sale are a daily reminder too, since their subscribers keep renewing.
  const remind = funding.notifiedAt === undefined || now - funding.notifiedAt >= REMINDER_MS
  const notify =
    funding.status === "paused"
      ? remind
      : funding.notificationPending === true ||
        (funding.reason === "some-plans-closed" && (readiness.closedSinceReady?.length ?? 0) > 0 && remind)
  const alerts = await fundingAlerts(funding, fetcher)
  const notification = notify ? await emailOwner(funding, reading.failure, fetcher, now, checkouts) : undefined
  const delivered = notification === "sent" || notification === "duplicate"
  if (delivered)
    await persistentStore(
      ["SET", FUNDING_KEY(), JSON.stringify({ ...funding, notifiedAt: now, notificationPending: false })],
      fetcher,
    )
  // The scheduled job still reports the failure, so its log shows the check did not run.
  if (funding.reason === "unavailable") throw reading.failure
  return {
    ...funding,
    notifiedAt: delivered ? now : funding.notifiedAt,
    notificationPending: delivered ? false : funding.notificationPending,
    notified: notification === "sent" || alerts > 0,
    alerts: alerts + Number(notification === "sent"),
    ran: true,
  }
}

/**
 * The readiness check, bounded: past its time or on any throw every plan counts as not checked, so the balance figures
 * are always saved and nothing that waits on this check (sales, renewals' early charge) waits on readiness.
 */
async function boundedReadiness(fetcher: typeof fetch, now: number): Promise<SalesReadiness> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<SalesReadiness>((resolve) => {
    timer = setTimeout(() => resolve(everyPlanCheckFailed()), salesReadinessTimeoutMs())
  })
  try {
    return await Promise.race([measureSalesReadiness(fetcher, now).catch(() => everyPlanCheckFailed()), late])
  } finally {
    clearTimeout(timer)
  }
}

/** Remembers which closed plans were on sale at an earlier reading, until each is ready again. */
function keepClosedSinceReady(readiness: SalesReadiness, previous: SalesReadiness | undefined): SalesReadiness {
  const closedSinceReady = readiness.plans
    .filter(
      (entry) =>
        !entry.ready &&
        (previous?.plans.some((earlier) => earlier.plan === entry.plan && earlier.ready) ||
          previous?.closedSinceReady?.includes(entry.plan)),
    )
    .map((entry) => entry.plan)
  return closedSinceReady.length ? { ...readiness, closedSinceReady } : readiness
}

/**
 * Sales stay open only while the balance covers what customers hold, the credits in checkouts that may still be paid
 * for, and one more of the largest purchase, with the margin. The last term means that once reserveCodiumSale has had
 * to refuse a purchase, the next check pauses sales and tells the owner, unless the balance has grown since. Codium
 * sells monthly plans only, so the largest purchase is the largest plan's credits.
 */
async function fundingReading(fetcher: typeof fetch, now: number, previous: CodiumFunding | undefined) {
  const margin = fundingMargin()
  const thresholds = fundingThresholds()
  const largest = Math.max(0, ...modelPlans().map((plan) => Math.round(plan.credits * 100)))
  const account = await openRouterBalance(fetcher)
  const owed = await creditsOwed(fetcher, now)
  const reserved = Number(
    await persistentStore(["EVAL", `${RESERVATIONS}return reserved`, 1, RESERVED_KEY(), now, "", ""], fetcher),
  )
  if (!Number.isSafeInteger(reserved)) throw unavailable()
  const point = {
    checkedAt: now,
    ...account,
    owed: owed.cents,
    reserved,
    required: Math.ceil(((owed.cents + reserved + largest) * (100 + margin.percent)) / 100) + margin.cents,
    keys: owed.keys,
  }
  return { ...point, ...(await fundingObservations(point, thresholds, previous, fetcher)) }
}

async function fundingObservations(
  point: CodiumFundingPoint,
  thresholds: { topup: number | undefined; spike: number | undefined },
  previous: CodiumFunding | undefined,
  fetcher: typeof fetch,
) {
  if (Object.values(point).some((value) => !Number.isSafeInteger(value))) throw unavailable()
  const bucket = Math.floor(point.checkedAt / HISTORY_INTERVAL_MS)
  const recorded = await readCodiumFundingHistory(fetcher, point.checkedAt)
  // Detect before coalescing: the higher counter may be the reading this same bucket replaces.
  const lastUsage = previous?.usage ?? recorded.at(-1)?.usage
  const usageResetAt = lastUsage !== undefined && point.usage < lastUsage ? point.checkedAt : previous?.usageResetAt
  const history = [
    ...recorded.filter((item) => Math.floor(item.checkedAt / HISTORY_INTERVAL_MS) !== bucket),
    point,
  ].slice(-MAX_HISTORY_POINTS)
  await persistentStore(["SET", HISTORY_KEY(), JSON.stringify(history), "PX", HISTORY_MS], fetcher)
  // Provider usage is cumulative. Top-ups do not reduce measured spend; a usage adjustment starts a fresh baseline.
  const reset = history.findLastIndex((item, index) => index > 0 && item.usage < history[index - 1]!.usage)
  const observed = history
    .slice(Math.max(0, reset))
    .filter((item) => usageResetAt === undefined || item.checkedAt >= usageResetAt)
  const spendPerDay = spendingRate(observed, REMINDER_MS)
  const spendPerHour = spendingRate(
    observed.filter((item) => item.checkedAt >= point.checkedAt - HOUR_MS),
    HOUR_MS,
  )
  const earlier = previous?.topupWatchdog
  const since =
    thresholds.topup !== undefined && point.balance < thresholds.topup
      ? earlier?.threshold === thresholds.topup && earlier.observedCredits === point.totalCredits
        ? (earlier.since ?? point.checkedAt)
        : point.checkedAt
      : undefined
  return {
    usageResetAt,
    spendPerDay,
    spendPerHour,
    runwayDays:
      spendPerDay !== null && spendPerDay > 0
        ? Math.round((Math.max(0, point.balance) / spendPerDay) * 100) / 100
        : null,
    lowWater: point.balance >= point.required && point.balance <= point.required * 1.25,
    spike: thresholds.spike !== undefined && spendPerHour !== null && spendPerHour >= thresholds.spike,
    topupWatchdog:
      thresholds.topup === undefined
        ? undefined
        : {
            threshold: thresholds.topup,
            observedCredits: point.totalCredits,
            since,
            overdue: since !== undefined && point.checkedAt - since >= TOPUP_DEADLINE_MS,
          },
  }
}

function spendingRate(points: readonly CodiumFundingPoint[], period: number) {
  const first = points[0]
  const last = points.at(-1)
  if (!first || !last || last.checkedAt - first.checkedAt < HISTORY_INTERVAL_MS) return null
  const rate = Math.ceil(((last.usage - first.usage) * period) / (last.checkedAt - first.checkedAt))
  if (!Number.isSafeInteger(rate) || rate < 0) throw unavailable()
  return rate
}

function fundingThresholds() {
  const cents = (name: string) => {
    const raw = process.env[name]?.trim()
    if (!raw) return undefined
    const value = Number(raw)
    const amount = Math.round(value * 100)
    if (!Number.isFinite(value) || amount <= 0 || !Number.isSafeInteger(amount))
      throw new ApiError(503, "CODIUM_FUNDING_CONFIGURATION", "The Codium funding alerts are not configured correctly.")
    return amount
  }
  return {
    topup: cents("CODIUM_OPENROUTER_TOPUP_THRESHOLD_USD"),
    spike: cents("CODIUM_SPEND_SPIKE_USD_PER_HOUR"),
  }
}

async function fundingAlerts(funding: CodiumFunding, fetcher: typeof fetch) {
  if (funding.balance === null || funding.required === null) return 0
  const alerts = [
    ...(funding.lowWater
      ? [
          {
            kind: "funding-low-water",
            subject: "Vector Codium funding is low",
            lines: [
              "OpenRouter's balance is at or below 1.25 times the amount required to fund Codium sales.",
              "Check the dashboard's auto top-up settings before the funding guard has to pause new sales.",
            ],
          },
        ]
      : []),
    ...(funding.topupWatchdog?.overdue
      ? [
          {
            kind: `funding-topup:${funding.topupWatchdog.since}`,
            subject: "Vector Codium OpenRouter auto top-up has not arrived",
            lines: [
              "OpenRouter's balance has stayed below the configured auto top-up threshold for at least 20 minutes without a detected credit addition.",
              "Check https://openrouter.ai/settings/credits and the funding card. Vector cannot purchase credits by API.",
            ],
          },
        ]
      : []),
    ...(funding.spike
      ? [
          {
            kind: "funding-spend-spike",
            subject: "Vector Codium OpenRouter spend spike",
            lines: [
              "Observed OpenRouter usage has reached the configured hourly spend alert threshold.",
              "Review the provider dashboard and Codium activity. This warning does not change existing subscribers' access.",
            ],
          },
        ]
      : []),
  ]
  const sent = await Promise.all(alerts.map((alert) => notifyOwner(alert, fetcher)))
  return sent.filter((result) => result === "sent").length
}

/**
 * New subscriptions need a check from the last CODIUM_FUNDING_MAX_AGE_MS that found the balance covering
 * what is owed. A failed check is saved as a pause, and a sale that finds the reading stale runs a check first and
 * refuses unless it succeeds: selling credits Vector may not be able to pay for is the failure to avoid. Credits
 * already bought keep working either way. A reading from after `now` must be refreshed after a clock rollback.
 * New subscriptions and upgrades also need their plan servable (codium-sales-readiness.ts): the reading must say so,
 * and a live re-check at the sale must agree. Without a plan, every plan must be servable. A current pause refuses at
 * once; an open reading without readiness (an older record) is refreshed first. Returns the reading reserveCodiumSale
 * measures the purchase against.
 */
export async function requireCodiumSales(fetcher: typeof fetch = fetch, now = Date.now(), plan?: string) {
  const saved = await readCodiumFunding(fetcher)
  const fresh = saved !== undefined && saved.checkedAt <= now && now - saved.checkedAt < CODIUM_FUNDING_MAX_AGE_MS
  if (fresh && saved.status === "paused") throw salesPaused()
  const funding =
    fresh && savedPlanReadiness(saved.readiness, plan) !== "unknown"
      ? saved
      : await checkCodiumFunding(fetcher, now).catch(() => undefined)
  if (
    funding?.status !== "open" ||
    funding.checkedAt === undefined ||
    funding.checkedAt > now ||
    now - funding.checkedAt >= CODIUM_FUNDING_MAX_AGE_MS ||
    typeof funding.balance !== "number" ||
    typeof funding.owed !== "number"
  )
    throw salesPaused()
  if (savedPlanReadiness(funding.readiness, plan) !== "ready") throw salesPaused()
  if (plan !== undefined && !(isPlanId(plan) && (await planSellableNow(plan, fetcher, now).catch(() => false))))
    throw salesPaused()
  return { balance: funding.balance, owed: funding.owed }
}

/**
 * Holds a purchase's credits against the balance from when its checkout opens until it can no longer be paid, plus
 * long enough for a check to count a paid purchase among what is owed. Purchases since the last check would otherwise
 * each pass against the same reading and together sell more than the balance covers. `sale.id` is the checkout's own
 * idempotency key, and `sale.released` names the reservation of an earlier checkout this one closed: only a checkout
 * that can no longer be paid gives its reservation back. A paid purchase counts twice until its reservation lapses,
 * which errs towards pausing.
 */
export async function reserveCodiumSale(
  reading: { balance: number; owed: number },
  sale: { id: string; credits: number; closes: number; released?: string },
  fetcher: typeof fetch = fetch,
  now = Date.now(),
) {
  const margin = fundingMargin()
  const reserved = await persistentStore(
    [
      "EVAL",
      RESERVE,
      1,
      RESERVED_KEY(),
      now,
      sale.id,
      sale.released ?? "",
      Math.round(sale.credits * 100),
      sale.closes + 2 * CODIUM_FUNDING_MAX_AGE_MS,
      reading.balance,
      reading.owed,
      margin.percent,
      margin.cents,
    ],
    fetcher,
  )
  if (reserved !== 1) throw salesPaused()
}

function salesPaused() {
  return new ApiError(
    503,
    "CODIUM_SALES_PAUSED",
    "New Codium purchases are temporarily unavailable. Credits you already have keep working. Please try again later.",
  )
}

async function openRouterBalance(fetcher: typeof fetch) {
  const data = await openRouter("/credits", fetcher)
  if (
    !stripeRecord(data) ||
    typeof data.total_credits !== "number" ||
    typeof data.total_usage !== "number" ||
    !Number.isFinite(data.total_credits) ||
    !Number.isFinite(data.total_usage) ||
    data.total_credits < 0 ||
    data.total_usage < 0
  )
    throw unavailable()
  return {
    balance: Math.floor((data.total_credits - data.total_usage) * 100),
    usage: Math.ceil(data.total_usage * 100),
    totalCredits: Math.floor(data.total_credits * 100),
  }
}

/** What every enabled, unexpired Codium key could still spend: its credit limit less its usage. */
async function creditsOwed(fetcher: typeof fetch, now: number) {
  const version = await rampVersion(fetcher)
  const owed = (await codiumKeys(fetcher)).filter(
    (key) =>
      key.disabled !== true &&
      typeof key.name === "string" &&
      owedKeyName(key.name) &&
      typeof key.limit === "number" &&
      Number.isFinite(key.limit) &&
      (key.expires_at === null ||
        key.expires_at === undefined ||
        (typeof key.expires_at === "string" && Date.parse(key.expires_at) > now)),
  )
  return {
    keys: owed.length,
    cents:
      (await rampOwedCents(version, fetcher)) +
      owed.reduce(
        (sum, key) =>
          sum +
          Math.max(0, Math.ceil((Number(key.limit) - (typeof key.usage === "number" ? key.usage : 0)) * 100 - 1e-6)),
        0,
      ),
  }
}

async function codiumKeys(
  fetcher: typeof fetch,
  offset = 0,
  seen = new Set<unknown>(),
): Promise<Record<string, unknown>[]> {
  // Without every key, what is owed would read low and could keep sales open, so a listing cut short fails, as does
  // one that repeats a page instead of moving on.
  if (offset >= MAX_KEYS) throw unavailable()
  const data = await openRouter(`/keys?offset=${offset}`, fetcher)
  if (!Array.isArray(data)) throw unavailable()
  const keys = data.filter(stripeRecord)
  if (!keys.length) return []
  if (keys.some((key) => typeof key.hash !== "string" || seen.has(key.hash))) throw unavailable()
  keys.forEach((key) => seen.add(key.hash))
  return [...keys, ...(await codiumKeys(fetcher, offset + data.length, seen))]
}

/** The management key reads the account's balance and its keys. */
async function openRouter(path: string, fetcher: typeof fetch) {
  const response = await fetcher(`${MODEL_PLAN_ROOT}${path}`, {
    headers: { authorization: `Bearer ${process.env.OPENROUTER_MANAGEMENT_KEY ?? ""}` },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined)
  const body: unknown = response?.ok ? await response.json().catch(() => undefined) : undefined
  if (!stripeRecord(body)) throw unavailable()
  return body.data
}

function fundingMargin() {
  const percent = Number(process.env.CODIUM_FUNDING_MARGIN_PERCENT?.trim() || 10)
  const dollars = Number(process.env.CODIUM_FUNDING_MARGIN_USD?.trim() || 20)
  if (!Number.isFinite(percent) || percent < 0 || percent > 300 || !Number.isFinite(dollars) || dollars < 0)
    throw new ApiError(503, "CODIUM_FUNDING_CONFIGURATION", "The Codium funding margin is not configured correctly.")
  return { percent, cents: Math.round(dollars * 100) }
}

/** What closing the open checkouts of plans that closed after they were on sale did, for the owner's email. */
type CheckoutExpiry = { expired: number; left: boolean }

/** The fixed sentence the readiness pause carries, so the owner does not top up OpenRouter for it. */
const NOT_A_SHORTFALL = "This is not a funding shortfall; adding OpenRouter credits does not reopen sales."

async function emailOwner(
  funding: CodiumFunding,
  failure: unknown,
  fetcher: typeof fetch,
  now: number,
  checkouts?: CheckoutExpiry,
) {
  const money = (cents: number | null) => (cents === null ? "unknown" : `$${(cents / 100).toFixed(2)}`)
  const amounts = [
    `OpenRouter balance: ${money(funding.balance)}`,
    `Credits customers still hold: ${money(funding.owed)} across ${funding.keys} keys`,
    `Credits in checkouts that may still be paid: ${money(funding.reserved ?? null)}`,
    `Needed, with room for the largest purchase and the margin: ${money(funding.required)}`,
  ]
  const reopen =
    "Credits customers already bought keep working. Sales reopen by themselves at the first check that reads the balance and finds it covers what is needed; checks run every 10 minutes."
  // Which plans Vector cannot serve now and why, by setting name; never a value or an amount.
  const readiness = funding.readiness
  const closed = readiness?.plans.filter((entry) => !entry.ready) ?? []
  const open = readiness?.plans.filter((entry) => entry.ready) ?? []
  const detail = readiness && closed.length ? readinessLines(readiness) : []
  const names = (plans: readonly { plan: string }[]) => {
    const words = plans.map((entry) => CodiumPlan.name(entry.plan) ?? entry.plan)
    return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
  }
  const expiry = [
    ...(checkouts?.expired
      ? [
          `Closed ${checkouts.expired} open checkout${checkouts.expired === 1 ? "" : "s"} for plans that closed after they were on sale, so nobody can pay for them.`,
        ]
      : []),
    ...(checkouts?.left
      ? [
          "Some open checkouts for those plans may still be open (Stripe could not be read or written, or there were more than one check closes). The next check tries again; until then a checkout opened before its plan closed can still be paid, for up to an hour after it opened.",
        ]
      : []),
  ]
  const subscribers = [
    "Subscribers of a closed plan keep renewing. To stop charging only that plan's subscribers, pause payment collection on their subscriptions in Stripe (Pause payment collection, void), which Vector's renewals respect, or use Refund and end on the owner page (docs/vector/owner-actions/codium-payments.md).",
    ...(closed.some((entry) => entry.problems.some((problem) => problem.startsWith("computer-")))
      ? ["Subscribers of a plan closed for its cloud computer cannot start the computer either."]
      : []),
  ]
  const servable =
    "Each closed plan goes back on sale by itself at the first check that finds it servable; checks run every 10 minutes. Steps: docs/vector/owner-actions/codium-sales-readiness.md."
  const message =
    funding.status === "open" && funding.reason === "some-plans-closed"
      ? {
          subject: `Vector Codium: ${names(closed)} not on sale`,
          lines: [
            `On sale: ${names(open)}. Not on sale: ${names(closed)}. Vector refuses new subscriptions and upgrades to the closed plans, and the website shows them as not available.`,
            "",
            ...detail,
            ...(expiry.length ? ["", ...expiry] : []),
            "",
            ...subscribers,
            "",
            servable,
          ],
        }
      : funding.status === "open"
        ? {
            subject: "Vector Codium sales reopened",
            lines: [
              "Vector Codium is selling subscriptions again. Vector's OpenRouter balance covers the credits customers hold or are buying, room for the largest purchase, and the safety margin.",
              "",
              ...amounts,
            ],
          }
        : funding.reason === "unavailable"
          ? {
              subject: "Vector Codium sales paused: the funding check could not finish",
              lines: [
                `Vector Codium has paused new subscriptions because the funding check could not finish: ${failure instanceof ApiError ? failure.message : "it failed unexpectedly."}`,
                "",
                reopen,
                "If this lasts, check OpenRouter's status, OPENROUTER_MANAGEMENT_KEY and the CODIUM_FUNDING_* settings.",
                ...(detail.length ? ["", ...detail] : []),
              ],
            }
          : funding.reason === "no-servable-plan"
            ? {
                subject: "Vector Codium sales paused: no plan can be served",
                lines: [
                  "Vector Codium has paused new subscriptions and upgrades: no plan has a paid model Vector can serve now (and, for Max and Ultra, a cloud computer a new subscriber could start).",
                  NOT_A_SHORTFALL,
                  "",
                  ...detail,
                  "",
                  ...amounts,
                  ...(expiry.length ? ["", ...expiry] : []),
                  "",
                  ...subscribers,
                  "Switching codium off on the owner page stops service for every subscriber of every plan and pauses every renewal; use it only when nobody should be served at all.",
                  "",
                  servable,
                ],
              }
            : {
                subject: `Vector Codium sales paused: OpenRouter is short ${money((funding.required ?? 0) - (funding.balance ?? 0))}`,
                lines: [
                  "Vector Codium has paused new subscriptions. Vector's OpenRouter balance cannot cover the credits customers hold or are buying, room for the largest purchase, and the safety margin.",
                  "",
                  ...amounts,
                  `Short by: ${money((funding.required ?? 0) - (funding.balance ?? 0))}`,
                  "",
                  reopen,
                  "Add credits at https://openrouter.ai/settings/credits, or raise the auto top-up threshold above the amount needed.",
                  ...(detail.length ? ["", ...detail] : []),
                ],
              }
  // A pause is keyed to its status's start and the day (a daily reminder). An open notice is keyed to the change that
  // caused it, so a plan that closes, reopens and closes again in one day sends each notice. Which plans are closed is
  // part of both keys; with every plan servable a pause's key is what it was before the readiness guard.
  const day = Math.floor(now / REMINDER_MS)
  const closedKey = readiness?.signature
    ? `:${createHash("sha256").update(readiness.signature).digest("hex").slice(0, 12)}`
    : ""
  return notifyOwner(
    {
      kind:
        funding.status === "paused"
          ? `funding:paused:${funding.reason ?? "healthy"}:${funding.since}:${day}${closedKey}`
          : `funding:open:${funding.reason ?? "healthy"}:${funding.changedAt ?? funding.since}:${day}${closedKey}`,
      ...message,
    },
    fetcher,
  )
}

function unavailable() {
  return new ApiError(503, "CODIUM_FUNDING_UNAVAILABLE", "Vector's OpenRouter balance could not be read.")
}
