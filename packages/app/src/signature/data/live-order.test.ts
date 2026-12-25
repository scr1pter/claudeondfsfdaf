import { describe, expect, test } from "bun:test"
import { compactAge, LIVE_VISIBLE, orderLive, summarizeLive, type LiveSource } from "./live-order"

const NOW = Date.parse("2026-12-09T10:00:00.000Z")
const ago = (minutes: number) => NOW - minutes * 60_000
const source = (key: string, state: LiveSource["state"], created: number, updated = created): LiveSource => ({
  key,
  href: `/${key}`,
  title: key,
  state,
  created: ago(created),
  updated: ago(updated),
})

describe("compactAge", () => {
  test("reads as the sidebar does", () => {
    expect(compactAge(NOW, NOW)).toBe("now")
    expect(compactAge(ago(1), NOW)).toBe("1m")
    expect(compactAge(ago(12), NOW)).toBe("12m")
    expect(compactAge(ago(59), NOW)).toBe("59m")
    expect(compactAge(ago(60), NOW)).toBe("1h")
    expect(compactAge(ago(60 * 23), NOW)).toBe("23h")
    expect(compactAge(ago(60 * 24), NOW)).toBe("1d")
    expect(compactAge(NOW + 5_000, NOW)).toBe("now")
  })
})

describe("orderLive", () => {
  test("needs-you first, then running, the oldest first in each group", () => {
    const items = orderLive(
      [
        source("recheck", "running", 42, 12),
        source("warn", "running", 35, 5),
        source("p8", "needs", 32, 2),
        source("scope", "running", 41, 1),
        source("cloud", "running", 40, 4),
      ],
      NOW,
    )
    expect(items.map((item) => item.key)).toEqual(["p8", "recheck", "scope", "cloud", "warn"])
  })

  test("a row that needs you carries Review and no time", () => {
    const [needs, running] = orderLive([source("a", "needs", 3), source("b", "running", 30, 12)], NOW)
    expect(needs).toMatchObject({ review: true, time: "" })
    expect(running).toMatchObject({ review: false, time: "12m" })
  })

  test("a key listed twice keeps its first entry", () => {
    const items = orderLive([source("a", "needs", 3), source("a", "running", 9)], NOW)
    expect(items).toHaveLength(1)
    expect(items[0]?.state).toBe("needs")
  })

  test("of two that name the same session, the one that needs you is kept", () => {
    const items = orderLive(
      [
        { ...source("a", "running", 9), session: "ses_a" },
        { ...source("run", "needs", 3), session: "ses_a" },
      ],
      NOW,
    )
    expect(items.map((item) => [item.key, item.state])).toEqual([["run", "needs"]])
  })

  test("two feeds that name the same session give one item", () => {
    const items = orderLive(
      [
        { ...source("a", "running", 3), session: "ses_a" },
        { ...source("cloud-1", "running", 9), session: "ses_a" },
        source("scope", "running", 4),
        source("other", "running", 5),
      ],
      NOW,
    )
    expect(items.map((item) => item.key)).toEqual(["other", "scope", "a"])
  })
})

describe("summarizeLive", () => {
  test("shows four rows and counts the rest", () => {
    const items = orderLive(
      ["a", "b", "c", "d", "e"].map((key, index) => source(key, index === 0 ? "needs" : "running", 10 + index)),
      NOW,
    )
    const summary = summarizeLive(items)
    expect(summary.count).toBe(5)
    expect(summary.needs).toBe(1)
    expect(summary.running).toBe(4)
    expect(summary.shown).toHaveLength(LIVE_VISIBLE)
    expect(summary.more).toBe(1)
  })

  test("the session on the screen is among the rows", () => {
    const items = orderLive(
      ["a", "b", "c", "d", "e", "f"].map((key, index) => ({ ...source(key, "running", 60 - index), session: key })),
      NOW,
    )
    const shown = (open?: string) => summarizeLive(items, open).shown.map((item) => item.key)
    expect(shown("b")).toEqual(["a", "b", "c", "d"])
    expect(shown("f")).toEqual(["a", "b", "c", "f"])
    expect(shown("gone")).toEqual(["a", "b", "c", "d"])
    expect(summarizeLive(items, "f").more).toBe(2)
  })

  test("nothing live", () => {
    expect(summarizeLive([])).toEqual({ count: 0, needs: 0, running: 0, shown: [], more: 0 })
  })
})
