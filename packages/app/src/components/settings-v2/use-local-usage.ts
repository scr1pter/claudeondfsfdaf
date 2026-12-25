// What this computer counted about the work done in Vector: the read and the ways to say it, shared by today's Usage page
// and the Signature one.
import { createResource } from "solid-js"
import { useServerSDK } from "@/context/server-sdk"
import { formatServerError } from "@/utils/server-errors"
import { addDays, localDateKey, normalizeUsageSummary, type DisplayUsageSummary } from "@/utils/usage-summary"

export type UsageView = "daily" | "weekly" | "cumulative"
export type CalendarDay = {
  date: string
  tokens: number
  codium?: number
  tokensUnknown?: boolean
  tasks: number
  cost: number
  placeholder?: boolean
}
export const number = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 })
export const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 2 })
// Helpers such as autocomplete often cost less than a cent, which two decimals would show as free.
export const smallMoney = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 4 })

export const modelLabel = (modelID: string) =>
  modelID
    .split("/")
    .at(-1)
    ?.replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase()) ?? modelID

export const duration = (milliseconds: number) => {
  if (!milliseconds) return "0m"
  const hours = Math.floor(milliseconds / 3_600_000)
  const minutes = Math.max(1, Math.round((milliseconds % 3_600_000) / 60_000))
  if (!hours) return `${minutes}m`
  return `${hours}h ${minutes}m`
}

export const calendar = (summary: DisplayUsageSummary, view: UsageView) => {
  const today = new Date()
  today.setHours(12, 0, 0, 0)
  const start = addDays(today, -364)
  const byDate = new Map(summary.days.map((day) => [day.date, day]))
  const days: CalendarDay[] = Array.from({ length: 365 }, (_, index) => {
    const date = localDateKey(addDays(start, index))
    const usage = byDate.get(date)
    return {
      date,
      tokens: usage?.tokens ?? 0,
      codium: usage?.codium ?? 0,
      tokensUnknown: summary.legacyCodium && !!usage,
      tasks: usage?.tasks ?? 0,
      cost: usage?.cost ?? 0,
    }
  })

  if (view === "daily") return days
  if (view === "cumulative") {
    const total = { tokens: 0, codium: 0, tokensUnknown: false }
    return days.map((day) => ({
      ...day,
      tokens: (total.tokens += day.tokens),
      codium: (total.codium += day.codium ?? 0),
      tokensUnknown: (total.tokensUnknown ||= !!day.tokensUnknown),
    }))
  }

  const weeks = new Map<string, { tokens: number; codium: number; tokensUnknown: boolean }>()
  days.forEach((day) => {
    const date = new Date(`${day.date}T12:00:00`)
    const week = localDateKey(addDays(date, -date.getDay()))
    const previous = weeks.get(week)
    weeks.set(week, {
      tokens: (previous?.tokens ?? 0) + day.tokens,
      codium: (previous?.codium ?? 0) + (day.codium ?? 0),
      tokensUnknown: !!previous?.tokensUnknown || !!day.tokensUnknown,
    })
  })
  return days.map((day) => {
    const date = new Date(`${day.date}T12:00:00`)
    const week = weeks.get(localDateKey(addDays(date, -date.getDay())))
    return { ...day, tokens: week?.tokens ?? 0, codium: week?.codium ?? 0, tokensUnknown: week?.tokensUnknown }
  })
}

export const paddedCalendar = (days: CalendarDay[]) => {
  const first = new Date(`${days[0]?.date}T12:00:00`).getDay()
  const leading = Array.from(
    { length: first },
    (_, index): CalendarDay => ({
      date: `leading-${index}`,
      tokens: 0,
      tasks: 0,
      cost: 0,
      placeholder: true,
    }),
  )
  const result = [...leading, ...days]
  const trailing = (7 - (result.length % 7)) % 7
  return [
    ...result,
    ...Array.from(
      { length: trailing },
      (_, index): CalendarDay => ({
        date: `trailing-${index}`,
        tokens: 0,
        tasks: 0,
        cost: 0,
        placeholder: true,
      }),
    ),
  ]
}

export const intensity = (tokens: number, peak: number) => {
  if (!tokens || !peak) return 0
  const ratio = tokens / peak
  if (ratio <= 0.08) return 1
  if (ratio <= 0.25) return 2
  if (ratio <= 0.5) return 3
  if (ratio <= 0.75) return 4
  return 5
}

export function useLocalUsage() {
  const sdk = useServerSDK()
  const [summary, { refetch }] = createResource(async () => {
    const response = await sdk().client.experimental.session.usage()
    if (response.data) return normalizeUsageSummary(response.data)
    throw new Error(formatServerError(response.error, undefined, "Vector could not load local usage data."))
  })
  // Reading a failed resource throws to the nearest error boundary, which is the whole window's. The pages show the
  // failure themselves, so everything else reads the usage only while it has not failed.
  const usage = () => (summary.state === "errored" ? undefined : summary())
  return { summary, usage, refetch }
}
