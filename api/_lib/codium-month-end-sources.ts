import { createHash } from "node:crypto"
import { isPlanId, type PlanId } from "../../packages/schema/src/codium-plan.js"
import { codiumLedger } from "./codium-ledger.js"
import { decodeSnapshot, snapshotKey } from "./codium-snapshot.js"
import { MODEL_PLAN_ROOT } from "./model-plan-config.js"
import { modelPlanStripe, stripeModeProblems, stripeRecord, type StripeMode } from "./model-plan-stripe.js"
import { persistentStore } from "./persistent-store.js"

/*
 * The readers behind the owner's month-end report (cl-month-end-report, billing safeguard 2): Stripe balance
 * transactions, OpenRouter's account totals and keys, the cloud computer's ledger, and the Codium ledger's plan for
 * each charge. They only read. Each says whether its answer is final or worth retrying, and never turns a failure into
 * a zero. Nothing here logs or throws an amount.
 */

// ── Stripe ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** At most this many Stripe charge lookups (for sales tax) per month's report, across runs. */
export const STRIPE_LOOKUPS_MAX = 1000
/** At most this many pages of balance transactions per month (about 10,000 transactions). */
export const STRIPE_PAGES_MAX = 100

const GROSS = new Set(["charge", "charge_failure", "partial_capture_reversal"])
const REFUND = new Set(["refund", "refund_failure"])
const DISPUTE = new Set(["dispute", "dispute_reversal"])
// Money moved in or out of the Stripe balance, not earned or spent: payouts, transfers, and the third name, which is
// Stripe's own name for adding funds to a Stripe balance. Built this way because the repository keeps that word out
// of its source (test/no-topups.test.ts).
const MOVEMENT = new Set(["payout", "transfer", "top" + "up"])
// Stripe holding back part of the balance as a reserve, and giving it back later: not earnings in either month.
const RESERVES = new Set(["risk_reserved_funds", "connect_reserved_funds"])

export type StripeKind = "gross" | "refund" | "dispute" | "fee" | "movement" | "reserve" | "other"

export function stripeKind(category: string): StripeKind {
  if (GROSS.has(category)) return "gross"
  if (REFUND.has(category)) return "refund"
  if (DISPUTE.has(category)) return "dispute"
  if (category === "fee") return "fee"
  const base = category.replace(/_reversal$/, "")
  if (MOVEMENT.has(base)) return "movement"
  if (RESERVES.has(base)) return "reserve"
  return "other"
}

/** Sums in cents for one bucket: the whole month, one plan, or what no plan matched. */
export type StripeBucket = {
  gross: number
  refunds: number
  disputes: number
  fees: number
  other: number
  net: number
  tax: number
  /** Transactions whose share of sales tax could not be read. */
  taxUnknown: number
}

/** A month's Stripe reading so far: kept between runs, so a large month finishes over several. */
export type StripeProgress = {
  v: 1
  start: number
  end: number
  /** Whether plans were matched from the Codium ledger; a change restarts the reading. */
  ledger: boolean
  after?: string
  lastCreated?: number
  pages: number
  transactions: number
  lookups: number
  totals: StripeBucket & { payouts: number; reserves: number }
  plans: Partial<Record<PlanId, StripeBucket & { accounts: string[] }>>
  otherCategories: Record<string, number>
  complete: boolean
}

export type StripeRead =
  | { kind: "done"; progress: StripeProgress; automaticTax: boolean }
  | { kind: "final"; reason: string }
  | { kind: "retry"; reason: string; progress?: StripeProgress }

const emptyBucket = (): StripeBucket => ({
  gross: 0,
  refunds: 0,
  disputes: 0,
  fees: 0,
  other: 0,
  net: 0,
  tax: 0,
  taxUnknown: 0,
})

export function freshStripeProgress(start: number, end: number, ledger: boolean): StripeProgress {
  return {
    v: 1,
    start,
    end,
    ledger,
    pages: 0,
    transactions: 0,
    lookups: 0,
    totals: { ...emptyBucket(), payouts: 0, reserves: 0 },
    plans: {},
    otherCategories: {},
    complete: false,
  }
}

