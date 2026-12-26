// What the Codium board's cards say, worked out from today's data (U32): a job's line in Done by Morning, and a month
// of Codium that is used up. Pure, so the tests read it without a page.
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import type { HostedJob } from "@/features/cloud/hosted/hosted-model"
import {
  groupOf,
  isFreeRouter,
  keyedProviders,
  pickerGroups,
  pickerRecents,
  type GroupID,
} from "@/signature/composer/model-picker/sections"
import { pickerModelKey, type PickerModel } from "@/utils/provider-brand"

const DAY = 24 * 60 * 60_000

const clock = (at: number) => {
  const date = new Date(at)
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`
}
const shortDate = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" })
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()

export type Moment = { day: "today" | "yesterday" | "other"; date: string; time: string }

/** A time on this computer's clock, with the day it falls on. */
export function moment(at: number, now: number): Moment {
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  const day = sameDay(at, now) ? "today" : sameDay(at, yesterday.getTime()) ? "yesterday" : "other"
  return { day, date: shortDate(at), time: clock(at) }
}

/** When a job aims to deliver: the time alone while that says which one (today, or within a day), else with its date. */
export function aim(job: Pick<HostedJob, "deliverBy">, now: number) {
  const value = moment(job.deliverBy, now)
  const near = job.deliverBy > now && job.deliverBy - now <= DAY
  return { time: value.time, date: value.day === "today" || near ? undefined : value.date }
}

/** A month of Codium that is used up, on a plan that renews, ends or gives way to `next`: what the chat's card names. */
export type UsedMonth = { plan: string; date: string; ends: boolean; next?: string }

/**
 * The account's month while it is used up. Undefined for every other account, so the card never claims it for someone
 * without a plan, for a plan on hold or waiting for a payment, or once the month has renewed.
 */
export function usedMonth(status: ModelPlanStatus.Status | undefined, now: number): UsedMonth | undefined {
  const plan = status?.plan
  if (!status?.signedIn || status.error || !status.enabled || !status.empty || !plan) return undefined
  if (plan.state === "paused" || plan.state === "frozen" || plan.renewsAt <= now) return undefined
  if (plan.scheduled && !plan.cancelAtPeriodEnd)
    return { plan: plan.name, date: shortDate(plan.scheduled.at), ends: false, next: plan.scheduled.name }
  return { plan: plan.name, date: shortDate(plan.renewsAt), ends: plan.cancelAtPeriodEnd }
}

/** A refused turn whose words name no other step (a payment, a bigger plan, managing the plan) than a used-up month. */
export function monthRefused(action: ModelPlanStatus.Action, text: string) {
  if (action !== "credits") return false
  const parts = ModelPlanStatus.failureParts(text)
  return !parts.payment && (parts.kind === undefined || parts.kind === "credits")
}

// The person's own come first, as on the board; the free ones, which have a limit of their own, last.
const PLACE = ["local", "key", "provider", "custom", "free"]

/**
 * The two models offered while the month is used up, none of them Codium's: those used lately, then the first of each of
 * the picker's sections. The order is the sections', so a pick does not turn the rows around.
 */
export function outsidePlan<T extends PickerModel>(input: {
  models: readonly T[]
  recent: readonly (PickerModel | undefined)[]
  popular: readonly string[]
  hosted: (model: PickerModel) => boolean
  now: number
  /** Today's free limit is used. */
  freeUsed: boolean
}): { model: T; group: GroupID }[] {
  const keyed = keyedProviders(input.models)
  const group = (model: PickerModel) => groupOf(model, { hosted: input.hosted, keyed })
  const place = (id: GroupID) => PLACE.indexOf(id.split(":")[0]!)
  const models = input.models.filter(
    (model) => place(group(model)) >= 0 && !(input.freeUsed && group(model) === "free"),
  )
  const firsts = pickerGroups({ ...input, models, term: "" })
    .toSorted((a, b) => place(a.id) - place(b.id))
    // Auto (free) leads its section, may train on prompts and picks another model each time: only a person chooses it.
    .flatMap((item) => item.items.find((model) => !isFreeRouter(model)) ?? [])
  return [
    ...new Map(
      [...pickerRecents(models, input.recent, undefined), ...firsts].map((item) => [pickerModelKey(item), item]),
    ).values(),
  ]
    .slice(0, 2)
    .map((model) => ({ model, group: group(model) }))
    .toSorted((a, b) => place(a.group) - place(b.group))
}
