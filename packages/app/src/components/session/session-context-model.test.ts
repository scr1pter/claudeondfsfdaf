import { describe, expect, test } from "bun:test"
import type { AssistantMessage, Message, SessionContext } from "@vectordevai/sdk/v2/client"
import { getSessionContext } from "./session-context-metrics"
import {
  compactChoices,
  contextFormat,
  contextRevision,
  contextRows,
  contextWhole,
  describedMessages,
  largeServers,
  measuredContext,
} from "./session-context-model"

const info = (over: Partial<SessionContext> = {}): SessionContext => ({
  state: "measured",
  tokens: 40_000,
  input: 39_000,
  window: 100_000,
  free: 40_000,
  compact: { auto: true, at: 80_000, reserved: 20_000 },
  groups: [
    { key: "system", tokens: 2_000 },
    { key: "tools", tokens: 9_000, tools: 14 },
    {
      key: "mcp",
      tokens: 12_000,
      tools: 41,
      items: [
        { name: "github", tokens: 11_000, tools: 40 },
        { name: "docs", tokens: 1_000, tools: 1 },
      ],
    },
    { key: "files", tokens: 0 },
    { key: "replies", tokens: 15_500 },
    { key: "prompts", tokens: 500 },
    { key: "reply", tokens: 1_000 },
  ],
  codium: false,
  ...over,
})

const assistant = (id: string, input: number, over: Partial<AssistantMessage> = {}): AssistantMessage => ({
  id,
  sessionID: "ses",
  role: "assistant",
  parentID: "msg_user",
  providerID: "acme",
  modelID: "one",
  mode: "build",
  agent: "build",
  path: { cwd: "/repo", root: "/repo" },
  time: { created: 1, completed: 2 },
  finish: "stop",
  cost: 0,
  tokens: { input, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
  ...over,
})

describe("contextRows", () => {
  test("keeps the bar's order, leaves empty parts out and counts the latest reply with the replies", () => {
    const rows = contextRows(info())
    expect(rows.map((row) => row.key)).toEqual(["system", "tools", "mcp", "prompts", "replies"])
    expect(rows.find((row) => row.key === "replies")?.tokens).toBe(16_500)
    expect(rows.reduce((sum, row) => sum + row.tokens, 0)).toBe(40_000)
    expect(rows.find((row) => row.key === "mcp")?.items.map((item) => item.name)).toEqual(["github", "docs"])
  })
})

describe("contextWhole", () => {
  test("is the window, or what is in use when that is more or the window is unknown", () => {
    expect(contextWhole(info())).toBe(100_000)
    expect(contextWhole(info({ tokens: 120_000 }))).toBe(120_000)
    expect(contextWhole(info({ window: undefined }))).toBe(40_000)
  })
})

describe("largeServers", () => {
  test("names a server that takes a tenth of the room before auto-compact", () => {
    expect(largeServers(info()).map((server) => server.name)).toEqual(["github"])
    expect(largeServers(info({ window: 1_000_000, compact: { auto: true, at: 200_000, reserved: 800_000 } }))).toEqual(
      [],
    )
    expect(largeServers(info({ groups: [{ key: "system", tokens: 40_000 }] }))).toEqual([])
    expect(largeServers(info({ state: "empty", tokens: 0, window: undefined, groups: [] }))).toEqual([])
  })
})

describe("measuredContext", () => {
  const providers = [
    { id: "acme", name: "Acme", models: { one: { name: "One", limit: { context: 200_000 } } } },
  ] as unknown as Parameters<typeof getSessionContext>[1]

  test("shows the engine's tokens and window, with the percentage rounded the way the gauge does", () => {
    const reading = getSessionContext([assistant("msg_1", 90_000)], providers)
    expect(measuredContext(reading, undefined)).toBe(reading)
    expect(measuredContext(reading, info({ tokens: 40_499 }))).toMatchObject({
      tokens: 40_499,
      limit: 100_000,
      usage: 40,
      modelLabel: "One",
    })
    expect(measuredContext(reading, info({ window: undefined }))).toMatchObject({ limit: 200_000, usage: 20 })
    expect(measuredContext(undefined, info())).toBeUndefined()
  })

  test("an undone turn is not the latest one", () => {
    const messages: Message[] = [assistant("msg_1", 10), assistant("msg_2", 20)]
    const last = { messageID: "msg_1", providerID: "acme", modelID: "one", agent: "build", time: 1 }
    expect(describedMessages(messages, info({ last })).map((message) => message.id)).toEqual(["msg_1"])
    expect(describedMessages(messages, info())).toBe(messages)
    expect(describedMessages(messages, undefined)).toBe(messages)
  })
})

describe("contextRevision", () => {
  test("moves with a reported step, a finished compaction and an undo, not with a step still streaming", () => {
    const first = [assistant("msg_1", 10)]
    const base = contextRevision(first, undefined)
    const streaming = assistant("msg_2", 0, {
      finish: undefined,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    })
    expect(contextRevision([...first, streaming], undefined)).toBe(base)
    expect(contextRevision([...first, assistant("msg_2", 20)], undefined)).not.toBe(base)
    expect(contextRevision([assistant("msg_1", 10, { finish: "tool-calls" })], undefined)).not.toBe(base)
    expect(contextRevision(first, { messageID: "msg_0" })).not.toBe(base)
  })
})

describe("compactChoices", () => {
  test("offers what fits the window, the default first", () => {
    expect(compactChoices(info())).toEqual([undefined, 64_000])
    expect(compactChoices(info({ window: 1_000_000 }))).toEqual([
      undefined,
      64_000,
      100_000,
      150_000,
      200_000,
      300_000,
      500_000,
      0,
    ])
  })

  test("keeps a value set by hand, and offers nothing when auto-compact is off or the window is unknown", () => {
    expect(compactChoices(info({ compact: { auto: true, at: 70_000, reserved: 30_000, limit: 90_000 } }))).toEqual([
      undefined,
      64_000,
      90_000,
    ])
    expect(compactChoices(info({ compact: { auto: true, at: 80_000, reserved: 0, limit: 0 } }))).toEqual([
      undefined,
      64_000,
      0,
    ])
    expect(compactChoices(info({ compact: { auto: false, reserved: 0 } }))).toEqual([])
    expect(compactChoices(info({ window: undefined }))).toEqual([])
  })
})

describe("contextFormat", () => {
  const format = contextFormat("en-US")
  test("a small share never reads as nothing", () => {
    expect(format.share(0, 100)).toBe("0%")
    expect(format.share(5, 100_000)).toBe("<0.1%")
    expect(format.share(1_240, 100_000)).toBe("1.2%")
    expect(format.share(34_700, 100_000)).toBe("35%")
    expect(format.share(9_960, 100_000)).toBe("10%")
    expect(format.share(5, 0)).toBe("0%")
    expect(format.short(34_700)).toBe("34.7K")
  })
})
