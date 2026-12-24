/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import type { TuiPluginApi } from "@vectordevai/plugin/tui"
import type { AssistantMessage, EventSessionSpend, GlobalEvent, Session } from "@vectordevai/sdk/v2"
import type { JSX } from "solid-js"
import { createStore } from "solid-js/store"
import plugin, { spendCapLabel } from "../../src/feature-plugins/sidebar/context"
import { tmpdir } from "../fixture/fixture"
import { createTuiPluginApi } from "../fixture/tui-plugin"
import { directory, json, mount, wait } from "../cli/cmd/tui/sync-fixture"

const warning = RGBA.fromInts(250, 170, 20)
const muted = RGBA.fromInts(90, 90, 90)
const other = RGBA.fromInts(200, 200, 200)

test("spendCapLabel shows spend against the cap only when the run has a dollar cap", () => {
  expect(spendCapLabel({ spentUsd: 0.84, capUsd: 2 })).toBe("$0.84 of $2.00")
  expect(spendCapLabel({ spentUsd: 5.021, capUsd: 5 })).toBe("$5.02 of $5.00")
  expect(spendCapLabel({ spentUsd: 0.84 })).toBeUndefined()
  expect(spendCapLabel({ spentUsd: 0, capUsd: 2 })).toBeUndefined()
  expect(spendCapLabel(undefined)).toBeUndefined()
})

