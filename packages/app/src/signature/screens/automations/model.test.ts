import { describe, expect, test } from "bun:test"
import { resolveTemplate } from "@solid-primitives/i18n"
import { SUGGESTIONS, type AutomationRecord } from "@/features/scheduled/schedule-model"
import { signature, type VxsKey } from "../../i18n"
import {
  allPaused,
  listOrder,
  momentWords,
  nextRunMeta,
  nextWords,
  readMoment,
  readTime,
  runTimeWords,
  scheduleWords,
  standing,
  suggestionTask,
  taskTitle,
} from "./model"

const t = (key: VxsKey, params?: Record<string, string | number>) => resolveTemplate(signature[key], params)

// The board's clock: a Wednesday.
const now = new Date(2026, 10, 11, 17, 0)
const at = (month: number, day: number, hours: number, minutes = 0, year = 2026) =>
  new Date(year, month - 1, day, hours, minutes)

const record = (partial: Partial<AutomationRecord> & { next?: Date } = {}): AutomationRecord => ({
  id: "a",
  prompt: "do it",
  directory: "/repo",
  recurrence: { kind: "daily", time: "02:00" },
  runAt: (partial.next ?? at(11, 12, 2)).toISOString(),
  status: "scheduled",
  createdAt: now.toISOString(),
  ...partial,
})

describe("readTime", () => {
  test("reads the ways a person writes a time", () => {
    expect(["2:00 AM", "2 am", "2am", "2a", "2:00 a.m.", " 02:00 ", "2", "2.00"].map(readTime)).toEqual(
      Array(8).fill("02:00"),
    )
    expect(["2:30 PM", "14:30", "2:30pm", "2:30 p.m."].map(readTime)).toEqual(Array(4).fill("14:30"))
  })

  test("keeps midnight and noon apart", () => {
    expect(readTime("12:00 AM")).toBe("00:00")
    expect(readTime("12 PM")).toBe("12:00")
    expect(readTime("0:15")).toBe("00:15")
  })

  test("refuses what is not a time", () => {
    expect(["", "soon", "25:00", "2:75 AM", "13 PM", "0 AM", "2:0", "2:00 XM", "am", "24:00"].map(readTime)).toEqual(
      Array(10).fill(undefined),
    )
  })
})

describe("readMoment", () => {
  test("reads the board's own form and its variants", () => {
    const same = [
      "Nov 12, 2:00 AM",
      "nov 12 2am",
      "November 12 at 2:00 AM",
      "12 Nov, 2:00",
      "Nov 12, 2026, 2:00 AM",
      "Nov 12 2026 2:00 AM",
      "2026-11-12 02:00",
      "tomorrow 2 am",
      "Tomorrow, 2:00 AM",
    ]
    expect(same.map((text) => readMoment(text, now))).toEqual(same.map(() => "2026-11-12T02:00"))
    expect(readMoment("today at 6pm", now)).toBe("2026-11-11T18:00")
  })

  test("without a year takes the next such day, or one of the last month", () => {
    // Nov 10 was yesterday: it reads as gone by, not as next year.
    expect(readMoment("Nov 10, 9:00 AM", now)).toBe("2026-11-10T09:00")
    expect(readMoment("Jan 3, 9:00 AM", now)).toBe("2027-01-03T09:00")
    expect(readMoment("Jun 1, 9:00 AM", now)).toBe("2027-06-01T09:00")
    expect(readMoment("Oct 1, 9:00 AM", now)).toBe("2027-10-01T09:00")
    expect(readMoment("Dec 30, 9:00 AM", at(1, 2, 9, 0, 2027))).toBe("2026-12-30T09:00")
  })

  test("refuses a day that does not exist, and half a moment", () => {
    const wrong = [
      "",
      "Nov 12",
      "2:00 AM",
      "Feb 31, 2:00 AM",
      "Nov 12, 25:00",
      "Foo 12, 2:00 AM",
      "next week",
      "Nov 12, 2027",
    ]
    expect(wrong.map((text) => readMoment(text, now))).toEqual(wrong.map(() => undefined))
  })

  test("reads back what the screen writes, this year and next", () => {
    const moments = [at(11, 12, 2), at(12, 31, 23, 59), at(3, 1, 12, 5, 2027)]
    expect(moments.map((moment) => new Date(readMoment(momentWords(moment, now), now)!))).toEqual(moments)
    expect(momentWords(at(3, 1, 12, 5, 2027), now)).toBe("Mar 1, 2027, 12:05 PM")
  })
})

describe("nextWords", () => {
  const words = (next: Date) => nextWords(record({ next }), now, t)

  test("counts what is near and names what is further", () => {
    expect(words(at(11, 11, 17, 10))).toBe("next in 10m")
    expect(words(at(11, 12, 2))).toBe("next in 9h")
    expect(words(at(11, 12, 8))).toBe("next tomorrow at 8:00 AM")
    expect(words(at(11, 13, 16))).toBe("next Friday at 4:00 PM")
    expect(words(at(11, 18, 9))).toBe("next Wednesday at 9:00 AM")
    expect(words(at(11, 30, 9))).toBe("next Nov 30, 9:00 AM")
    expect(nextWords(record({ next: at(11, 11, 23) }), at(11, 11, 1), t)).toBe("next today at 11:00 PM")
  })

  test("never counts down to a run that is late, paused, at work or over", () => {
    expect(words(at(11, 11, 16, 59))).toBe("due now")
    expect(nextWords(record({ paused: true, status: "canceled" }), now, t)).toBe("paused")
    expect(nextWords(record({ status: "running" }), now, t)).toBe("running now")
    expect(
      nextWords(record({ status: "completed", recurrence: { kind: "once", at: now.toISOString() } }), now, t),
    ).toBe("no further runs")
  })
})

