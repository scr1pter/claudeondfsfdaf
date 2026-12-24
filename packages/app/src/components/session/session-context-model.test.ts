import { describe, expect, test } from "bun:test"
import type { AssistantMessage, SessionContext } from "@vectordevai/sdk/v2/client"
import {
  compactChoices,
  contextAgo,
  contextBar,
  contextFormat,
  contextLists,
  contextReading,
  contextRevision,
  contextRows,
  contextWhole,
  measuredContext,
  sharesOnly,
  withKnownWindow,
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
  test("the largest part comes first, empty parts are left out and the latest reply counts with the replies", () => {
    const rows = contextRows(info())
    expect(rows.map((row) => row.key)).toEqual(["replies", "mcp", "tools", "system", "prompts"])
    expect(rows.find((row) => row.key === "replies")?.tokens).toBe(16_500)
    expect(rows.reduce((sum, row) => sum + row.tokens, 0)).toBe(40_000)
    expect(rows.find((row) => row.key === "mcp")?.items.map((item) => item.name)).toEqual(["github", "docs"])
    expect(rows.find((row) => row.key === "mcp")?.tools).toBe(41)
  })
})

describe("contextBar", () => {
  test("follows the list, in its colours, with neighbours of one colour as one segment", () => {
    const rows = contextRows(
      info({
        groups: [
          { key: "tools", tokens: 9_000 },
          { key: "system", tokens: 3_000 },
          { key: "rules", tokens: 2_000 },
          { key: "prompts", tokens: 500 },
          { key: "notes", tokens: 100 },
        ],
      }),
    )
    expect(contextBar(rows)).toEqual([
      { colour: "tools", tokens: 9_000 },
      { colour: "other", tokens: 5_000 },
      { colour: "prompts", tokens: 500 },
      { colour: "other", tokens: 100 },
    ])
  })
})

describe("contextLists", () => {
  test("offers only the parts that have names to list", () => {
    const rows = contextRows(
      info({
        groups: [
          { key: "skills", tokens: 900, items: [{ name: "release", tokens: 700 }] },
          { key: "memory", tokens: 200 },
          { key: "rules", tokens: 100, items: [] },
          { key: "mcp", tokens: 50, tools: 1, items: [{ name: "docs", tokens: 50, tools: 1 }] },
        ],
      }),
    )
    expect(contextLists(rows).map((row) => row.key)).toEqual(["mcp", "skills"])
  })
})

describe("contextWhole", () => {
  test("is the window, or what is in use when that is more or the window is unknown", () => {
    expect(contextWhole(info())).toBe(100_000)
    expect(contextWhole(info({ tokens: 120_000 }))).toBe(120_000)
    expect(contextWhole(info({ window: undefined }))).toBe(40_000)
  })
})

describe("contextReading", () => {
  const providers = [{ id: "acme", name: "Acme", models: { one: { name: "One", limit: { context: 100_000 } } } }]
  const messages = [assistant("msg_1", 10_000), assistant("msg_2", 20_000)]
  const empty = info({ state: "empty", tokens: 0, groups: [], window: undefined, free: undefined })
  const read = (over: Partial<Parameters<typeof contextReading>[0]>) =>
    contextReading({ info: undefined, messages, undone: undefined, providers, ...over })

  test("is the measurement where there is one", () => {
    const last = { messageID: "msg_1", providerID: "acme", modelID: "one", agent: "build", time: 1 }
    expect(read({ info: info({ last }) })).toMatchObject({ tokens: 40_000, usage: 40 })
    expect(read({ info: info({ last }), messages: [] })).toMatchObject({ tokens: 40_000, usage: 40 })
  })

  test("is the messages' while there is none, and for a session the engine did not measure", () => {
    expect(read({})).toMatchObject({ tokens: 20_010, usage: 20 })
    expect(read({ info: empty })).toMatchObject({ tokens: 20_010, usage: 20 })
    expect(read({ info: empty, messages: [] })).toBeUndefined()
  })

  test("leaves out what an undo took back, which is still loaded", () => {
    expect(read({ info: empty, undone: "msg_2" })).toMatchObject({ tokens: 10_010 })
    expect(read({ info: empty, undone: "msg_1" })).toBeUndefined()
  })
})