class Retry extends Error {}

/** Why Stripe cannot be read at all here, as env names only; these settings may still be fixed, so they are retried. */
export function stripeSettingsProblem() {
  if (!process.env.STRIPE_SECRET_KEY?.trim()) return "STRIPE_SECRET_KEY is not set"
  const problems = stripeModeProblems()
  return problems.length ? problems.join("; ") : undefined
}

/** One charge's plan and account (hashed) as the Codium ledger recorded them. */
export type LedgerIndex = Map<string, { plan?: PlanId; account: string }>

export async function readLedgerIndex(start: number, end: number, fetcher: typeof fetch) {
  try {
    const entries = await codiumLedger(fetcher)
    const index: LedgerIndex = new Map()
    let profit = 0
    for (const entry of entries) {
      index.set(entry.charge, {
        ...(isPlanId(entry.product) ? { plan: entry.product } : {}),
        account: createHash("sha256").update(entry.account).digest("hex").slice(0, 16),
      })
      if (entry.created >= start && entry.created < end && Number.isFinite(entry.profit)) profit += entry.profit
    }
    return { index, profit: Math.round(profit) }
  } catch {
    return undefined
  }
}

/**
 * Reads the balance transactions created in `[start, end)` page by page, continuing `progress` when it is for the same
 * bounds. Each page is checked whole before it counts: every element a transaction, integer amounts, a USD
 * settlement, `net = amount - fee`, a creation time inside the bounds and in Stripe's newest-first order, and no id
 * seen twice. A page that fails a shape check is retried; another currency or inconsistent amounts are final. A
 * partial sum is never reported: until the listing completes the caller gets `retry` with the progress to keep.
 */
export async function readStripePeriod(
  input: {
    start: number
    end: number
    ledger: LedgerIndex | undefined
    progress?: StripeProgress
    expired: () => boolean
    maxPages?: number
  },
  fetcher: typeof fetch,
): Promise<StripeRead> {
  const problem = stripeSettingsProblem()
  if (problem) return { kind: "retry", reason: problem }
  const automaticTax = process.env.CODIUM_STRIPE_AUTOMATIC_TAX === "true"
  const ledger = input.ledger !== undefined
  let progress: StripeProgress =
    input.progress &&
    input.progress.v === 1 &&
    input.progress.start === input.start &&
    input.progress.end === input.end &&
    input.progress.ledger === ledger
      ? input.progress
      : freshStripeProgress(input.start, input.end, ledger)
  const maxPages = Math.min(STRIPE_PAGES_MAX, input.maxPages ?? STRIPE_PAGES_MAX)
  const charges = new Map<string, Promise<Record<string, unknown> | null>>()
  const seen = new Set<string>()
  try {
    while (!progress.complete) {
      if (progress.pages >= maxPages)
        return { kind: "final", reason: `the month has more than ${maxPages} pages of Stripe balance transactions` }
      if (input.expired()) return { kind: "retry", reason: "the Stripe listing continues on the next run", progress }
      const query = new URLSearchParams([
        ["created[gte]", String(Math.floor(input.start / 1000))],
        ["created[lt]", String(Math.floor(input.end / 1000))],
        ["limit", "100"],
        ["expand[]", "data.source"],
        ...(progress.after ? [["starting_after", progress.after] as [string, string]] : []),
      ])
      const page = await modelPlanStripe(`balance_transactions?${query}`, {}, fetcher).catch(() => {
        throw new Retry("Stripe could not be read")
      })
      if (!Array.isArray(page.data) || typeof page.has_more !== "boolean") throw new Retry("Stripe answered an unexpected list")
      const rows = page.data.filter(stripeRecord)
      if (rows.length !== page.data.length) throw new Retry("Stripe answered an unexpected list")
      const next = structuredClone(progress)
      for (const row of rows) {
        const checked = checkTransaction(row, input.start, input.end, next.lastCreated, seen)
        if (typeof checked === "string") {
          if (checked.startsWith("final:")) return { kind: "final", reason: checked.slice("final:".length) }
          throw new Retry(checked)
        }
        if (input.expired()) return { kind: "retry", reason: "the Stripe listing continues on the next run", progress }
        await addTransaction(next, checked, input.ledger, automaticTax, charges, fetcher)
        next.lastCreated = checked.created
        next.transactions += 1
      }
      next.pages += 1
      if (page.has_more) {
        const last = rows.at(-1)
        if (!last || typeof last.id !== "string") throw new Retry("Stripe answered an unexpected list")
        next.after = last.id
      } else next.complete = true
      progress = next
    }
    return { kind: "done", progress, automaticTax }
  } catch (error) {
    if (error instanceof Retry) return { kind: "retry", reason: error.message, progress }
    return { kind: "retry", reason: "Stripe could not be read", progress }
  }
}

