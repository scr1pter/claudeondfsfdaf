import { describe, expect, test } from "bun:test"
import type { FollowupDraft } from "@/components/prompt-input/submit"
import { Identifier } from "@/utils/id"
import { beforeStop, forgetSent, noteSent } from "./unread"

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

/** Stops the conversation as the engine then stores it: what waits in the queue, and what left the conversation. */
async function stopped(stored: unknown[], input: { full?: boolean; offline?: boolean; refuses?: string[] } = {}) {
  const kept: { id: string; text: string }[] = []
  const removed: string[] = []
  const stop = beforeStop({
    client: {
      session: {
        messages: async () => {
          if (input.offline) throw new Error("offline")
          return { data: stored.filter((message) => !removed.includes((message as { info: { id: string } }).info.id)) }
        },
        deleteMessage: async (item: { messageID: string }) => {
          if (input.refuses?.includes(item.messageID)) throw new Error("the conversation works")
          removed.push(item.messageID)
        },
      },
    } as unknown as Parameters<typeof beforeStop>[0]["client"],
    sessionID: SESSION,
    queue: {
      keep: async (drafts) => {
        if (input.full) return
        // Nothing may leave the conversation before it is kept.
        expect(removed).toEqual([])
        const items = drafts.map((item, index) => ({
          id: `item_${index}`,
          text: item.prompt.map((part) => ("content" in part ? part.content : "")).join(""),
        }))
        kept.push(...items)
        return items.map((item) => item.id)
      },
      drop: async (id) =>
        void kept.splice(
          kept.findIndex((item) => item.id === id),
          1,
        ),
    },
  })
  await stop.stopped()
  return { kept: kept.map((item) => item.text), removed }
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
    ).toEqual({ kept: ["words of msg_3", "words of msg_4"], removed: ["msg_3", "msg_5", "msg_4", "msg_6"] })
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
    expect(await stopped(stored, { offline: true })).toEqual({ kept: [], removed: [] })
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

  test("is not a message sent after the Stop, whose own run answers it, and a Stop that failed changes nothing", async () => {
    sendInto("msg_3")
    const client = {
      session: { messages: async () => ({ data: [...turn, user("msg_3"), ending("msg_4", "msg_3"), user("msg_5")] }) },
    } as unknown as Parameters<typeof beforeStop>[0]["client"]
    const kept: FollowupDraft[] = []
    const queue = { keep: async (drafts: FollowupDraft[]) => void kept.push(...drafts), drop: async () => undefined }
    const first = beforeStop({ client, sessionID: SESSION, queue })
    noteSent(draft("words of msg_5"), "msg_5", true)
    first.failed()
    const second = beforeStop({ client, sessionID: SESSION, queue })
    noteSent(draft("words of msg_6"), "msg_6", true)
    await second.stopped()
    expect(kept.map((item) => item.prompt[0])).toMatchObject([{ content: "words of msg_3" }])
  })

  test("stays where it is when the conversation refuses to let it go, as its new run reads it", async () => {
    sendInto("msg_3", "msg_4")
    const stored = [...turn, user("msg_3"), user("msg_4"), ending("msg_5", "msg_3"), ending("msg_6", "msg_4")]
    expect(await stopped(stored, { refuses: ["msg_4"] })).toEqual({
      kept: ["words of msg_3"],
      removed: ["msg_3", "msg_5"],
    })
  })

  test("is known by its ending, not by the clock of a computer that is ten minutes ahead of the engine's", async () => {
    const ahead = (at: number) => Identifier.ascending("message").replace(/^msg_.{12}/, () => time(at))
    const time = (at: number) => `msg_${(BigInt(at) * 0x1000n).toString(16).slice(-12).padStart(12, "0")}`
    const now = Date.now()
    const [first, second] = [ahead(now + 600_000), ahead(now + 601_000)]
    const engine = (at: number) => ahead(now + at)
    const read = [user(first), user(second), reply(engine(2_000), second)]
    // One step read both: it answers the later one.
    sendInto(first, second)
    expect(await stopped([...turn, ...read])).toEqual({ kept: [], removed: [] })
    sendInto(first, second)
    expect(await stopped([...turn, user(first), reply(engine(1_000), first), user(second)])).toEqual({
      kept: [`words of ${second}`],
      removed: [second],
    })
    const end = engine(3_000)
    sendInto(first, second)
    expect(
      await stopped([...turn, user(first), reply(engine(1_000), first), user(second), ending(end, second)]),
    ).toEqual({ kept: [`words of ${second}`], removed: [second, end] })
  })

  test("is not answered by the summary that was being written", async () => {
    sendInto("msg_3")
    const summary = { info: { id: "msg_5", role: "assistant", parentID: "msg_4", summary: true }, parts: [{}] }
    expect((await stopped([...turn, user("msg_3"), user("msg_4"), summary, ending("msg_6", "msg_3")])).kept).toEqual([
      "words of msg_3",
    ])
  })
})