test("the sidebar updates context for a cached zero-output turn without changing session spend", async () => {
  await using tmp = await tmpdir()
  await Bun.write(`${tmp.path}/kv.json`, "{}")
  const previous: AssistantMessage = {
    id: "msg_previous",
    sessionID: "ses_root",
    role: "assistant",
    parentID: "msg_user",
    providerID: "openai",
    modelID: "gpt-test",
    mode: "build",
    agent: "build",
    path: { cwd: "/repo", root: "/repo" },
    time: { created: 1, completed: 2 },
    cost: 0.1,
    tokens: { input: 100, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
  }
  const [state, setState] = createStore({ messages: [previous] })
  const slot: { render?: (ctx: unknown, props: { session_id: string }) => JSX.Element } = {}
  const base = createTuiPluginApi({
    state: {
      session: {
        messages: () => state.messages,
        get: () => ({ id: "ses_root", title: "Context test", cost: 1.25 }) as Session,
      },
    },
  })
  const api = {
    ...base,
    state: {
      ...base.state,
      provider: [{ id: "openai", models: { "gpt-test": { limit: { context: 2000 } } } }],
    },
    slots: {
      register(input: { slots: { sidebar_content: NonNullable<typeof slot.render> } }) {
        slot.render = input.slots.sidebar_content
      },
    },
  } as unknown as TuiPluginApi
  await plugin.tui(api, undefined, undefined as never)
  const { app } = await mount(undefined, tmp.path, undefined, undefined, () =>
    slot.render?.({}, { session_id: "ses_root" }),
  )
  const shows = (text: string) =>
    wait(() => {
      app.renderer.requestRender()
      return app.captureSpans().lines.some((line) => line.spans.some((span) => span.text.includes(text)))
    })
  try {
    await shows("110 tokens")
    await shows("$1.25 spent")
    const cached = {
      ...previous,
      id: "msg_cached",
      tokens: { input: 0, output: 0, reasoning: 500, cache: { read: 1000, write: 0 } },
    }
    setState("messages", [previous, cached])
    await shows("1,000 tokens")
    await shows("50% of context used")
    await shows("$1.25 spent")
    setState("messages", [
      previous,
      cached,
      { ...previous, id: "msg_pending", tokens: { ...previous.tokens, input: 0, output: 0 } },
    ])
    await shows("1,000 tokens")
  } finally {
    app.renderer.destroy()
  }
})

test("the sidebar claims no share of a model that lists no window", async () => {
  await using tmp = await tmpdir()
  await Bun.write(`${tmp.path}/kv.json`, "{}")
  const message: AssistantMessage = {
    id: "msg_reply",
    sessionID: "ses_root",
    role: "assistant",
    parentID: "msg_user",
    providerID: "local",
    modelID: "no-window",
    mode: "build",
    agent: "build",
    path: { cwd: "/repo", root: "/repo" },
    time: { created: 1, completed: 2 },
    cost: 0,
    tokens: { input: 40_000, output: 8, reasoning: 0, cache: { read: 0, write: 0 } },
  }
  const [state, setState] = createStore({ messages: [message] })
  const slot: { render?: (ctx: unknown, props: { session_id: string }) => JSX.Element } = {}
  const base = createTuiPluginApi({
    state: {
      session: {
        messages: () => state.messages,
        get: () => ({ id: "ses_root", title: "Context test", cost: 0 }) as Session,
      },
    },
  })
  const api = {
    ...base,
    state: { ...base.state, provider: [{ id: "local", models: { "no-window": { limit: { context: 0 } } } }] },
    slots: {
      register(input: { slots: { sidebar_content: NonNullable<typeof slot.render> } }) {
        slot.render = input.slots.sidebar_content
      },
    },
  } as unknown as TuiPluginApi
  await plugin.tui(api, undefined, undefined as never)
  const { app } = await mount(undefined, tmp.path, undefined, undefined, () =>
    slot.render?.({}, { session_id: "ses_root" }),
  )
  const text = () => {
    app.renderer.requestRender()
    return app
      .captureSpans()
      .lines.map((line) => line.spans.map((span) => span.text).join(""))
      .join("\n")
  }
  try {
    await wait(() => text().includes("40,008 tokens"))
    expect(text()).not.toContain("% of context used")
    // Nothing sent yet is still nothing used.
    setState("messages", [])
    await wait(() => text().includes("0% of context used"))
  } finally {
    app.renderer.destroy()
  }
})

test("the sidebar shows the engine's reading, which knows about an undo or a compaction", async () => {
  await using tmp = await tmpdir()
  await Bun.write(`${tmp.path}/kv.json`, "{}")
  const message: AssistantMessage = {
    id: "msg_reply",
    sessionID: "ses_root",
    role: "assistant",
    parentID: "msg_user",
    providerID: "openai",
    modelID: "gpt-test",
    mode: "build",
    agent: "build",
    path: { cwd: "/repo", root: "/repo" },
    time: { created: 1, completed: 2 },
    finish: "stop",
    cost: 0.1,
    tokens: { input: 1500, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
  }
  const slot: { render?: (ctx: unknown, props: { session_id: string }) => JSX.Element } = {}
  const base = createTuiPluginApi({
    state: {
      session: {
        messages: () => [message],
        get: () => ({ id: "ses_root", title: "Context test", cost: 1.25 }) as Session,
      },
    },
  })
  const api = {
    ...base,
    state: {
      ...base.state,
      provider: [{ id: "openai", models: { "gpt-test": { limit: { context: 4000 } } } }],
    },
    slots: {
      register(input: { slots: { sidebar_content: NonNullable<typeof slot.render> } }) {
        slot.render = input.slots.sidebar_content
      },
    },
  } as unknown as TuiPluginApi
  await plugin.tui(api, undefined, undefined as never)
  const { app } = await mount(
    (url) => {
      if (url.pathname === "/experimental/capabilities") return json({ sessionContext: true })
      if (url.pathname !== "/session/ses_root/context") return
      return json({
        state: "estimated",
        tokens: 300,
        input: 1500,
        window: 2000,
        free: 1700,
        compact: { auto: false, reserved: 0 },
        groups: [],
        last: { messageID: "msg_reply", providerID: "openai", modelID: "gpt-test", agent: "build", time: 1 },
        codium: false,
      })
    },
    tmp.path,
    undefined,
    undefined,
    () => slot.render?.({}, { session_id: "ses_root" }),
  )
  const shows = (text: string) =>
    wait(() => {
      app.renderer.requestRender()
      return app.captureSpans().lines.some((line) => line.spans.some((span) => span.text.includes(text)))
    })
  try {
    await shows("300 tokens")
    await shows("15% of context used")
  } finally {
    app.renderer.destroy()
  }
})

test("the sidebar keeps the messages' reading of a session the engine did not measure, less what was undone", async () => {
  await using tmp = await tmpdir()
  await Bun.write(`${tmp.path}/kv.json`, "{}")
  const reply = (id: string, input: number): AssistantMessage => ({
    id,
    sessionID: "ses_root",
    role: "assistant",
    parentID: "msg_user",
    providerID: "openai",
    modelID: "gpt-test",
    mode: "build",
    agent: "build",
    path: { cwd: "/repo", root: "/repo" },
    time: { created: 1, completed: 2 },
    finish: "stop",
    cost: 0.1,
    tokens: { input, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
  })
  const session: Session = {
    id: "ses_root",
    slug: "ses_root",
    projectID: "proj_test",
    directory,
    title: "Context test",
    version: "1",
    time: { created: 1, updated: 1 },
  }
  const slot: { render?: (ctx: unknown, props: { session_id: string }) => JSX.Element } = {}
  const base = createTuiPluginApi({
    state: {
      session: { messages: () => [reply("msg_1", 700), reply("msg_2", 1500)], get: () => session },
    },
  })
  const api = {
    ...base,
    state: {
      ...base.state,
      provider: [{ id: "openai", models: { "gpt-test": { limit: { context: 4000 } } } }],
    },
    slots: {
      register(input: { slots: { sidebar_content: NonNullable<typeof slot.render> } }) {
        slot.render = input.slots.sidebar_content
      },
    },
  } as unknown as TuiPluginApi
  await plugin.tui(api, undefined, undefined as never)
  const asked: string[] = []
  const { app, emit, sync } = await mount(
    (url) => {
      if (url.pathname === "/experimental/capabilities") return json({ sessionContext: true })
      if (url.pathname === "/session") return json([session])
      if (url.pathname !== "/session/ses_root/context") return
      asked.push(url.pathname)
      return json({
        state: "empty",
        tokens: 0,
        input: 0,
        compact: { auto: true, reserved: 0 },
        groups: [],
        codium: false,
      })
    },
    tmp.path,
    undefined,
    undefined,
    () => slot.render?.({}, { session_id: "ses_root" }),
  )
  const shows = (text: string) =>
    wait(() => {
      app.renderer.requestRender()
      return app
        .captureSpans()
        .lines.map((line) => line.spans.map((span) => span.text).join(""))
        .some((line) => line.trim() === text)
    })
  const undo = async (messageID: string) => {
    const before = asked.length
    emit({
      directory,
      project: "proj_test",
      payload: {
        id: `evt_${messageID}`,
        type: "session.updated",
        properties: { sessionID: "ses_root", info: { ...session, revert: { messageID } } },
      },
    })
    await wait(() => sync.session.get("ses_root")?.revert?.messageID === messageID && asked.length > before)
  }
  try {
    // The messages alone read the same, so the engine's answer is waited for first.
    await wait(() => asked.length > 0)
    await Bun.sleep(50)
    await shows("1,600 tokens")
    await shows("40% of context used")
    await undo("msg_2")
    await shows("800 tokens")
    await shows("20% of context used")
    await undo("msg_1")
    await shows("0 tokens")
    await shows("0% of context used")
  } finally {
    app.renderer.destroy()
  }
})

test("the sidebar shows the run cap from session.spend and keeps the warning colour for the rest of the run", async () => {
  await using tmp = await tmpdir()
  await Bun.write(`${tmp.path}/kv.json`, "{}")
  const slot: { render?: (ctx: unknown, props: { session_id: string }) => JSX.Element } = {}
  const api = {
    ...createTuiPluginApi({ state: { session: { messages: () => [], get: () => undefined } } }),
    slots: {
      register(input: { slots: { sidebar_content: NonNullable<typeof slot.render> } }) {
        slot.render = input.slots.sidebar_content
      },
    },
    theme: {
      current: new Proxy({}, { get: (_, key) => (key === "warning" ? warning : key === "textMuted" ? muted : other) }),
    },
  } as unknown as TuiPluginApi
  await plugin.tui(api, undefined, undefined as never)
  const { app, emit } = await mount(undefined, tmp.path, undefined, undefined, () =>
    slot.render?.({}, { session_id: "ses_root" }),
  )
  const span = (text: string) =>
    app
      .captureSpans()
      .lines.flatMap((line) => line.spans)
      .find((item) => item.text.includes(text))
  const shows = async (text: string) => {
    await wait(() => {
      app.renderer.requestRender()
      return span(text) !== undefined
    })
    return span(text)!.fg.toInts()
  }
  const report = (id: string, properties: Omit<EventSessionSpend["properties"], "sessionID">): GlobalEvent => ({
    directory,
    project: "proj_test",
    payload: { id, type: "session.spend", properties: { sessionID: "ses_root", ...properties } },
  })
  const priced = { unpricedSteps: 0, costKind: "priced" as const }
  try {
    // With no spend report the panel keeps the plain session cost.
    expect(await shows("$0.00 spent")).toEqual(muted.toInts())

    emit(report("evt_ok", { state: "ok", spentUsd: 0.84, capUsd: 2, steps: 3, ...priced }))
    expect(await shows("$0.84 of $2.00")).toEqual(muted.toInts())

    emit(report("evt_warn", { state: "warn", spentUsd: 1.64, capUsd: 2, steps: 7, ...priced }))
    expect(await shows("$1.64 of $2.00")).toEqual(warning.toInts())

    // The guard reports "warn" once; the next step of the same run reports "ok" and must stay amber.
    emit(report("evt_after_warn", { state: "ok", spentUsd: 1.8, capUsd: 2, steps: 8, ...priced }))
    expect(await shows("$1.80 of $2.00")).toEqual(warning.toInts())

    emit(report("evt_stop", { state: "stopped", reason: "cap", spentUsd: 2.05, capUsd: 2, steps: 9, ...priced }))
    expect(await shows("$2.05 of $2.00")).toEqual(warning.toInts())

    // A new run counts its steps from one again, so it starts without the warning.
    emit(report("evt_next_run", { state: "ok", spentUsd: 0.1, capUsd: 2, steps: 1, ...priced }))
    expect(await shows("$0.10 of $2.00")).toEqual(muted.toInts())

    // A run without a dollar cap falls back to the plain session cost.
    emit(report("evt_no_cap", { state: "ok", spentUsd: 0.2, steps: 2, ...priced }))
    expect(await shows("$0.00 spent")).toEqual(muted.toInts())
  } finally {
    app.renderer.destroy()
  }
})