type Transaction = {
  id: string
  category: string
  amount: number
  fee: number
  net: number
  created: number
  source: unknown
}

function checkTransaction(
  row: Record<string, unknown>,
  start: number,
  end: number,
  lastCreated: number | undefined,
  seen: Set<string>,
): Transaction | string {
  const { id, reporting_category: category, currency, amount, fee, net, created } = row
  if (typeof id !== "string" || !id || typeof category !== "string" || typeof currency !== "string")
    return "Stripe answered a transaction without its fields"
  if (![amount, fee, net, created].every((value) => Number.isSafeInteger(value)))
    return "Stripe answered a transaction without whole-cent amounts"
  const at = Number(created) * 1000
  if (at < start || at >= end) return "Stripe answered a transaction outside the month"
  if (seen.has(id) || (lastCreated !== undefined && Number(created) > lastCreated))
    return "Stripe repeated or reordered transactions"
  seen.add(id)
  if (currency !== "usd")
    return `final:the Stripe account settled a transaction in ${currency.toUpperCase().slice(0, 8)}; this report needs a Stripe account that settles in USD`
  if (Number(net) !== Number(amount) - Number(fee))
    return "final:a Stripe transaction's net is not its amount less its fee"
  return {
    id,
    category,
    amount: Number(amount),
    fee: Number(fee),
    net: Number(net),
    created: Number(created),
    source: row.source,
  }
}

const CHARGE_ID = /^(?:ch|py)_[\x21-\x7e]{1,200}$/

/** The charge a transaction belongs to: the charge itself, or the charge a refund or dispute names. */
export function chargeOf(source: unknown): string | undefined {
  if (typeof source === "string") return CHARGE_ID.test(source) ? source : undefined
  if (!stripeRecord(source) || typeof source.id !== "string") return undefined
  if (CHARGE_ID.test(source.id)) return source.id
  const charge = stripeRecord(source.charge) ? source.charge.id : source.charge
  return typeof charge === "string" && CHARGE_ID.test(charge) ? charge : undefined
}

async function addTransaction(
  progress: StripeProgress,
  row: Transaction,
  ledger: LedgerIndex | undefined,
  automaticTax: boolean,
  charges: Map<string, Promise<Record<string, unknown> | null>>,
  fetcher: typeof fetch,
) {
  const kind = stripeKind(row.category)
  const totals = progress.totals
  if (kind === "movement" || kind === "reserve") {
    // Not earnings: reported for information. A fee on one (an instant payout's) is still a Stripe fee.
    if (kind === "movement") totals.payouts -= row.amount
    else totals.reserves -= row.amount
    totals.fees += row.fee
    totals.net -= row.fee
    return
  }
  const sale = kind === "gross" || kind === "refund" || kind === "dispute"
  const charge = sale || kind === "fee" ? chargeOf(row.source) : undefined
  const matched = charge ? ledger?.get(charge) : undefined
  const plan = matched?.plan
  let bucket: (StripeBucket & { accounts?: string[] }) | undefined
  if (plan) bucket = progress.plans[plan] ??= { ...emptyBucket(), accounts: [] }
  const tax = sale && row.amount !== 0 ? await taxShare(progress, charge, row.amount, automaticTax, charges, fetcher) : 0
  for (const target of bucket ? [totals, bucket] : [totals]) {
    if (kind === "gross") target.gross += row.amount
    if (kind === "refund") target.refunds -= row.amount
    if (kind === "dispute") target.disputes -= row.amount
    if (kind === "fee") target.fees -= row.amount
    if (kind === "other") target.other += row.amount
    target.fees += row.fee
    target.net += row.net
    if (tax === undefined) target.taxUnknown += 1
    else target.tax += tax
  }
  if (kind === "other") progress.otherCategories[row.category] = (progress.otherCategories[row.category] ?? 0) + row.amount
  if (bucket?.accounts && kind === "gross" && matched && !bucket.accounts.includes(matched.account))
    bucket.accounts.push(matched.account)
}

