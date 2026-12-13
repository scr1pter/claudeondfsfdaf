import { describe, expect, test } from "bun:test"
import { liveAge, liveCounts, orderLive } from "./live-model"
import { panelsActive, panelsMenu } from "./panels-menu"
import type { PanelDefinition } from "../registry/panels"

const panel = (id: string, order: number): PanelDefinition => ({
  id,
  label: "vxs.header.panels",
  glyph: "review",
  order,
  canOpen: () => true,
  render: () => null,
})

describe("Live items", () => {
  test("ages read in whole units, the largest that fits", () => {
    expect(liveAge(0)).toBe("now")
    expect(liveAge(59_000)).toBe("now")
    expect(liveAge(12 * 60_000)).toBe("12m")
    expect(liveAge(3 * 3_600_000 + 59 * 60_000)).toBe("3h")
    expect(liveAge(49 * 3_600_000)).toBe("2d")
    expect(liveAge(-5)).toBe("now")
  })

  test("needs-you rows come first, then the most recently changed", () => {
    const rows = orderLive([
      { id: "a", state: "running" as const, updated: 30 },
      { id: "b", state: "needs" as const, updated: 10 },
      { id: "c", state: "running" as const, updated: 40 },
      { id: "d", state: "needs" as const, updated: 20 },
    ])
    expect(rows.map((row) => row.id)).toEqual(["d", "b", "c", "a"])
  })

  test("the pill counts needs-you and running apart", () => {
    expect(liveCounts([{ state: "needs" }, { state: "running" }, { state: "running" }])).toEqual({
      needs: 1,
      running: 2,
    })
    expect(liveCounts([])).toEqual({ needs: 0, running: 0 })
  })
})

describe("Panels menu", () => {
  const defs = [panel("review", 1), panel("preview", 2), panel("plan", 3), panel("context", 9)]

  test("panes, then today's tabs under a separator, then the side panel row", () => {
    const rows = panelsMenu(defs, { open: true, active: "plan" })
    expect(rows.map((row) => (row.type === "panel" ? row.panel.id : row.type === "separator" ? `--${row.id}` : "toggle"))).toEqual([
      "review",
      "preview",
      "plan",
      "--tail",
      "context",
      "--toggle",
      "toggle",
    ])
    expect(rows.filter((row) => row.type === "panel" && row.checked).length).toBe(1)
    expect(rows.at(-1)).toEqual({ type: "toggle", open: true })
  })

  test("nothing is checked while the side panel is closed", () => {
    const rows = panelsMenu(defs, { open: false, active: "plan" })
    expect(rows.some((row) => row.type === "panel" && row.checked)).toBe(false)
    expect(rows.at(-1)).toEqual({ type: "toggle", open: false })
  })

  test("an empty registry leaves only the side panel row", () => {
    expect(panelsMenu([], { open: false })).toEqual([{ type: "toggle", open: false }])
  })

  test("the button lights for every pane but Changes", () => {
    expect(panelsActive({ open: true, active: "plan" })).toBe(true)
    expect(panelsActive({ open: true, active: "review" })).toBe(false)
    expect(panelsActive({ open: false, active: "plan" })).toBe(false)
    expect(panelsActive({ open: true })).toBe(false)
  })
})
