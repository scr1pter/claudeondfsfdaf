import { describe, expect, test } from "bun:test"
import {
  createNotificationEventGate,
  createRepeatGate,
  eventInView,
  sessionNotificationAllowed,
} from "./notification-event-gate"

describe("notification event gate", () => {
  test("admits a completion event only once", () => {
    const admit = createNotificationEventGate()

    expect(admit("event-1")).toBe(true)
    expect(admit("event-1")).toBe(false)
    expect(admit("event-2")).toBe(true)
  })

  test("evicts the oldest event when the limit is reached", () => {
    const admit = createNotificationEventGate(2)

    expect(admit("event-1")).toBe(true)
    expect(admit("event-2")).toBe(true)
    expect(admit("event-3")).toBe(true)
    expect(admit("event-1")).toBe(true)
  })
})

describe("repeat gate", () => {
  test("a text is admitted once until its window ends", () => {
    const admit = createRepeatGate(10_000)

    expect(admit("Failed to load plugin a", 0)).toBe(true)
    expect(admit("Failed to load plugin a", 9_999)).toBe(false)
    expect(admit("Failed to load plugin b", 9_999)).toBe(true)
    expect(admit("Failed to load plugin a", 10_000)).toBe(true)
  })
})

describe("events in view", () => {
  const view = { active: true, directory: "/project", session: "ses_open" }

  test("a session's event is in view only in that session", () => {
    expect(eventInView(view, "/project", "ses_open")).toBe(true)
    expect(eventInView(view, "/project", "ses_other")).toBe(false)
    expect(eventInView(view, "/other", "ses_open")).toBe(false)
    expect(eventInView({ ...view, session: undefined }, "/project", "ses_open")).toBe(false)
    expect(eventInView({ ...view, active: false }, "/project", "ses_open")).toBe(false)
  })

  test("an event of no session, such as a plugin that failed to load, is in view across its project", () => {
    expect(eventInView(view, "/project", undefined)).toBe(true)
    expect(eventInView({ ...view, session: undefined }, "/project", undefined)).toBe(true)
    // A session route names no directory.
    expect(eventInView({ ...view, directory: undefined }, "/project", undefined)).toBe(true)
    expect(eventInView(view, "/other", undefined)).toBe(false)
    expect(eventInView({ ...view, active: false }, "/project", undefined)).toBe(false)
  })
})

describe("session notification visibility", () => {
  test("a failed reconnect lookup cannot announce an unseen helper error", () => {
    expect(sessionNotificationAllowed("ses_unknown", undefined)).toBe(false)
    expect(sessionNotificationAllowed("ses_helper", { internal: "browser-agent.planner" })).toBe(false)
    expect(sessionNotificationAllowed("ses_legacy", { title: "Vector Tool · Inline edit" })).toBe(false)
    expect(sessionNotificationAllowed("ses_child", { parentID: "ses_task" })).toBe(false)
  })

  test("known top-level session errors and global errors remain visible", () => {
    expect(sessionNotificationAllowed("ses_task", { title: "Fix the login page" })).toBe(true)
    expect(sessionNotificationAllowed(undefined, undefined)).toBe(true)
  })
})