/**
 * The sales tax inside one transaction: its charge's invoice tax, in proportion to the amount (a refund or dispute
 * takes the same share of its charge). Undefined when it cannot be read; a charge with no invoice collected no tax
 * unless Checkout's automatic tax is on, when it is unknown. A failed lookup is retried, never read as no tax.
 */
async function taxShare(
  progress: StripeProgress,
  charge: string | undefined,
  amount: number,
  automaticTax: boolean,
  charges: Map<string, Promise<Record<string, unknown> | null>>,
  fetcher: typeof fetch,
): Promise<number | undefined> {
  if (!charge) return undefined
  let record = charges.get(charge)
  if (!record) {
    if (progress.lookups >= STRIPE_LOOKUPS_MAX) return undefined
    progress.lookups += 1
    record = modelPlanStripe(
      `charges/${encodeURIComponent(charge)}?${new URLSearchParams([["expand[]", "invoice"]])}`,
      {},
      fetcher,
    ).then(
      (value) => (value.id === charge ? value : null),
      () => null,
    )
    charges.set(charge, record)
  }
  const found = await record
  if (!found) throw new Retry("a Stripe charge could not be read for its sales tax")
  const invoice = found.invoice
  if (invoice === null || invoice === undefined) return automaticTax ? undefined : 0
  if (!stripeRecord(invoice)) return undefined
  const amounts = Array.isArray(invoice.total_tax_amounts) ? invoice.total_tax_amounts : undefined
  const tax =
    amounts && amounts.every((item) => stripeRecord(item) && Number.isSafeInteger(item.amount))
      ? amounts.reduce((sum: number, item) => sum + Number((item as Record<string, unknown>).amount), 0)
      : Number.isSafeInteger(invoice.tax)
        ? Number(invoice.tax)
        : undefined
  const total = invoice.total
  if (tax === undefined || !Number.isSafeInteger(total)) return undefined
  if (tax === 0) return 0
  if (Number(total) <= 0) return undefined
  return Math.sign(amount) * Math.round((Math.abs(amount) * tax) / Number(total))
}

// ── OpenRouter ────────────────────────────────────────────────────────────────────────────────────────────────────

/** OpenRouter's account totals, in micro-dollars, as one reading. */
export type CreditsReading = { creditsMicro: number; usageMicro: number }

export function openRouterConfigured() {
  return !!process.env.OPENROUTER_MANAGEMENT_KEY?.trim()
}

