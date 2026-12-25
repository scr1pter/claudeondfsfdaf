import { describe, expect, mock, test } from "bun:test"
import type { Message, Part, UserMessage } from "@vectordevai/sdk/v2"
import { createRoot, createSignal } from "solid-js"
import type { SessionReview } from "@/features/vectorscope/session-reviews-model"

let createTimelineProjection: typeof import("@/pages/session/timeline/projection").createTimelineProjection

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  // The markdown workers' URLs are Vite imports; the rows use neither.
  mock.module("../../session-ui/src/components/markdown-shiki.worker.ts?worker&url", () => ({ default: "" }))
  mock.module("../../session-ui/src/components/markdown-trial.worker.ts?worker&url", () => ({ default: "" }))
  createTimelineProjection = (await import("@/pages/session/timeline/projection")).createTimelineProjection
}

const review = (runID: string, startedAt: number, input: Partial<SessionReview> = {}): SessionReview => ({
  runID,
  startedAt,
  state: "running",
  findings: 0,
  agents: 1,
  working: 1,
  recheck: false,
  ...input,
})

/** A conversation of `turns` questions with one answer each, sent at 0, 10, 20, …, that counts what is read of it. */
function conversation(turns: number) {
  const reads = { messages: 0, parts: [] as string[] }
  const message = (id: string, role: Message["role"], created: number, parentID?: string) =>
    ({
      parentID,
      time: { created, completed: created },
      get id() {
        reads.messages++
        return id
      },
      get role() {
        reads.messages++
        return role
      },
    }) as unknown as Message
  return createRoot((dispose) => {
    const [messages, setMessages] = createSignal(
      Array.from({ length: turns }, (_, turn) => [
        message(`u${turn}`, "user", turn * 10),
        message(`a${turn}`, "assistant", turn * 10 + 1, `u${turn}`),
      ]).flat(),
    )
    const users = messages().filter((item): item is UserMessage => item.role === "user")
    const [reviews, setReviews] = createSignal([review("first", 5), review("last", turns * 10)])
    const path = (file: string) => file
    const projection = createTimelineProjection({
      messages,
      userMessages: () => users,
      parts: (id) => {
        reads.parts.push(id)
        return [{ id: `${id}-text`, messageID: id, type: "text", text: id }] as Part[]
      },
      status: () => ({ type: "busy" }),
      showReasoningSummaries: () => false,
      signature: () => ({ reviews: reviews(), path }),
    })
    return {
      dispose,
      keys: () => projection.rows().map((row) => (row._tag === "Review" ? row.runID : row._tag)),
      reviews: () =>
        projection.rows().flatMap((row) => (row._tag === "Review" ? [[row.userMessageID, row.runID]] : [])),
      rows: projection.rows,
      setReviews,
      add: (id: string, parentID: string) =>
        setMessages((list) => [...list, message(id, "assistant", turns * 10 + 5, parentID)]),
      reads: () => {
        const result = { messages: reads.messages, parts: [...new Set(reads.parts)] }
        reads.messages = 0
        reads.parts = []
        return result
      },
    }
  })
}

describe("the work behind a long conversation", () => {
  test("a new step is worked out in its own turn, however many turns came before", () => {
    const cost = [10, 100].map((turns) => {
      const chat = conversation(turns)
      expect(chat.reviews()).toEqual([
        ["u0", "first"],
        [`u${turns - 1}`, "last"],
      ])
      chat.reads()
      chat.add("new", `u${turns - 1}`)
      const reads = chat.reads()
      expect(chat.rows().findLast((row) => row._tag === "AssistantPart")).toMatchObject({
        userMessageID: `u${turns - 1}`,
        group: { ref: { messageID: "new" } },
      })
      chat.dispose()
      return { messages: reads.messages / turns, parts: reads.parts }
    })
    expect(cost[1]!.messages).toBeLessThan(cost[0]!.messages * 1.5)
    expect(cost[1]!.parts).toEqual(["u99", "a99", "new"])
  })

  test("reviews answered the same again are worked out in no turn, and a changed one only in its own", () => {
    const chat = conversation(20)
    const before = chat.rows()
    chat.reads()
    chat.setReviews([review("first", 5), review("last", 200)])
    expect(chat.reads().parts).toEqual([])
    expect(chat.rows()).toBe(before)
    chat.setReviews([review("first", 5, { state: "done", findings: 2 }), review("last", 200)])
    expect(chat.reads().parts).toEqual(["u0", "a0"])
    expect(chat.rows().find((row) => row._tag === "Review")).toMatchObject({ runID: "first", findings: 2 })
    chat.dispose()
  })
})
