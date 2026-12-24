// The Usage page's own arithmetic (U42A): the weeks of the activity map, the streak's words and a run's length. The
// numbers come from today's usage summary (utils/usage-summary.ts).
import { addDays, localDateKey, type DisplayUsageSummary } from "@/utils/usage-summary"

export const ACTIVITY_WEEKS = 40

/** What a square of the map counts: its own day, its whole week, or everything up to it. */
export type ActivityView = "daily" | "weekly" | "cumulative"

export type ActivityDay = {
  date: string
  time: Date
  future: boolean
  chats: number
  tokens: number
  codium: number
  tokensUnknown: boolean
  /** 0 to 4: how strong the square's colour is. */
  level: number
}

export type ActivityWeek = { month: string; days: ActivityDay[] }

type Count = { chats: number; tokens: number; codium: number; known: boolean }
const none: Count = { chats: 0, tokens: 0, codium: 0, known: true }
const add = (a: Count, b: Count): Count => ({
  chats: a.chats + b.chats,
  tokens: a.tokens + b.tokens,
  codium: a.codium + b.codium,
  known: a.known && b.known,
})

/** The board's steps for one day: none, 1 to 2, 3 to 5, 6 to 9, 10 or more. */
export function dayLevel(chats: number) {
  if (chats <= 0) return 0
  if (chats <= 2) return 1
  if (chats <= 5) return 2
  if (chats <= 9) return 3
  return 4
}

const firstMonday = (now: Date) => {
  const today = new Date(now)
  today.setHours(12, 0, 0, 0)
  return addDays(today, -((today.getDay() + 6) % 7) - (ACTIVITY_WEEKS - 1) * 7)
}

/** Days with a chat among the weeks the map draws: the summary's activeDays counts every recorded day. */
export function activeInMap(summary: DisplayUsageSummary, now = new Date()) {
  const from = localDateKey(firstMonday(now))
  return summary.days.filter((day) => day.tasks > 0 && day.date >= from).length
}

/** The last 40 weeks, each from Monday to Sunday, ending with this week. */
export function activityWeeks(summary: DisplayUsageSummary, view: ActivityView, now = new Date()): ActivityWeek[] {
  const today = new Date(now)
  today.setHours(12, 0, 0, 0)
  const monday = firstMonday(now)
  const counts = new Map(
    summary.days.map((day): [string, Count] => [
      day.date,
      { chats: day.tasks, tokens: day.tokens, codium: day.codium ?? 0, known: !summary.legacyCodium },
    ]),
  )
  const before = [...counts]
    .filter((entry) => entry[0] < localDateKey(monday))
    .reduce((sum, entry) => add(sum, entry[1]), none)
  const weeks = Array.from({ length: ACTIVITY_WEEKS }, (_, week) =>
    Array.from({ length: 7 }, (_, day) => addDays(monday, week * 7 + day)),
  )
  const totals = weeks.map((days) => days.reduce((sum, time) => add(sum, counts.get(localDateKey(time)) ?? none), none))
  const count = (time: Date, week: number) => {
    if (view === "daily") return counts.get(localDateKey(time)) ?? none
    if (view === "weekly") return totals[week]!
    return weeks[week]!.filter((day) => day <= time).reduce(
      (sum, day) => add(sum, counts.get(localDateKey(day)) ?? none),
      totals.slice(0, week).reduce(add, before),
    )
  }
  const cells = weeks.map((days, week) => days.map((time) => ({ time, ...count(time, week) })))
  const peak = Math.max(1, ...cells.flat().map((cell) => cell.chats))
  return cells.map((days, week) => {
    const month = (index: number) => weeks[index]![0]!.getMonth()
    return {
      // The first and last columns have no room for a name that only starts there.
      month:
        week > 0 && week < ACTIVITY_WEEKS - 1 && month(week) !== month(week - 1)
          ? weeks[week]![0]!.toLocaleDateString(undefined, { month: "short" })
          : "",
      days: days.map((cell) => ({
        date: localDateKey(cell.time),
        time: cell.time,
        future: cell.time > today,
        chats: cell.chats,
        tokens: cell.tokens,
        codium: cell.codium,
        tokensUnknown: !cell.known && cell.chats > 0,
        level: view === "daily" ? dayLevel(cell.chats) : Math.ceil((cell.chats / peak) * 4),
      })),
    }
  })
}

/** "3m 10s": seconds matter for a run of a few minutes, and not past an hour. */
export function runLength(milliseconds: number) {
  const seconds = Math.round(milliseconds / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`
  const rounded = Math.round(seconds / 60)
  return rounded % 60 ? `${Math.floor(rounded / 60)}h ${rounded % 60}m` : `${rounded / 60}h`
}