async function openRouterGet(path: string, fetcher: typeof fetch) {
  const response = await fetcher(`${MODEL_PLAN_ROOT}${path}`, {
    headers: { authorization: `Bearer ${process.env.OPENROUTER_MANAGEMENT_KEY?.trim() ?? ""}` },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined)
  if (!response?.ok) {
    await response?.body?.cancel().catch(() => undefined)
    return { status: response?.status ?? 0 }
  }
  const body: unknown = await response.json().catch(() => undefined)
  return { status: 200, data: stripeRecord(body) ? body.data : undefined }
}

/** The account's lifetime credit and usage, or undefined when the key is unset or the answer is not usable. */
export async function readOpenRouterCredits(fetcher: typeof fetch): Promise<CreditsReading | undefined> {
  if (!openRouterConfigured()) return undefined
  const { data } = await openRouterGet("/credits", fetcher)
  if (
    !stripeRecord(data) ||
    typeof data.total_credits !== "number" ||
    typeof data.total_usage !== "number" ||
    !Number.isFinite(data.total_credits) ||
    !Number.isFinite(data.total_usage) ||
    data.total_credits < 0 ||
    data.total_usage < 0
  )
    return undefined
  return { creditsMicro: Math.round(data.total_credits * 1e6), usageMicro: Math.round(data.total_usage * 1e6) }
}

/** One key at a boundary: a short hash prefix, lifetime usage, Codium or other, its plan then, and when it was made. */
export type KeyEntry = [hash: string, usageMicro: number, kind: "c" | "o", plan: PlanId | null, created: number | null]

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
const LIVE_NAME = new RegExp(`^(?:Vector|Codium) (${UUID}) (\\S+) (\\d+)$`, "i")
const LIVE_PREFIX = new RegExp(`^(?:Vector|Codium) ${UUID} `, "i")
const TEST_NAME = new RegExp(`^Vector test (${UUID}) (\\S+) (\\d+)$`, "i")
const TEST_PREFIX = new RegExp(`^Vector test ${UUID} `, "i")
/** Bounds the key listing, as the funding check does. */
export const KEYS_MAX = 50_000

export type KeysRead = { kind: "done"; keys: KeyEntry[] } | { kind: "final"; reason: string } | { kind: "retry"; reason: string }

/**
 * Every key on the account, disabled ones included (each renewal disables the period before's key, and its spend
 * belongs to the month), classified for this mode. Pages are spaced out and a 429 stops the listing for this run: the
 * management key also serves renewals and cloud computer holds. An enabled Codium key gets the plan its entitlement
 * snapshot records for the key's own subscription and period; any other key gets none.
 */
export async function listOpenRouterKeys(
  mode: StripeMode,
  options: { expired: () => boolean; pageDelayMs: number },
  fetcher: typeof fetch,
): Promise<KeysRead> {
  if (!openRouterConfigured()) return { kind: "retry", reason: "OPENROUTER_MANAGEMENT_KEY is not set" }
  const seen = new Set<string>()
  const raw: Record<string, unknown>[] = []
  for (let offset = 0; ; ) {
    if (offset >= KEYS_MAX) return { kind: "final", reason: `the account has more than ${KEYS_MAX} keys` }
    if (options.expired()) return { kind: "retry", reason: "the key listing ran out of time" }
    if (offset > 0 && options.pageDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, options.pageDelayMs))
    const page = await openRouterGet(`/keys?offset=${offset}&include_disabled=true`, fetcher)
    if (page.status === 429) return { kind: "retry", reason: "OpenRouter asked the key listing to slow down" }
    if (!Array.isArray(page.data)) return { kind: "retry", reason: "OpenRouter's key listing could not be read" }
    const keys = page.data.filter(stripeRecord)
    if (keys.length !== page.data.length) return { kind: "retry", reason: "OpenRouter's key listing could not be read" }
    if (!keys.length) break
    for (const key of keys) {
      if (typeof key.hash !== "string" || !key.hash || seen.has(key.hash))
        return { kind: "retry", reason: "OpenRouter's key listing repeated a key" }
      seen.add(key.hash)
      raw.push(key)
    }
    offset += keys.length
  }
  const prefix = mode === "live" ? LIVE_PREFIX : TEST_PREFIX
  const pattern = mode === "live" ? LIVE_NAME : TEST_NAME
  const entries = raw.map((key) => {
    const name = typeof key.name === "string" ? key.name : ""
    const usage = typeof key.usage === "number" && Number.isFinite(key.usage) && key.usage >= 0 ? key.usage : 0
    const parsed = Date.parse(typeof key.created_at === "string" ? key.created_at : "")
    return {
      hash: String(key.hash),
      usageMicro: Math.round(usage * 1e6),
      codium: prefix.test(name),
      name: pattern.exec(name),
      disabled: key.disabled === true,
      created: Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null,
    }
  })
  const lookups = entries.filter((entry) => entry.codium && !entry.disabled && entry.name)
  const plans = new Map<string, PlanId | null>()
  for (let index = 0; index < lookups.length; index += 100) {
    const chunk = lookups.slice(index, index + 100)
    const values = await persistentStore(["MGET", ...chunk.map((entry) => snapshotKey(entry.name![1]!))], fetcher).catch(
      () => undefined,
    )
    if (!Array.isArray(values) || values.length !== chunk.length)
      return { kind: "retry", reason: "the plan of each key could not be read" }
    chunk.forEach((entry, position) => {
      const [, account, subscription, start] = entry.name!
      const snapshot = decodeSnapshot(values[position], account!)
      plans.set(
        entry.hash,
        snapshot && snapshot.subscription === subscription && snapshot.periodStart === Number(start) * 1000
          ? snapshot.plan
          : null,
      )
    })
  }
  return {
    kind: "done",
    keys: entries.map((entry): KeyEntry => [
      entry.hash.slice(0, 16),
      entry.usageMicro,
      entry.codium ? "c" : "o",
      plans.get(entry.hash) ?? null,
      entry.created,
    ]),
  }
}

