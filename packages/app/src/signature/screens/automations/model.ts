// What the Automations screen says and understands: the time a person types, when an automation runs next, what a run
// came to. Pure; the schedule itself is features/scheduled/schedule-model.ts.
import {
  automationState,
  describeRecurrence,
  formatTime,
  parseTime,
  WEEKDAY_NAMES,
  type AutomationRecord,
  type AutomationTargetResult,
  type Suggestion,
} from "@/features/scheduled/schedule-model"
import type { VxsKey } from "../../i18n"

type Translate = (key: VxsKey, params?: Record<string, string | number>) => string

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const MINUTE = 60_000
const HOUR = 60 * MINUTE

const pad = (value: number) => String(value).padStart(2, "0")
/** "14:00", as the schedule keeps a time. */
const clock = (hours: number, minutes: number) => `${pad(hours)}:${pad(minutes)}`
const dayStart = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
/** Calendar days from `from` to `to`. Rounded, as a day across a clock change lasts 23 or 25 hours. */
const daysBetween = (from: Date, to: Date) => Math.round((dayStart(to) - dayStart(from)) / (24 * HOUR))

/** "2:00 AM". */
export const timeWords = (date: Date) => formatTime(clock(date.getHours(), date.getMinutes()))

/** "Nov 12", and the year when it is not this one. */
export const dateWords = (date: Date, now: Date) =>
  `${MONTHS[date.getMonth()]} ${date.getDate()}${date.getFullYear() === now.getFullYear() ? "" : `, ${date.getFullYear()}`}`

/** "Nov 12, 2:00 AM". */
export const momentWords = (date: Date, now: Date) => `${dateWords(date, now)}, ${timeWords(date)}`

/** Reads "2:00 AM", "2 pm", "2pm" or "14:00" as "HH:mm"; undefined when it is not a time. */
export function readTime(text: string) {
  const match = /^(\d{1,2})(?:[:.](\d{2}))?\s*(?:([ap])\.?(?:m\.?)?)?$/i.exec(text.trim())
  if (!match) return undefined
  const half = match[3]?.toLowerCase()
  const hours = Number(match[1])
  if (half && (hours < 1 || hours > 12)) return undefined
  const time = clock(half ? (hours % 12) + (half === "p" ? 12 : 0) : hours, Number(match[2] ?? 0))
  return parseTime(time) ? time : undefined
}

/**
 * Reads "Nov 12, 2:00 AM" as "YYYY-MM-DDTHH:mm", the form's own value; undefined when it is not a moment. Also "12 Nov",
 * "November 12, 2027", "2026-11-12", "today" and "tomorrow", each with a time. Without a year it is the next such day,
 * but one of the last month reads as gone by and not as next year.
 */
