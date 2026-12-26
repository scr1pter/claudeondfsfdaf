import type { Message, Part } from "@vectordevai/sdk/v2"
import { describe, expect, test } from "bun:test"
import {
  createNotificationEventGate,
  createRepeatGate,
  eventInView,
  sessionNotificationAllowed,
  stoppedByPerson,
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

describe("a run the person stopped", () => {
  const answer = (id: string, error?: string) =>
    ({ id, role: "assistant", ...(error ? { error: { name: error, data: { message: "" } } } : {}) }) as Message
  const user = { id: "msg_1", role: "user" } as Message
  const tool = (metadata: Record<string, unknown>, name = "computer") =>
    [{ type: "tool", tool: name, state: { status: "completed", metadata } }] as unknown as Part[]

  test("is one cut off by Stop, or ended by Stop at a question of Vector Hands", () => {
    expect(stoppedByPerson([user, answer("msg_2", "MessageAbortedError")], {})).toBe(true)
    expect(stoppedByPerson([user, answer("msg_2")], { msg_2: tool({ code: "stopped", ended: true }) })).toBe(true)
  })

  test("is not one that ended by itself, failed, or came after a Stop", () => {
    expect(stoppedByPerson(undefined, {})).toBe(false)
    expect(stoppedByPerson([user], {})).toBe(false)
    expect(stoppedByPerson([user, answer("msg_2")], { msg_2: tool({ executed: 1 }) })).toBe(false)
    expect(stoppedByPerson([user, answer("msg_2")], { msg_2: tool({ ended: true }, "lookup") })).toBe(false)
    expect(stoppedByPerson([user, answer("msg_2", "APIError")], {})).toBe(false)
    expect(stoppedByPerson([user, answer("msg_2", "MessageAbortedError"), answer("msg_3")], {})).toBe(false)
  })
})