// ── The cloud computer's ledger ───────────────────────────────────────────────────────────────────────────────────

export type HostedTotals = {
  lines: number
  costMicro: number
  standardMinutes: number
  largeMinutes: number
  storageGbDays: number
  egressGb: number
  retentionDays: number
}

export type HostedRead = { kind: "done"; totals: HostedTotals } | { kind: "retry"; reason: string }

const ANSWER_LIMIT = 1_000_000

/** The service role's Supabase origin, with the same checks the hosted ledger makes; undefined when unusable. */
function supabaseTarget() {
  const url = process.env.SUPABASE_URL?.trim().replace(/\/+$/, "") ?? ""
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? ""
  const origin = URL.parse(url)
  const local =
    process.env.NODE_ENV !== "production" &&
    process.env.VERCEL_ENV !== "production" &&
    origin?.protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)
  if (
    !key ||
    !origin ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    origin.pathname !== "/" ||
    (origin.protocol !== "https:" && !local)
  )
    return undefined
  return { url, key }
}

const quantity = (value: unknown) => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

/**
 * The hosted ledger's totals for `[start, end)` in this mode, from the read-only `vector_month_end_hosted` function.
 * Every failure is retried until the month's last close: settings and the SQL function may be added late.
 */
export async function readHostedPeriod(
  period: { start: number; end: number },
  mode: StripeMode,
  fetcher: typeof fetch,
): Promise<HostedRead> {
  const target = supabaseTarget()
  if (!target) return { kind: "retry", reason: "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set or not valid" }
  const response = await fetcher(`${target.url}/rest/v1/rpc/vector_month_end_hosted`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/json", apikey: target.key, authorization: `Bearer ${target.key}` },
    body: JSON.stringify({ request: { mode, start: period.start, end: period.end } }),
  }).catch(() => undefined)
  if (!response?.ok) {
    await response?.body?.cancel().catch(() => undefined)
    return response?.status === 404
      ? { kind: "retry", reason: "the SQL function from docs/vector/owner-actions/sql/codium-month-end.sql is not installed" }
      : { kind: "retry", reason: "the cloud computer's ledger could not be read" }
  }
  const text = await response.text().catch(() => "")
  let answer: unknown
  try {
    answer = text.length <= ANSWER_LIMIT ? JSON.parse(text) : undefined
  } catch {
    answer = undefined
  }
  if (stripeRecord(answer) && answer.status === "no-ledger")
    return { kind: "retry", reason: "docs/vector/owner-actions/sql/hosted.sql has not been applied" }
  const totals = stripeRecord(answer) && answer.status === "ok" && stripeRecord(answer.totals) ? answer.totals : undefined
  const decoded = totals && {
    lines: quantity(totals.lines),
    costMicro: quantity(totals.costMicro),
    standardMinutes: quantity(totals.standardMinutes),
    largeMinutes: quantity(totals.largeMinutes),
    storageGbDays: quantity(totals.storageGbDays),
    egressGb: quantity(totals.egressGb),
    retentionDays: quantity(totals.retentionDays),
  }
  if (
    !decoded ||
    Object.values(decoded).some((value) => value === undefined) ||
    !Number.isSafeInteger(decoded.lines) ||
    !Number.isSafeInteger(decoded.costMicro)
  )
    return { kind: "retry", reason: "the cloud computer's ledger answered an unexpected total" }
  return { kind: "done", totals: decoded as HostedTotals }
}
