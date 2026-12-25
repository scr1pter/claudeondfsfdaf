import { describe, expect, test } from "bun:test"
import { besideDraft, planModeRouteScope, sentDrafts, shouldResetPlanMode } from "./plan-mode-scope"

describe("plan mode task scope", () => {
  test("resets when the active session changes", () => {
    expect(
      shouldResetPlanMode(
        planModeRouteScope("/project/session/task-a", ""),
        planModeRouteScope("/project/session/task-b", ""),
      ),
    ).toBe(true)
  })

  test("stays enabled when the same task opens a fullscreen workspace", () => {
    expect(
      shouldResetPlanMode(
        planModeRouteScope("/project/session/task-a", ""),
        planModeRouteScope("/parallel-workspaces", "?project=%2Frepo&parentSession=task-a"),
      ),
    ).toBe(false)
  })

  test("carries the choice into the session created by the first prompt", () => {
    expect(
      shouldResetPlanMode(
        planModeRouteScope("/project/session", ""),
        planModeRouteScope("/project/session/task-a", ""),
      ),
    ).toBe(false)
  })

  test("a new session's Plan goes to the session its message makes and to no other place", () => {
    expect(besideDraft("draft-a", undefined)).toBe(true)
    expect(besideDraft("draft-a", "task-a")).toBe(true)
    sentDrafts.set("draft-a", "task-a")
    expect(besideDraft("draft-a", "task-a")).toBe(false)
    // Another chat, opened while the page still moves to the draft's own.
    expect(besideDraft("draft-a", "task-b")).toBe(true)
    expect(besideDraft("draft-a", undefined)).toBe(true)
    expect(besideDraft(undefined, "task-b")).toBe(false)
  })
})