describe("standing", () => {
  const once = { kind: "once", at: now.toISOString() } as const

  test("a one-time run paused while it was at work is over, not paused", () => {
    expect(standing(record({ recurrence: once, status: "completed", paused: true }), now)).toEqual({ kind: "done" })
    expect(standing(record({ recurrence: undefined, status: "failed", paused: true }), now)).toEqual({ kind: "done" })
    expect(nextWords(record({ recurrence: once, status: "completed", paused: true }), now, t)).toBe("no further runs")
  })

  test("one that can still be resumed is paused", () => {
    expect(standing(record({ recurrence: once, status: "canceled", paused: true }), now)).toEqual({ kind: "paused" })
    expect(standing(record({ status: "completed", paused: true }), now)).toEqual({ kind: "paused" })
  })
})

describe("nextRunMeta", () => {
  test("shows the earliest run, by the clock within a day and by the day after that", () => {
    expect(nextRunMeta([record({ next: at(11, 13, 16) }), record({ next: at(11, 12, 2) })], now)).toBe("2:00")
    expect(nextRunMeta([record({ next: at(11, 13, 16) })], now)).toBe("Fri")
    expect(nextRunMeta([record({ next: at(11, 30, 9) })], now)).toBe("Nov 30")
  })

  test("shows nothing when nothing waits", () => {
    expect(nextRunMeta([], now)).toBeUndefined()
    expect(nextRunMeta([record({ paused: true, status: "canceled" })], now)).toBeUndefined()
    expect(nextRunMeta([record({ paused: true }), record({ next: at(11, 12, 8) })], now)).toBe("8:00")
  })
})

test("all paused only when something could still run, and nothing will", () => {
  const paused = record({ paused: true, status: "canceled" })
  const over = record({ recurrence: { kind: "once", at: now.toISOString() }, status: "completed" })
  expect(allPaused([paused, over], now)).toBe(true)
  expect(
    [[], [over], [paused, record()], [paused, record({ status: "running" })]].map((list) => allPaused(list, now)),
  ).toEqual(Array(4).fill(false))
})

test("a run's time says today, or the day and the date", () => {
  const run = (completed: Date) =>
    runTimeWords(
      { directory: "/repo", status: "completed", startedAt: now.toISOString(), completedAt: completed.toISOString() },
      now,
      t,
    )
  expect(run(at(11, 11, 8))).toBe("Today at 8:00 AM")
  expect(run(at(11, 6, 16))).toBe("Friday, Nov 6 at 4:00 PM")
})

test("every suggestion has the board's own words for its task", () => {
  expect(SUGGESTIONS.map((suggestion) => suggestionTask(suggestion, t))).toEqual([
    "Summarise what changed since yesterday and open issues for anything broken.",
    "Check for outdated or vulnerable dependencies and propose safe updates.",
    "Write a short review of the week’s merged work and what is still open.",
  ])
})

test("one that runs once says when, on both sides of its line", () => {
  const next = at(11, 12, 9)
  const once = record({ recurrence: { kind: "once", at: next.toISOString() }, next })
  expect(scheduleWords(once, now, t)).toBe("Once on Nov 12, 9:00 AM")
  expect(nextWords(once, now, t)).toBe("runs Nov 12, 9:00 AM")
  expect(nextWords({ ...once, runAt: at(11, 11, 16).toISOString() }, now, t)).toBe("due now")
  expect(scheduleWords(record({ recurrence: { kind: "once", at: "soon" } }), now, t)).toBe("Invalid schedule")
  expect(scheduleWords(record(), now, t)).toBe("Every day at 2:00 AM")
})

test("the newest automation is first, and a paused one stays where it is", () => {
  const made = (id: string, day: number, partial: Partial<AutomationRecord> = {}) =>
    record({ id, createdAt: at(11, day, 9).toISOString(), ...partial })
  const order = (records: AutomationRecord[]) => listOrder(records).map((item) => item.id)
  expect(order([made("old", 1), made("new", 9), made("middle", 5)])).toEqual(["new", "middle", "old"])
  expect(order([made("new", 9, { paused: true }), made("old", 1)])).toEqual(["new", "old"])
  expect(order([made("first", 1), made("second", 1, { paused: true }), made("third", 1)])).toEqual([
    "first",
    "second",
    "third",
  ])
})

test("an automation without a name takes the task's first words", () => {
  expect(taskTitle("Review the scope-evidence branch against main with Vectorscope. List anything blocking.")).toBe(
    "Review the scope-evidence branch against…",
  )
  expect(taskTitle("  Run the tests.\n")).toBe("Run the tests")
  expect(taskTitle("Look at every open pull request, one by one, and say which can go")).toBe(
    "Look at every open pull request, one by…",
  )
  expect(taskTitle("x".repeat(60))).toBe(`${"x".repeat(40)}…`)
})
