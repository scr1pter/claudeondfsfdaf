import { describe, expect, test } from "bun:test"
import { codeParts, days, memoryGroups, memorySource, tabStep, typographic } from "./format"
import { BRAIN_SECTIONS, BRAIN_TABS, requestedTab, sectionTab } from "./tabs"

const DAY = 86_400_000

describe("the Memory page's own words", () => {
  test("ages count whole days and never go below zero", () => {
    expect(days(0, 2 * DAY - 1)).toBe(1)
    expect(days(5 * DAY, DAY)).toBe(0)
  })

  test("straight apostrophes become typographic ones, and nothing else changes", () => {
    expect(typographic("Vector's rules, the runs' cost, 'quoted'")).toBe("Vector’s rules, the runs’ cost, ‘quoted’")
    expect(typographic("no marks here")).toBe("no marks here")
  })

  test("a pair of straight double quotes becomes a typographic pair, and a lone one stays", () => {
    expect(typographic('Learned from what you typed: "Keep it short, that\'s all."')).toBe(
      "Learned from what you typed: “Keep it short, that’s all.”",
    )
    expect(typographic('"one" and "two words"')).toBe("“one” and “two words”")
    expect(typographic('"the runs\' cost", "\'quoted\'"')).toBe("“the runs’ cost”, “‘quoted’”")
    expect(typographic('a 13" screen')).toBe('a 13" screen')
  })

  test("backticks mark commands, and a lone backtick stays text", () => {
    expect(codeParts("Run `bun test` first")).toEqual([
      { text: "Run ", code: false },
      { text: "bun test", code: true },
      { text: " first", code: false },
    ])
    expect(codeParts("a ` b")).toEqual([{ text: "a ` b", code: false }])
  })
})

describe("where an entry came from", () => {
  const agent = { origin: "agent", kind: "lesson" }

  test("a check names a pass, or a failure for a failure entry", () => {
    expect(memorySource(agent, [{ type: "check" }])).toBe("passing")
    expect(memorySource({ ...agent, kind: "failure" }, [{ type: "check" }])).toBe("failing")
  })

  test("the user's words come before the session they were typed in", () => {
    expect(memorySource(agent, [{ type: "message", quote: "keep it short" }])).toBe("typed")
    expect(memorySource(agent, [{ type: "message", quote: " " }])).toBe("session")
    expect(memorySource(agent, [])).toBeUndefined()
    expect(memorySource({ ...agent, origin: "user" }, [{ type: "user" }])).toBeUndefined()
  })

  test("groups keep pinned entries and files apart, newest first", () => {
    const entry = (id: string, createdAt: number, more = {}) => ({
      id,
      pinned: false,
      origin: "agent",
      createdAt,
      updatedAt: 0,
      ...more,
    })
    const groups = memoryGroups([
      entry("old", 1),
      entry("new", 2),
      entry("pin", 3, { pinned: true, origin: "file" }),
      entry("file", 4, { origin: "file" }),
    ])
    expect(groups.learned.map((item) => item.id)).toEqual(["new", "old"])
    expect(groups.pinned.map((item) => item.id)).toEqual(["pin"])
    expect(groups.files.map((item) => item.id)).toEqual(["file"])
  })
})

describe("the tabs", () => {
  test("arrow keys go around, Home and End go to the ends, other keys stay", () => {
    expect(tabStep("ArrowRight", 4, 5)).toBe(0)
    expect(tabStep("ArrowLeft", 0, 5)).toBe(4)
    expect(tabStep("Home", 3, 5)).toBe(0)
    expect(tabStep("End", 1, 5)).toBe(4)
    expect(tabStep("Enter", 1, 5)).toBeUndefined()
  })

  test("each part of the page is on one tab, and every tab has a part", () => {
    expect(new Set(BRAIN_SECTIONS.map((item) => item.section)).size).toBe(BRAIN_SECTIONS.length)
    expect(new Set(BRAIN_SECTIONS.map((item) => item.tab))).toEqual(new Set(BRAIN_TABS.map((item) => item.value)))
    expect(sectionTab("vxs.brain.section.research")).toBe("documents")
    expect(sectionTab("vxs.settings.page.general")).toBeUndefined()
    expect(sectionTab(undefined)).toBeUndefined()
  })

  test("the address can name a tab, as a session's chips do", () => {
    expect(sectionTab("skills")).toBe("skills")
    expect(sectionTab("workflow")).toBe("insights")
  })

  test("the old names of the page's tabs still open the right one", () => {
    expect(requestedTab("about")).toBe("memory")
    expect(requestedTab("workflow")).toBe("insights")
    expect(requestedTab("model")).toBe("documents")
    expect(requestedTab("backup")).toBe("backup")
    expect(requestedTab("nothing")).toBeUndefined()
  })
})
