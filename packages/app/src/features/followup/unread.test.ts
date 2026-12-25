import { describe, expect, test } from "bun:test"
import type { FollowupDraft } from "@/components/prompt-input/submit"
import { forgetSent, noteSent, takeUnread } from "./unread"

const SESSION = "ses_1"
const draft = (text: string, input: Partial<FollowupDraft> = {}): FollowupDraft => ({
  sessionID: SESSION,
  sessionDirectory: "/repo",
  prompt: [{ type: "text", content: text, start: 0, end: text.length }],
  context: [],
  agent: "build",
  model: { providerID: "p", modelID: "m" },
  ...input,
})

const user = (id: string) => ({ info: { id, role: "user" }, parts: [{ type: "text" }] })
const reply = (id: string, parentID: string) => ({ info: { id, role: "assistant", parentID }, parts: [{}] })
const ending = (id: string, parentID: string) => ({
  info: { id, role: "assistant", parentID, error: { name: "MessageAbortedError" } },
  parts: [],
})

/** Stops the conversation as the engine then stores it: what was kept, and what left the conversation. */
async function stopped(stored: unknown[], input: { full?: boolean; fails?: boolean } = {}) {
  const kept: string[] = []
  const removed: string[] = []
  const client = {
    session: {
      messages: async () => {
        if (input.fails) throw new Error("offline")
        return { data: stored }
      },
      deleteMessage: async (item: { messageID: string }) => void removed.push(item.messageID),
    },
  } as unknown as Parameters<typeof takeUnread>[0]["client"]
  await takeUnread({
    client,
    sessionID: SESSION,
    keep: async (drafts) => {
      if (input.full) return false
      // Nothing may leave the conversation before it is kept.
      expect(removed).toEqual([])
      kept.push(...drafts.flatMap((item) => item.prompt.map((part) => ("content" in part ? part.content : ""))))
      return true
    },
  })
  return { kept, removed }
}

const turn = [user("msg_1"), reply("msg_2", "msg_1")]
/** A new turn, with these messages sent into it. */
function sendInto(...ids: string[]) {
  noteSent(draft("first"), "msg_1", false)
  for (const id of ids) noteSent(draft(`words of ${id}`), id, true)
}

describe("what a stopped run had not read", () => {
  test("is kept in the order it was sent, and leaves the conversation with its ending", async () => {
    sendInto("msg_3", "msg_4")
    expect(
      await stopped([...turn, user("msg_3"), user("msg_4"), ending("msg_5", "msg_3"), ending("msg_6", "msg_4")]),
    ).toEqual({ kept: ["words of msg_3", "words of msg_4"], removed: ["msg_3", "msg_4", "msg_5", "msg_6"] })
  })

  test("of an engine that writes no ending is kept as well", async () => {
    sendInto("msg_3")
    expect(await stopped([...turn, user("msg_3")])).toEqual({ kept: ["words of msg_3"], removed: ["msg_3"] })
  })

  test("is only what came after the last reply", async () => {
    sendInto("msg_3", "msg_5")
    const stored = [...turn, user("msg_3"), reply("msg_4", "msg_3"), user("msg_5"), ending("msg_6", "msg_5")]
    expect(await stopped(stored)).toEqual({ kept: ["words of msg_5"], removed: ["msg_5", "msg_6"] })
  })

  test("stays in the conversation when the queue cannot take it, or the engine does not answer", async () => {
    const stored = [...turn, user("msg_3"), ending("msg_4", "msg_3")]
    sendInto("msg_3")
    expect(await stopped(stored, { full: true })).toEqual({ kept: [], removed: [] })
    sendInto("msg_3")
    expect(await stopped(stored, { fails: true })).toEqual({ kept: [], removed: [] })
  })

  test("is taken back once, and never what another window sent, a refused message or a press on a plan", async () => {
    const stored = [...turn, user("msg_3"), ending("msg_4", "msg_3")]
    sendInto("msg_3")
    expect((await stopped(stored)).kept).toHaveLength(1)
    expect((await stopped(stored)).kept).toEqual([])
    sendInto()
    expect((await stopped(stored)).kept).toEqual([])
    sendInto("msg_3")
    forgetSent(SESSION, "msg_3")
    expect((await stopped(stored)).kept).toEqual([])
    sendInto()
    noteSent(draft("Approve", { plan: { op: "continue" } as FollowupDraft["plan"] }), "msg_3", true)
    expect((await stopped(stored)).kept).toEqual([])
  })
})
