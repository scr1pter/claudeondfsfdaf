export * as CodiumMonthEnd from "./codium-month-end.js"

import { Schema } from "effect"
import { optional } from "./schema.js"

/*
 * Private owner wire contract for the Codium month-end report (cl-month-end-report, billing safeguard 2). Amounts are
 * integer US cents. A null amount means the line is unavailable, never zero, and the reason says why. No account id,
 * key hash, charge id, customer id or email is ever part of a report: it holds totals only. Quantities that the cloud
 * computer's ledger keeps as numerics (minutes, GB-days, GB) are finite, not integers, so a stored report always decodes.
 */
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Time = Count
const Cents = Schema.NullOr(Schema.Int)
const Quantity = Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)))
const Reason = optional(Schema.String)
const PlanId = Schema.Literals(["vector-10", "vector-50", "vector-100", "vector-200"])

export const Month = Schema.String.check(Schema.isPattern(/^\d{4}-(0[1-9]|1[0-2])$/)).annotate({
  identifier: "CodiumMonthEnd.Month",
})
export type Month = typeof Month.Type

/** Stripe balance transactions created in the month, cash basis. `netExTax` is what the margins start from. */
export const Stripe = Schema.Struct({
  status: Schema.Literals(["actual", "unavailable"]),
  reason: Reason,
  gross: Cents,
  refunds: Cents,
  disputes: Cents,
  fees: Cents,
  other: Cents,
  net: Cents,
  taxCollected: Cents,
  taxReason: Reason,
  netExTax: Cents,
  payouts: Cents,
  reserves: Cents,
  transactions: Schema.NullOr(Count),
  otherCategories: Schema.Array(Schema.Struct({ category: Schema.String, cents: Schema.Int })),
}).annotate({ identifier: "CodiumMonthEnd.Stripe" })
export interface Stripe extends Schema.Schema.Type<typeof Stripe> {}

/** OpenRouter between two boundary readings; the interval is always stated. */
export const OpenRouter = Schema.Struct({
  status: Schema.Literals(["actual", "unavailable"]),
  reason: Reason,
  measuredFrom: Schema.NullOr(Time),
  measuredTo: Schema.NullOr(Time),
  offset: Schema.Boolean,
  creditsAdded: Cents,
  spend: Cents,
  balanceChange: Cents,
  codiumKeys: Cents,
  otherKeys: Cents,
  unattributed: Cents,
  keysReason: Reason,
}).annotate({ identifier: "CodiumMonthEnd.OpenRouter" })
export interface OpenRouter extends Schema.Schema.Type<typeof OpenRouter> {}

/** Metered cloud computer use at list price from the hosted ledger: always an estimate. */
export const Cloud = Schema.Struct({
  status: Schema.Literals(["estimate", "unavailable"]),
  reason: Reason,
  cents: Cents,
  standardMinutes: Quantity,
  largeMinutes: Quantity,
  storageGbDays: Quantity,
  egressGb: Quantity,
  retentionDays: Quantity,
  lines: Schema.NullOr(Count),
}).annotate({ identifier: "CodiumMonthEnd.Cloud" })
export interface Cloud extends Schema.Schema.Type<typeof Cloud> {}

/** OpenRouter's purchase fee, estimated on the credit added (cash) and on the spend (usage). */
export const Fee = Schema.Struct({
  status: Schema.Literals(["estimate", "unavailable"]),
  reason: Reason,
  percent: Quantity,
  onCreditAdded: Cents,
  onSpend: Cents,
}).annotate({ identifier: "CodiumMonthEnd.Fee" })
export interface Fee extends Schema.Schema.Type<typeof Fee> {}

export const Margin = Schema.Struct({
  status: Schema.Literals(["estimate", "unavailable"]),
  cents: Cents,
  missing: Schema.Array(Schema.String),
}).annotate({ identifier: "CodiumMonthEnd.Margin" })
export interface Margin extends Schema.Schema.Type<typeof Margin> {}

export const PlanRow = Schema.Struct({
  plan: PlanId,
  accounts: Count,
  gross: Cents,
  refunds: Cents,
  disputes: Cents,
  fees: Cents,
  net: Cents,
  tax: Cents,
  modelSpend: Cents,
}).annotate({ identifier: "CodiumMonthEnd.PlanRow" })
export interface PlanRow extends Schema.Schema.Type<typeof PlanRow> {}

export const Unattributed = Schema.Struct({
  gross: Cents,
  refunds: Cents,
  disputes: Cents,
  fees: Cents,
  other: Cents,
  net: Cents,
  tax: Cents,
  modelSpend: Cents,
}).annotate({ identifier: "CodiumMonthEnd.Unattributed" })
export interface Unattributed extends Schema.Schema.Type<typeof Unattributed> {}

export const Report = Schema.Struct({
  v: Schema.Literal(1),
  mode: Schema.Literals(["live", "test"]),
  month: Month,
  start: Time,
  end: Time,
  state: Schema.Literals(["open", "closed"]),
  asOf: Time,
  closedAt: optional(Time),
  stripe: Stripe,
  openRouter: OpenRouter,
  cloud: Cloud,
  openRouterFee: Fee,
  usageMargin: Margin,
  cashMargin: Margin,
  plans: Schema.Array(PlanRow),
  plansReason: Reason,
  unattributed: Unattributed,
  ledgerEstimate: Schema.Struct({ profit: Cents }),
  notes: Schema.Array(Schema.String),
}).annotate({ identifier: "CodiumMonthEnd.Report" })
export interface Report extends Schema.Schema.Type<typeof Report> {}

export const Response = Schema.Struct({
  generatedAt: Time,
  mode: Schema.Literals(["live", "test"]),
  reports: Schema.Array(Report),
  draft: Schema.NullOr(Report),
  unreadable: Schema.Array(Month),
}).annotate({ identifier: "CodiumMonthEnd.Response" })
export interface Response extends Schema.Schema.Type<typeof Response> {}