export function readMoment(text: string, now: Date) {
  const match = /^(.*?)[,\s]+(?:at\s+)?(\d{1,2}(?:[:.]\d{2})?\s*(?:[ap]\.?(?:m\.?)?)?)$/i.exec(text.trim())
  if (!match) return undefined
  const time = readTime(match[2]!)
  const day = readDay(match[1]!.trim(), now)
  if (!time || !day) return undefined
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}T${time}`
}

function readDay(text: string, now: Date) {
  const words = text.toLowerCase()
  if (words === "today" || words === "tomorrow")
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + (words === "today" ? 0 : 1))

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(words)
  if (iso) return dayOf(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))

  const named =
    /^([a-z]{3,9})\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?$/.exec(words) ??
    /^(\d{1,2})\s+([a-z]{3,9})\.?(?:,?\s+(\d{4}))?$/.exec(words)
  if (!named) return undefined
  const [name, date] = /^\d/.test(named[1]!) ? [named[2]!, named[1]!] : [named[1]!, named[2]!]
  const month = MONTH_NAMES.findIndex(
    (full) => full === name || full.slice(0, 3) === name || (name === "sept" && full === "september"),
  )
  if (month < 0) return undefined
  if (named[3]) return dayOf(Number(named[3]), month, Number(date))
  return [-1, 0, 1]
    .flatMap((offset) => dayOf(now.getFullYear() + offset, month, Number(date)) ?? [])
    .find((day) => daysBetween(day, now) <= 31)
}

const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
]

/** Undefined for a day the month does not have: Date would make Feb 31 into Mar 3. */
function dayOf(year: number, month: number, date: number) {
  const day = new Date(year, month, date)
  return day.getMonth() === month && day.getDate() === date ? day : undefined
}

/**
 * Where an automation stands. A one-time run that was paused while it was at work keeps "paused" for good although it is
 * over, and the scheduler has nothing to resume: here it is over.
 */
export function standing(record: AutomationRecord, now: Date) {
  const once = !record.recurrence || record.recurrence.kind === "once"
  const over = once && (record.status === "completed" || record.status === "failed")
  return automationState(over ? { ...record, paused: false } : record, now)
}

/** Its only run was due while it was paused. The scheduler starts it as soon as it is resumed. */
export function overdue(record: AutomationRecord, now: Date) {
  const once = !record.recurrence || record.recurrence.kind === "once"
  return once && standing(record, now).kind === "paused" && Date.parse(record.runAt) <= now.getTime()
}

/** "Every day at 2:00 AM", "Once on Nov 12, 9:00 AM": the start of a card's line under its title. */
export function scheduleWords(record: AutomationRecord, now: Date, t: Translate) {
  if (!record.recurrence) return t("vxs.automations.runsOnce")
  const at = record.recurrence.kind === "once" ? new Date(record.recurrence.at) : undefined
  if (!at || Number.isNaN(at.getTime())) return describeRecurrence(record.recurrence)
  return t("vxs.automations.onceOn", { moment: momentWords(at, now) })
}

/** "next in 9h", "next tomorrow at 8:00 AM", "runs Nov 12, 9:00 AM" for the only run, "paused": the middle of a card's line under its title. */
export function nextWords(record: AutomationRecord, now: Date, t: Translate) {
  const state = standing(record, now)
  if (state.kind !== "waiting") return t(`vxs.automations.next.${state.kind}`)
  const away = state.at.getTime() - now.getTime()
  if (away <= 0) return t("vxs.automations.next.due")
  if (record.recurrence?.kind === "once") return t("vxs.automations.next.once", { moment: momentWords(state.at, now) })
  const minutes = Math.max(1, Math.round(away / MINUTE))
  if (minutes < 60) return t("vxs.automations.next.minutes", { count: minutes })
  const hours = Math.round(away / HOUR)
  if (hours <= 12) return t("vxs.automations.next.hours", { count: hours })
  const time = timeWords(state.at)
  const days = daysBetween(now, state.at)
  if (days === 0) return t("vxs.automations.next.today", { time })
  if (days === 1) return t("vxs.automations.next.tomorrow", { time })
  if (days <= 7) return t("vxs.automations.next.day", { day: WEEKDAY_NAMES[state.at.getDay()]!, time })
  return t("vxs.automations.next.date", { date: momentWords(state.at, now) })
}

/**
 * The next run of all of them, as the sidebar's row shows it: "2:00" within a day, "Fri" within a week, else "Nov 30".
 * Undefined when nothing is waiting to run.
 */
export function nextRunMeta(records: readonly AutomationRecord[], now: Date) {
  const next = records
    .map((record) => automationState(record, now))
    .flatMap((state) => (state.kind === "waiting" && state.at > now ? [state.at] : []))
    .sort((a, b) => a.getTime() - b.getTime())[0]
  if (!next) return undefined
  if (next.getTime() - now.getTime() < 24 * HOUR) return timeWords(next).replace(/ [AP]M$/, "")
  if (daysBetween(now, next) < 7) return WEEKDAY_NAMES[next.getDay()]!.slice(0, 3)
  return dateWords(next, now)
}

/** Everything that could still run is paused. */
export function allPaused(records: readonly AutomationRecord[], now: Date) {
  const open = records.map((record) => standing(record, now).kind).filter((kind) => kind !== "done")
  return open.length > 0 && open.every((kind) => kind === "paused")
}

/**
 * The newest first, and every card stays where it is. Sorted by the next run, a card that is paused would jump to the
 * end, and the pointer would be on another automation's Pause.
 */
export const listOrder = (records: readonly AutomationRecord[]) =>
  records.toSorted((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0))

/** The name of an automation that was given none: the task's first words, as many as fit in 40 letters. */
export function taskTitle(task: string) {
  const words = task.trim().split(/\s+/)
  const count = words.findIndex((_, index) => words.slice(0, index + 1).join(" ").length > 40)
  if (count < 0) return words.join(" ").replace(/\.$/, "")
  if (count === 0) return `${words[0]!.slice(0, 40)}…`
  return `${words
    .slice(0, count)
    .join(" ")
    .replace(/[.,;:]$/, "")}…`
}

/** When a run was, for its line's tooltip: "Today at 8:00 AM", "Friday, Nov 6 at 4:00 PM". */
export function runTimeWords(result: AutomationTargetResult, now: Date, t: Translate) {
  const at = new Date(result.completedAt ?? result.startedAt)
  if (Number.isNaN(at.getTime())) return undefined
  const time = timeWords(at)
  if (daysBetween(at, now) === 0) return t("vxs.automations.run.today", { time })
  return t("vxs.automations.run.on", { day: WEEKDAY_NAMES[at.getDay()]!, date: dateWords(at, now), time })
}

const SUGGESTION_TASK: Record<string, VxsKey> = {
  "Morning repo brief": "vxs.automations.suggest.brief",
  "Dependency check": "vxs.automations.suggest.dependencies",
  "Weekly review": "vxs.automations.suggest.review",
}

/** The task a suggestion fills in, which is also what its row says under the title. */
export const suggestionTask = (suggestion: Suggestion, t: Translate) => {
  const key = SUGGESTION_TASK[suggestion.title]
  return key ? t(key) : suggestion.prompt
}
