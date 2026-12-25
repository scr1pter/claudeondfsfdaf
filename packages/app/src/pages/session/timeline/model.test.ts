import { describe, expect, test } from "bun:test"
import type { AssistantMessage, Message, UserMessage } from "@vectordevai/sdk/v2"
import { loadOlderTimeline, selectUserMessages, selectVisibleUserMessages } from "./model"

const user = (id: string, created = 1) => ({ id, role: "user", time: { created } }) as UserMessage
const assistant = (id: string) => ({ id, role: "assistant" }) as AssistantMessage

describe("timeline model", () => {
  test("selects users and applies the revert boundary", () => {
    const messages: Message[] = [user("msg_1"), assistant("msg_2"), user("msg_3"), user("msg_5")]
    const users = selectUserMessages(messages)

    expect(users.map((message) => message.id)).toEqual(["msg_1", "msg_3", "msg_5"])
    expect(selectVisibleUserMessages(users, "msg_5").map((message) => message.id)).toEqual(["msg_1", "msg_3"])
    expect(selectVisibleUserMessages(users)).toBe(users)
  })

  // The time in an ID started over on 2026-08-14, so what was sent after that day can sort before what came first.
  test("an undo hides what was sent after its message, whatever the IDs say", () => {
    const users = [
      user("msg_0f4c2c400001a", Date.UTC(2026, 9, 1)),
      user("msg_f7cd28800001a", Date.UTC(2026, 6, 20)),
      user("msg_f7cd28800002a", Date.UTC(2026, 11, 25)),
    ]
    const left = (id: string) => selectVisibleUserMessages(users, id).map((message) => message.id)
    expect(left("msg_f7cd28800002a")).toEqual(["msg_0f4c2c400001a", "msg_f7cd28800001a"])
    expect(left("msg_0f4c2c400001a")).toEqual(["msg_f7cd28800001a"])
    expect(left("msg_f7cd28800001a")).toEqual([])
  })

  test("loads exactly one opaque cursor page", async () => {
    let calls = 0
    const anchors: Array<string | boolean> = []

    await loadOlderTimeline({
      sessionID: () => "ses_test",
      more: () => true,
      loading: () => false,
      loadMore: async () => {
        calls += 1
      },
      before: () => anchors.push("before"),
      after: (done) => anchors.push("after", done),
    })

    expect(calls).toBe(1)
    expect(anchors).toEqual(["before", "after", true])
  })

  test("stops when a page adds no raw messages", async () => {
    let calls = 0
    await loadOlderTimeline({
      sessionID: () => "ses_test",
      more: () => true,
      loading: () => false,
      loadMore: async () => {
        calls += 1
      },
    })

    expect(calls).toBe(1)
  })

  test("does not restore an anchor after the session changes", async () => {
    let sessionID = "ses_old"
    let restore = 0

    await loadOlderTimeline({
      sessionID: () => sessionID,
      more: () => true,
      loading: () => false,
      loadMore: async () => {
        sessionID = "ses_new"
      },
      after: () => {
        restore += 1
      },
    })

    expect(restore).toBe(0)
  })

  test("releases the anchor when loading history fails", async () => {
    let restore = 0

    await expect(
      loadOlderTimeline({
        sessionID: () => "ses_test",
        more: () => true,
        loading: () => false,
        loadMore: async () => {
          throw new Error("history failed")
        },
        after: () => {
          restore += 1
        },
      }),
    ).rejects.toThrow("history failed")

    expect(restore).toBe(1)
  })
})
