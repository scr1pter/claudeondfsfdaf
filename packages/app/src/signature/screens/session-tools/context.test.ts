import { describe, expect, test } from "bun:test"
import type { Message, Part } from "@vectordevai/sdk/v2/client"
import { RECALL } from "@vectordevai/session-ui/knowledge-citations"
import { contextFill, isSummary, sentMessages, wholePercents } from "./context.model"

const text = (tokens: number, rest: Record<string, unknown> = {}) =>
  ({ type: "text", text: "word".repeat(tokens), ...rest }) as Part
// One argument counts as 16 characters, 4 tokens.
const tool = (name: string, tokens: number, time: Record<string, number> = {}) =>
  ({
    type: "tool",
    tool: name,
    state: { status: "completed", input: { one: "" }, output: "word".repeat(tokens - 4), time },
  }) as unknown as Part
const user = (id: string, rest: Record<string, unknown> = {}) => ({ id, role: "user", ...rest }) as Message
const reply = (id: string, rest: Record<string, unknown> = {}) =>
  ({ id, role: "assistant", time: { completed: 1 }, ...rest }) as Message

const fill = (parts: Record<string, Part[]>, total: number, messages = [user("a"), reply("b")]) =>
  Object.fromEntries(contextFill({ messages, parts, total }).map((part) => [part.key, part.tokens]))

describe("contextFill", () => {
  test("sorts what was sent into the board's rows, and the rest is the system prompt and the tools", () => {
    expect(
      fill(
        {
          a: [text(100), text(40, { metadata: { [RECALL]: { ids: [] } } })],
          b: [text(60), tool("read", 200), tool("bash", 100)],
        },
        1_000,
      ),
    ).toEqual({ system: 500, memory: 40, conversation: 160, files: 200, output: 100 })
  })

  test("adds up to the measured total also when the estimate is larger than it", () => {
    const sizes = fill({ a: [text(3_000)], b: [tool("read", 2_000), tool("grep", 1_000)] }, 600)
    expect(Object.values(sizes).reduce((sum, size) => sum + size, 0)).toBe(600)
    expect(sizes).toEqual({ system: 0, memory: 0, conversation: 300, files: 200, output: 100 })
  })

  test("what an estimate that was too high leaves over is not the system's size", () => {
    const check = (size: number) => {
      const sizes = fill({ a: [text(size)], b: [text(size), tool("read", size)] }, 1_000)
      expect(Object.values(sizes).reduce((sum, value) => sum + value, 0)).toBe(1_000)
      return sizes.system
    }
    expect(check(700)).toBe(0)
    expect(check(332)).toBe(0)
    expect(check(300)).toBe(100)
  })

  test("leaves out ignored text and tool results that were cleared", () => {
    expect(
      fill({ a: [text(100), text(400, { ignored: true })], b: [tool("read", 200, { compacted: 5 })] }, 1_000),
    ).toEqual({ system: 900, memory: 0, conversation: 100, files: 0, output: 0 })
  })

  test("counts the request's own system prompt once, with the system", () => {
    expect(fill({ a: [text(100)] }, 300, [user("a", { system: "word".repeat(50) }), reply("b")])).toMatchObject({
      system: 200,
      conversation: 100,
    })
  })
})

describe("sentMessages", () => {
  const compaction = (rest: Record<string, unknown> = {}) => [{ type: "compaction", auto: true, ...rest } as Part]
  const messages = [
    user("1"),
    reply("2"),
    user("3"),
    reply("4"),
    user("5"),
    reply("6", { summary: true, parentID: "5" }),
    user("7"),
    reply("8"),
    user("9"),
  ]
  const ids = (input: { parts?: Record<string, Part[]>; last?: string; older?: boolean; from?: number }) => {
    const sent = sentMessages({
      messages: messages.slice(input.from ?? 0),
      parts: input.parts ?? {},
      last: input.last ?? "8",
      older: input.older ?? false,
    })
    return { ids: sent.messages.map((message) => message.id).join(""), whole: sent.whole }
  }

  test("starts at the last compaction and ends at the measured reply", () => {
    expect(ids({ parts: { 5: compaction() } })).toEqual({ ids: "678", whole: true })
  })

  test("keeps the messages the compaction left as they were", () => {
    expect(ids({ parts: { 5: compaction({ tail_start_id: "3" }) } })).toEqual({ ids: "345678", whole: true })
  })

  test("a reply from before the compaction was not made of its summary", () => {
    expect(ids({ last: "4" })).toEqual({ ids: "1234", whole: true })
  })

  test("says when older messages are not loaded", () => {
    expect(ids({ last: "4", older: true })).toEqual({ ids: "1234", whole: false })
    expect(ids({ parts: { 5: compaction() }, older: true })).toEqual({ ids: "678", whole: true })
    expect(ids({ parts: { 5: compaction({ tail_start_id: "3" }) }, older: true, from: 4 })).toEqual({
      ids: "5678",
      whole: false,
    })
  })
})

test("a compaction that failed or still runs is no summary", () => {
  expect(isSummary(reply("a", { summary: true }))).toBe(true)
  expect(isSummary(reply("a", { summary: true, time: {} }))).toBe(false)
  expect(isSummary(reply("a", { summary: true, error: { name: "MessageAbortedError" } }))).toBe(false)
  expect(isSummary(reply("a"))).toBe(false)
  expect(isSummary(undefined)).toBe(false)
})

describe("wholePercents", () => {
  test("adds up to the total, giving the rest to the largest remainders", () => {
    expect(wholePercents([18_100, 8_000, 29_900, 14_000, 6_000], 200_000, 38)).toEqual([9, 4, 15, 7, 3])
    expect(wholePercents([1, 1, 1], 3, 100)).toEqual([34, 33, 33])
  })

  test("nothing in use is nothing", () => {
    expect(wholePercents([0, 0], 0, 0)).toEqual([0, 0])
  })
})
