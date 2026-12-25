import { expect, test } from "bun:test"
import { LAUNCH_ONLY, launchOnly, shownTitle } from "./session-title"

const engine = "New session - 2026-12-25T04:55:09.359Z"

test("the engine's name for a session without a title is not shown, and any other title is", () => {
  expect(shownTitle(engine, "New session")).toBe("New session")
  expect(shownTitle("New session - menus", "New session")).toBe("New session - menus")
  expect(shownTitle("Fix the footer", "New session")).toBe("Fix the footer")
})

test("a session is left out of a list only while it does nothing but hold a launched agent", () => {
  const session = { title: engine, metadata: LAUNCH_ONLY, time: { created: 5, updated: 3250 } }
  expect(launchOnly(session)).toBe(true)
  expect(launchOnly({ ...session, title: "News" })).toBe(false)
  expect(launchOnly({ ...session, agent: "build", model: { id: "m", providerID: "p" } })).toBe(false)
  expect(launchOnly({ ...session, metadata: undefined })).toBe(false)
  expect(launchOnly({ ...session, metadata: { vector: { kind: "parallel-agent" } } })).toBe(false)
})
