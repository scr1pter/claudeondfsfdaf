// The Codium usage ring and meter (FRAME 3.9 account dialog, 8.2 composer ring, BLEND 4.4 item 7): the share of this
// month's Codium usage left, in whole percent only (never tokens or money), its colour band and the renewal date.
// Pure: the composer chip, the account dialog and the rail read the same figures from here.
import type { ModelPlanStatus } from "@vectordevai/core/model-plan-status"

export type CodiumTone = "normal" | "needs" | "failed"

export type CodiumRing = {
  /** Whole percent left, 0 to 100. */
  percent: number
  /** Below 20% the ring takes the needs colour, below 5% the failed colour. */
  tone: CodiumTone
  /** "Dec 1", or undefined when the plan has no date. */
  renews?: string
  /** True when the plan ends on that date instead of renewing. */
  ends: boolean
}

export const CODIUM_NEEDS_BELOW = 20
export const CODIUM_FAILED_BELOW = 5

export function codiumTone(percent: number): CodiumTone {
  if (percent < CODIUM_FAILED_BELOW) return "failed"
  if (percent < CODIUM_NEEDS_BELOW) return "needs"
  return "normal"
}

/** "Dec 1" in the given locale (month and day only). */
export function shortDate(time: number, locale = "en-US") {
  return new Date(time).toLocaleDateString(locale, { month: "short", day: "numeric" })
}

/** The ring for a plan share (0 to 1), clamped and rounded to a whole percent. */
export function ringFromShare(left: number, renewsAt?: number, ends = false, locale?: string): CodiumRing {
  const percent = Math.round(Math.min(1, Math.max(0, Number.isFinite(left) ? left : 0)) * 100)
  return { percent, tone: codiumTone(percent), renews: renewsAt ? shortDate(renewsAt, locale) : undefined, ends }
}

/** The ring for a Codium status, or undefined while signed out, on an error, or when the share is not known. */
export function codiumRing(status: ModelPlanStatus.Status | undefined, locale?: string): CodiumRing | undefined {
  const plan = status?.signedIn && !status.error ? status.plan : undefined
  if (plan?.left === undefined) return
  return ringFromShare(plan.left, plan.renewsAt, plan.cancelAtPeriodEnd, locale)
}

/** stroke-dasharray for an arc of circumference `2πr` filled to `percent` (the Getting started ring uses r 5.5). */
export function ringDash(percent: number, radius: number) {
  const circumference = 2 * Math.PI * radius
  const filled = (Math.min(100, Math.max(0, percent)) / 100) * circumference
  return `${+filled.toFixed(1)} ${+circumference.toFixed(1)}`
}
