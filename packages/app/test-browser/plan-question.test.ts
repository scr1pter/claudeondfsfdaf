import { afterAll, expect, mock, test } from "bun:test"
import type { Message, Part } from "@vectordevai/sdk/v2"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"

const reads: string[] = []
const part = (messageID: string, tool: string) =>
  ({ id: `${messageID}-${tool}`, messageID, type: "tool", tool, state: { status: "completed" } }) as Part
const [data, setData] = createStore({
  session: [],
  question: {},
  message: { ses_chat: Array.from({ length: 50 }, (_, index) => ({ id: `msg_${index}` }) as Message) },
  part: Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`msg_${index}`, [part(`msg_${index}`, "read")]])),
})
mock.module("@/signature/flag", () => ({ useSignature: () => () => true }))
mock.module("@/context/sdk", () => ({ useSDK: () => () => ({}) }))
mock.module("@/context/sync", () => ({
  useSync: () => () => ({
    data: {
      session: data.session,
      question: data.question,
      message: data.message,
      get part() {
        reads.push("part")
        return data.part
      },
    },
  }),
}))
const { usePlanQuestion } = await import("@/features/research/use-plan-question")
afterAll(() => {
  mock.restore()
})

test("a chat is looked through for research only when someone asks", () => {
  const root = createRoot((dispose) => ({ dispose, plan: usePlanQuestion(() => "ses_chat") }))
  reads.length = 0
  setData("part", "msg_49", (parts) => [...parts!, part("msg_49", "grep")])
  expect(reads).toEqual([])
  expect(root.plan.researched()).toBe(false)
  setData("part", "msg_49", (parts) => [...parts!, part("msg_49", "research_plan")])
  expect(root.plan.researched()).toBe(true)
  root.dispose()
})
