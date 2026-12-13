import { describe, expect, test } from "bun:test"
import { branchRows } from "./branch-rows"
import { liveAge, liveCounts, liveTip, orderLive } from "./live-model"
import { changesActive, panelsActive, panelsMenu } from "./panels-menu"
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

  test("needs-you rows come first; each group keeps the order the sessions are listed in", () => {
    const rows = orderLive([
      { id: "a", state: "running" as const },
      { id: "b", state: "needs" as const },
      { id: "c", state: "running" as const },
      { id: "d", state: "needs" as const },
    ])
    expect(rows.map((row) => row.id)).toEqual(["b", "d", "a", "c"])
  })

  test("a row's tooltip carries the age only where the row shows one", () => {
    expect(liveTip({ title: "Fix CI", state: "running", age: "12m" }, "Running")).toBe("Running · Fix CI · 12m")
    expect(liveTip({ title: "Fix CI", state: "needs", age: "2m" }, "Needs you")).toBe("Needs you · Fix CI")
  })

  test("the pill counts needs-you and running apart", () => {
    expect(liveCounts([{ state: "needs" }, { state: "running" }, { state: "running" }])).toEqual({
      needs: 1,
      running: 2,
    })
    expect(liveCounts([])).toEqual({ needs: 0, running: 0 })
  })
})

describe("Switch-branch rows", () => {
  const branches = [
    { name: "main", current: false },
    { name: "scope-evidence", current: true },
    { name: "codium", current: false },
  ]

  test("branches keep the engine's order, the current one in place", () => {
    expect(branchRows(branches, "").branches.map((branch) => branch.name)).toEqual(["main", "scope-evidence", "codium"])
  })

  test("a search narrows the rows and offers a new name only", () => {
    expect(branchRows(branches, "co").branches.map((branch) => branch.name)).toEqual(["scope-evidence", "codium"])
    expect(branchRows(branches, "co").create).toBe("co")
    expect(branchRows(branches, "codium").create).toBeUndefined()
    expect(branchRows(branches, "fix the menu").create).toBe("fix-the-menu")
  })
})

describe("Panels menu", () => {
  const defs = [panel("review", 1), panel("preview", 2), panel("plan", 3), panel("context", 9)]

  test("panes, then today's tabs under a separator, then the side panel row", () => {
    const rows = panelsMenu(defs, { open: true, active: "plan" })
    expect(
      rows.map((row) => (row.type === "panel" ? row.panel.id : row.type === "separator" ? `--${row.id}` : "toggle")),
    ).toEqual(["review", "preview", "plan", "--tail", "context", "--toggle", "toggle"])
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

  test("Changes lights for its own pane and its file tabs, never beside Panels", () => {
    expect(changesActive({ open: true, active: "review" })).toBe(true)
    // A file tab is no registry pane: it belongs to the Changes panel.
    expect(changesActive({ open: true })).toBe(true)
    expect(changesActive({ open: true, active: "context" })).toBe(false)
    expect(changesActive({ open: false, active: "review" })).toBe(false)
    expect(
      [{ open: true, active: "review" }, { open: true, active: "plan" }, { open: true }].map(
        (state) => changesActive(state) !== panelsActive(state),
      ),
    ).toEqual([true, true, true])
  })
})