describe("measuredContext", () => {
  const providers = [
    { id: "acme", name: "Acme", models: { one: { name: "One", limit: { context: 200_000 } } } },
    { id: "vector-plan", name: "Vector Codium", models: {} },
  ]
  const last = { messageID: "msg_1", providerID: "acme", modelID: "one", agent: "build", time: 1 }

  test("shows the engine's tokens and window, with the percentage in whole percent", () => {
    expect(measuredContext(info({ tokens: 40_499, last }), providers)).toEqual({
      providerLabel: "Acme",
      modelLabel: "One",
      limit: 100_000,
      tokens: 40_499,
      usage: 40,
      codium: false,
      message: undefined,
    })
    expect(measuredContext(info({ tokens: 40_500, last }), providers)?.usage).toBe(41)
  })

  // A session opens on its newest messages only, so the reply that was measured is often not loaded. The engine's
  // reading names its model itself, also after an undo, when a later reply is still loaded.
  test("needs nothing but the measurement, and names the model it describes", () => {
    expect(measuredContext(info({ last: { ...last, modelID: "gone" } }), providers)).toMatchObject({
      providerLabel: "Acme",
      modelLabel: "gone",
      usage: 40,
    })
    expect(measuredContext(info({ last: { ...last, providerID: "other" } }), [])).toMatchObject({
      providerLabel: "other",
      tokens: 40_000,
    })
  })

  test("reads as nothing when no request is left, or when who answered it is not known", () => {
    expect(measuredContext(info({ state: "empty", tokens: 0, groups: [] }), providers)).toBeUndefined()
    expect(measuredContext(info({ last: { ...last, providerID: " " } }), providers)).toBeUndefined()
  })

  test("a window the engine does not know is the app's, and without either there is no percentage", () => {
    const unknown = info({ window: undefined, free: undefined, compact: { auto: true, reserved: 0 }, last })
    const known = withKnownWindow(unknown, providers)
    expect(known).toMatchObject({ window: 200_000, free: 160_000 })
    expect(measuredContext(known, providers)).toMatchObject({ limit: 200_000, usage: 20 })
    const codium = { ...unknown, codium: true, last: { ...last, providerID: "vector-plan" } }
    expect(withKnownWindow(codium, providers)).toBe(codium)
    expect(measuredContext(codium, providers)).toMatchObject({ limit: undefined, usage: null, codium: true })
    expect(withKnownWindow(info({ last }), providers).window).toBe(100_000)
  })

  test("a request that does not say who answered it exposes no size", () => {
    for (const providerID of ["", "  ", " vector-plan "]) {
      const unknown = info({ last: { ...last, providerID } })
      expect(measuredContext(unknown, providers)).toBeUndefined()
      expect(sharesOnly(unknown)).toBe(true)
    }
    expect(sharesOnly(info({ last }))).toBe(false)
    expect(sharesOnly(info({ last, codium: true }))).toBe(true)
  })

  test("comes with the reply it describes when that one is loaded, not with a later one an undo took back", () => {
    const messages = [assistant("msg_1", 10), assistant("msg_2", 20)]
    expect(measuredContext(info({ last }), providers, messages)?.message?.id).toBe("msg_1")
    expect(measuredContext(info({ last }), providers, [assistant("msg_2", 20)])?.message).toBeUndefined()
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
  test("a share has one decimal, and a small one never reads as nothing", () => {
    expect(format.share(0, 100)).toBe("0%")
    expect(format.share(5, 100_000)).toBe("<0.1%")
    expect(format.share(1_240, 100_000)).toBe("1.2%")
    expect(format.share(34_700, 100_000)).toBe("34.7%")
    expect(format.share(9_960, 100_000)).toBe("10%")
    expect(format.share(5, 0)).toBe("0%")
    expect(format.tokens(34_700)).toBe("34.7K")
    expect(format.percent(58)).toBe("58%")
  })
})

describe("contextAgo", () => {
  test("counts whole minutes, hours and days, and says nothing for less than a minute", () => {
    const now = 1_700_000_000_000
    const minute = 60_000
    expect(contextAgo("en-US", now - 30_000, now)).toBeUndefined()
    // A clock that runs behind the engine's.
    expect(contextAgo("en-US", now + 5 * minute, now)).toBeUndefined()
    expect(contextAgo("en-US", now - minute, now)).toBe("1 minute ago")
    expect(contextAgo("en-US", now - 28.9 * minute, now)).toBe("28 minutes ago")
    expect(contextAgo("en-US", now - 90 * minute, now)).toBe("1 hour ago")
    expect(contextAgo("en-US", now - 50 * 60 * minute, now)).toBe("2 days ago")
  })
})
