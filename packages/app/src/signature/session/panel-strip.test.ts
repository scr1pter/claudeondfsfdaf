import { describe, expect, test } from "bun:test"
import { chipClosesPanel, panelStripKind } from "./panel-strip"

describe("panelStripKind", () => {
  test("Changes alone, with or without file tabs, keeps today's strip", () => {
    expect(panelStripKind(["review"])).toBe("changes")
    expect(panelStripKind([])).toBe("changes")
  })

  test("any other pane makes it the Signature strip", () => {
    expect(panelStripKind(["context"])).toBe("panes")
    expect(panelStripKind(["preview", "review"])).toBe("panes")
  })
})

describe("chipClosesPanel", () => {
  test("the last chip takes the panel with it", () => {
    expect(chipClosesPanel({ tab: "review", panes: ["review"], files: 0 })).toBe(true)
    expect(chipClosesPanel({ tab: "context", panes: ["context"], files: 0 })).toBe(true)
    expect(chipClosesPanel({ tab: "file://a.ts", panes: [], files: 1 })).toBe(true)
  })

  test("Changes beside file tabs closes the panel, as today's Changes tab does", () => {
    expect(chipClosesPanel({ tab: "review", panes: ["review"], files: 2 })).toBe(true)
  })

  test("a file tab beside Changes closes only itself", () => {
    expect(chipClosesPanel({ tab: "file://a.ts", panes: ["review"], files: 1 })).toBe(false)
  })

  test("with another pane open a chip closes only itself", () => {
    expect(chipClosesPanel({ tab: "review", panes: ["context", "review"], files: 0 })).toBe(false)
    expect(chipClosesPanel({ tab: "context", panes: ["context", "review"], files: 0 })).toBe(false)
    expect(chipClosesPanel({ tab: "preview", panes: ["preview"], files: 1 })).toBe(false)
  })
})
