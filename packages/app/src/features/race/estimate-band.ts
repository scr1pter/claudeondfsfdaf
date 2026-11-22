// The Race dialog's Codium estimate (B06, web-api-polish): whether a race asks vectordev.ai for its band of the month,
// and the line the dialog shows for the answer. A race asks only when every lane and the judge are Codium models
// (`vector-plan/<id>` refs); a race on the person's own keys keeps the plan view's own figures. Bands only: never an
// amount, a price or a token count (P1). Pure TypeScript: no DOM, Node or Solid import.

import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { decodeEstimate } from "@/features/cloud/hosted/hosted-model"
import type { VectorEstimateRequest, VectorEstimateResult } from "@/vector-account"

export type RaceTask = VectorEstimateRequest["task"]

/** The task sizes the dialog offers, larger first: an estimate of a large task never reads lower than a small one. */
export const RACE_TASKS: readonly { value: RaceTask; label: string }[] = [
  { value: "large", label: "Large task" },
  { value: "small", label: "Small task" },
]

const PREFIX = `${ModelPlanStatus.PROVIDER_ID}/`

/**
 * The estimate to ask for a race, or undefined when the race should not ask: a lane or the judge is not a Codium model
 * ref, or is Codium Auto (a listing entry that picks a model per request, so it has no task range of its own).
 */
export function raceEstimateRequest(race: {
  lanes: readonly string[]
  judge: string
  task: RaceTask
}): VectorEstimateRequest | undefined {
  const refs = [...race.lanes, race.judge].map((ref) => ref.trim())
  if (refs.some((ref) => !ref.startsWith(PREFIX) || ref.length === PREFIX.length)) return undefined
  const ids = refs.map((ref) => ref.slice(PREFIX.length))
  if (ids.includes(ModelPlanStatus.AUTO_ID)) return undefined
  return { kind: "race", lanes: ids.slice(0, -1), judge: ids.at(-1)!, task: race.task }
}

/**
 * The line under the race plan: "About 2–5% of your Codium month, and 10–20% of today's limit." from vectordev.ai's
 * bands, or its refusal in the words every Codium surface uses for that code (model-plan-status.ts). Nothing when the
 * answer carries no band.
 */
export function raceEstimateLine(result: VectorEstimateResult | undefined) {
  if (!result) return undefined
  if (!result.ok) {
    const body = JSON.stringify({ error: { code: result.code ?? "", message: result.message } })
    return (result.code ? ModelPlanStatus.gatewayFailure(undefined, body)?.message : undefined) ?? result.message
  }
  const estimate = decodeEstimate(result.estimate)
  if (!estimate) return undefined
  if (estimate.share === "more than your month") return "This race could use more than your Codium month."
  const today = !estimate.todayShare
    ? ""
    : estimate.todayShare === "more than your month"
      ? ", and more than today's limit"
      : `, and ${estimate.todayShare} of today's limit`
  const share =
    estimate.share === "under 1%" ? "Under 1%" : estimate.share === "over 40%" ? "Over 40%" : `About ${estimate.share}`
  return `${share} of your Codium month${today}.`
}
