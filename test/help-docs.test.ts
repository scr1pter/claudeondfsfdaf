import { expect, test } from "bun:test"
import { PRODUCT_DOCUMENTATION } from "../api/help/chat"

// The hosted Help assistant answers for every desktop build, so its Settings entry has to be true for builds from
// before Appearance, Chat, Editor, Voice and Personalization were removed and for the ones after.
test("the Help assistant describes Settings as it is in every build", () => {
  const settings = PRODUCT_DOCUMENTATION.find((doc) => doc.title === "Settings")
  expect(settings?.where).toBe(
    "Your name or the gear at the bottom of the sidebar, or Cmd+, (Ctrl+, on Windows and Linux).",
  )
  const text = `${settings?.where} ${settings?.body}`
  for (const removed of ["appearance", "keybindings", "personalization", "voice", "editor", "theme"])
    expect(text.toLowerCase()).not.toContain(removed)
  expect(text).not.toMatch(/project/i)
})

// Every build asks the same assistant. The old sidebar's list of workspaces, its Connections group, its house icon and
// Home are only in builds up to 1.99.120.
test("a place that is only in older builds says so, after the place it has now", () => {
  const older = /list of workspaces|Connections|house icon|Home\b/
  const moved = PRODUCT_DOCUMENTATION.filter((doc) => older.test(doc.where))
  expect(moved.map((doc) => doc.title).toSorted()).toEqual([
    "Agent tabs",
    "MCP",
    "New session",
    "Overview",
    "Scheduled runs",
    "Work with multiple agents",
  ])
  for (const doc of moved) {
    expect(doc.where).toContain("Desktop versions up to 1.99.120:")
    expect(doc.where.split("Desktop versions up to 1.99.120:")[0]).not.toMatch(older)
  }
})
