// The registry adapter in helpers.ts: a pane the Signature registry adds is a side-panel tab, never a file tab.
import { describe, expect, test } from "bun:test"
import { createMemo, createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { createSessionTabs, registerSessionPanels } from "./helpers"

// Each case reads its tabs in a root of its own: the tests run on Solid's server build, where a memo is read once.
const sessionTabs = (initial: { active?: string; all: string[] }) =>
  createRoot((dispose) => {
    const [state] = createStore({ active: initial.active, all: initial.all })
    const tabs = createMemo(() => ({ active: () => state.active, all: () => state.all }))
    const result = createSessionTabs({
      tabs,
      pathFromTab: (tab) => (tab.startsWith("file://") ? tab.slice("file://".length) : undefined),
      normalizeTab: (tab) => tab,
      review: () => true,
      hasReview: () => true,
    })
    const read = {
      openedTabs: result.openedTabs(),
      addedOpen: result.addedOpen(),
      activeTab: result.activeTab(),
      activeFileTab: result.activeFileTab(),
      closableTab: result.closableTab(),
    }
    dispose()
    return read
  })

describe("registerSessionPanels", () => {
  registerSessionPanels(["plan", "artifacts", "review"])

  test("an added pane is not a file tab and is listed as open", () => {
    const tabs = sessionTabs({ all: ["plan", "file://src/a.ts"] })
    expect(tabs.openedTabs).toEqual(["file://src/a.ts"])
    expect(tabs.addedOpen).toEqual(["plan"])
    // A file tab still wins when nothing is picked, as it does over today's panes.
    expect(tabs.activeTab).toBe("file://src/a.ts")
  })

  test("an added pane is the active tab once picked, and has no file tab to close", () => {
    const tabs = sessionTabs({ active: "plan", all: ["plan", "file://src/a.ts"] })
    expect(tabs.activeTab).toBe("plan")
    expect(tabs.activeFileTab).toBeUndefined()
    expect(tabs.closableTab).toBeUndefined()
  })

  test("added panes fall back after today's panes and before Changes, in the order they were registered", () => {
    const added = sessionTabs({ all: ["artifacts", "plan"] })
    expect(added.addedOpen).toEqual(["plan", "artifacts"])
    expect(added.activeTab).toBe("plan")
    expect(sessionTabs({ all: ["artifacts", "plan", "sources"] }).activeTab).toBe("sources")
    const none = sessionTabs({ all: [] })
    expect(none.addedOpen).toEqual([])
    expect(none.activeTab).toBe("review")
  })

  test("today's five ids are never listed as added panes", () => {
    const tabs = sessionTabs({ active: "review", all: ["context", "preview", "sources", "codespace"] })
    expect(tabs.addedOpen).toEqual([])
    expect(tabs.activeTab).toBe("review")
  })
})
