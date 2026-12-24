import { describe, expect, test } from "bun:test"
import { normalizeUsageSummary } from "@/utils/usage-summary"
import { ACTIVITY_WEEKS, activeInMap, activityWeeks, dayLevel, runLength } from "./usage-model"

const now = new Date(2026, 10, 11, 9)
const day = (date: string, tasks: number, tokens = 0, codium = 0) => ({ date, tasks, tokens, codium, cost: 0 })
const summary = normalizeUsageSummary({
  codiumResponses: 4,
  days: [day("2025-01-01", 5, 100), day("2026-11-02", 2, 10), day("2026-11-09", 7, 20, 3), day("2026-11-11", 3, 0, 1)],
})
const find = (view: "daily" | "weekly" | "cumulative", date: string) =>
  activityWeeks(summary, view, now)
    .flatMap((week) => week.days)
    .find((item) => item.date === date)!

describe("the Usage page's activity map", () => {
  test("says only the days it draws, not every day ever recorded", () => {
    expect(activeInMap(summary, now)).toBe(3)
  })

  test("ends with this week, starts each week on Monday and marks the days to come", () => {
    const weeks = activityWeeks(summary, "daily", now)
    expect(weeks).toHaveLength(ACTIVITY_WEEKS)
    expect(weeks.every((week) => week.days.length === 7 && week.days[0]!.time.getDay() === 1)).toBe(true)
    expect(weeks.at(-1)!.days.map((item) => item.future)).toEqual([false, false, false, true, true, true, true])
    expect(weeks.at(-1)!.days[2]!.date).toBe("2026-11-11")
  })

  test("names a month where it starts, never on the first or last column", () => {
    const months = activityWeeks(summary, "daily", now).map((week) => week.month)
    expect(months[0]).toBe("")
    expect(months.at(-1)).toBe("")
    expect(months.filter(Boolean)).toEqual(["Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"])
  })

  test("counts a day, its week, or everything up to it, older days included", () => {
    expect(find("daily", "2026-11-09")).toMatchObject({ chats: 7, tokens: 20, codium: 3, level: 3 })
    expect(find("weekly", "2026-11-10")).toMatchObject({ chats: 10, tokens: 20, codium: 4, level: 4 })
    expect(find("cumulative", "2026-11-08")).toMatchObject({ chats: 7, tokens: 110, codium: 0 })
    expect(find("cumulative", "2026-11-11")).toMatchObject({ chats: 17, tokens: 130, codium: 4, level: 4 })
  })

  test("the colour steps are the board's", () => {
    expect([0, 1, 2, 3, 5, 6, 9, 10, 40].map(dayLevel)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4])
  })

  test("says a run's length in seconds, minutes and hours", () => {
    expect([0, 45_000, 190_000, 180_000, 3_600_000, 5_430_000].map(runLength)).toEqual([
      "0s",
      "45s",
      "3m 10s",
      "3m",
      "1h",
      "1h 31m",
    ])
  })
})
