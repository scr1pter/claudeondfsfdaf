/** @jsxImportSource @opentui/solid */
import { expect, test } from "bun:test"
import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui"
import { testRender, useRenderer } from "@opentui/solid"
import type { MemoryEntry, Message } from "@vectordevai/sdk/v2"
import { createSignal, onCleanup } from "solid-js"
import { mkdir } from "node:fs/promises"
import path from "node:path"
import { tmpdir } from "../fixture/fixture"
import { createTuiResolvedConfig } from "../fixture/tui-runtime"
import { TestTuiContexts } from "../fixture/tui-environment"
import { SDKProvider } from "../../src/context/sdk"
import { KVProvider } from "../../src/context/kv"
import { ThemeProvider } from "../../src/context/theme"
import { TuiConfigProvider } from "../../src/config"
import { VectorKeymapProvider, registerVectorKeymap } from "../../src/keymap"
import { LearnedLine } from "../../src/routes/session/learned"

// The learned line as the session view renders it, with the real keymap and SDK client against an engine that answers
// the memory routes in place of a server. The session's messages, what sync kept from memory.learned, and whether the
// turn is over are the view's inputs.

function entry(id: string, text: string, status: MemoryEntry["status"] = "active"): MemoryEntry {
  return {
    id,
    scope: "personal",
    kind: "preference",
    origin: "agent",
    status,
    pinned: false,
    text,
    paths: [],
    confidence: 0.8,
    uses: 0,
    stale: false,
    related: [],
    createdAt: 1,
    updatedAt: 1,
  }
}

const user = (id: string) => ({ id, role: "user", sessionID: "ses_a" }) as Message
const reply = (id: string, parentID: string) => ({ id, role: "assistant", sessionID: "ses_a", parentID }) as Message

async function mount(input: {
  entries: Record<string, MemoryEntry | number>
  learned: Record<string, string[]>
  messages: Message[]
  idle?: boolean
  fail?: number
}) {
  const tmp = await tmpdir()
  await mkdir(path.join(tmp.path, "state"), { recursive: true })
  await Bun.write(path.join(tmp.path, "state/kv.json"), "{}")
  const changes: { route: string; body: unknown }[] = []
  const failing = { left: input.fail ?? 0 }
  const fetch = (async (source: RequestInfo | URL, init?: RequestInit) => {
    const request = source instanceof Request ? source : new Request(source, init)
    const url = new URL(request.url)
    const id = url.pathname.split("/").at(-1) ?? ""
    if (request.method === "GET" && url.pathname.startsWith("/memory/")) {
      const found = input.entries[id]
      if (typeof found === "number") return Response.json({ message: "refused" }, { status: found })
      return found ? Response.json({ entry: found }) : Response.json({ message: "gone" }, { status: 404 })
    }
    if (request.method === "PATCH" && url.pathname.startsWith("/memory/")) {
      changes.push({ route: url.pathname, body: await request.json() })
      if (failing.left > 0) {
        failing.left -= 1
        return Response.json({ message: "busy" }, { status: 500 })
      }
      const found = input.entries[id]
      return Response.json({ type: "merged", entry: typeof found === "number" ? undefined : found })
    }
    return Response.json({})
  }) as typeof globalThis.fetch
  const [messages, setMessages] = createSignal(input.messages)
  const [idle, setIdle] = createSignal(input.idle ?? true)

  function Harness() {
    const renderer = useRenderer()
    const keymap = createDefaultOpenTuiKeymap(renderer)
    const config = createTuiResolvedConfig({})
    onCleanup(registerVectorKeymap(keymap, renderer, config))
    return (
      <TestTuiContexts
        directory={tmp.path}
        paths={{ home: tmp.path, state: path.join(tmp.path, "state"), worktree: tmp.path }}
      >
        <VectorKeymapProvider keymap={keymap}>
          <TuiConfigProvider config={config}>
            <KVProvider>
              <ThemeProvider mode="dark">
                <SDKProvider url="http://engine.test" fetch={fetch} events={{ subscribe: async () => () => undefined }}>
                  <box>
                    <LearnedLine messages={messages()} learned={input.learned} idle={idle()} />
                    <text>end of view</text>
                  </box>
                </SDKProvider>
              </ThemeProvider>
            </KVProvider>
          </TuiConfigProvider>
        </VectorKeymapProvider>
      </TestTuiContexts>
    )
  }
  const app = await testRender(() => <Harness />, { kittyKeyboard: true, width: 120, height: 20 })
  const frame = async (text: string) => {
    const start = Date.now()
    while (Date.now() - start < 4000) {
      await app.renderOnce()
      if (app.captureCharFrame().includes(text)) return
      await Bun.sleep(10)
    }
    throw new Error(`Frame missing ${text}: ${app.captureCharFrame()}`)
  }
  // Settles the reads in flight, then shows what is on screen.
  const settled = async () => {
    for (const _ of Array.from({ length: 10 })) {
      await app.renderOnce()
      await Bun.sleep(10)
    }
    return app.captureCharFrame()
  }
  const undo = () => {
    app.mockInput.pressKey("x", { ctrl: true })
    app.mockInput.pressKey("z")
  }
  return {
    app,
    frame,
    settled,
    undo,
    changes,
    setMessages,
    setIdle,
    async [Symbol.asyncDispose]() {
      app.renderer.destroy()
      await tmp[Symbol.asyncDispose]()
    },
  }
}

test("after a turn that learned from what was typed, one line says what, and its key takes it back", async () => {
  await using view = await mount({
    entries: { m1: entry("m1", "Use tabs for indentation") },
    learned: { msg_1: ["m1"] },
    messages: [user("msg_1"), reply("msg_2", "msg_1")],
  })
  await view.frame('Learned from what you typed: "Use tabs for indentation"')
  expect(view.app.captureCharFrame()).toContain("ctrl+x z undo")
  view.undo()
  await view.frame("Undone. Vector will not learn it again.")
  expect(view.changes).toEqual([{ route: "/memory/m1", body: { action: "undo" } }])
  // Undone, the key does nothing more.
  view.undo()
  expect(await view.settled()).not.toContain("ctrl+x z")
  expect(view.changes).toHaveLength(1)
})

test("nothing shows while the turn runs", async () => {
  await using view = await mount({
    entries: { m1: entry("m1", "Use tabs for indentation") },
    learned: { msg_1: ["m1"] },
    messages: [user("msg_1")],
    idle: false,
  })
  expect(await view.settled()).not.toContain("Learned")
  view.undo()
  await view.settled()
  expect(view.changes).toEqual([])
  view.setIdle(true)
  await view.frame('Learned from what you typed: "Use tabs for indentation"')
})

const skill = (id: string, status: MemoryEntry["status"], version: number): MemoryEntry => ({
  ...entry(id, "", status),
  kind: "skill",
  skill: {
    key: "green-check",
    name: "learned-green-check",
    description: "Turn a failing check green",
    procedure: "",
    checks: [],
    commands: [],
    version,
    drafter: "rules",
    helpful: 0,
    harmful: 0,
    proven: 0,
    uses: { loads: 0, passes: 0, fails: 0, ignored: 0, reverts: 0 },
    instructionLikeFailure: false,
    fading: false,
  },
})

for (const [status, action, says] of [
  ["proposed", "reject", "Drafted a skill for your review: learned-green-check"],
  ["active", "undo", "Learned a skill: learned-green-check"],
] as const)
  test(`undoing a skill's new version (${status}) does not say Vector will never learn it again`, async () => {
    await using view = await mount({
      entries: { sabc123: skill("sabc123", status, 2) },
      learned: { msg_1: ["sabc123"] },
      messages: [user("msg_1")],
    })
    await view.frame(says)
    view.undo()
    await view.frame("Undone. The version it replaced is back, or Vector will not draft it.")
    expect(view.app.captureCharFrame()).not.toContain("will not learn it again")
    expect(view.changes).toEqual([{ route: "/memory/skills/sabc123", body: { action } }])
  })

test("a plan card's learning and a drafted skill count with the request's, and Undo rejects what waits for review", async () => {
  await using view = await mount({
    entries: {
      m1: entry("m1", "Use tabs"),
      m2: entry("m2", "Prefer short answers", "proposed"),
      sabc123: skill("sabc123", "proposed", 1),
    },
    learned: { msg_1: ["m1", "sabc123"], msg_2: ["m2"] },
    messages: [user("msg_1"), reply("msg_2", "msg_1")],
  })
  await view.frame("Learned 3 things, 2 waiting for your review")
  view.undo()
  await view.frame("Undone. Any skill version it replaced is back, and Vector will not learn the rest again.")
  expect(view.changes.toSorted((a, b) => a.route.localeCompare(b.route))).toEqual([
    { route: "/memory/m1", body: { action: "undo" } },
    { route: "/memory/m2", body: { action: "reject" } },
    { route: "/memory/skills/sabc123", body: { action: "reject" } },
  ])
})

test("a failed Undo says so, and the key tries again", async () => {
  await using view = await mount({
    entries: { m1: entry("m1", "Use tabs") },
    learned: { msg_1: ["m1"] },
    messages: [user("msg_1")],
    fail: 1,
  })
  await view.frame('Learned from what you typed: "Use tabs"')
  view.undo()
  await view.frame("Vector could not undo it.  ctrl+x z try again")
  view.undo()
  await view.frame("Undone. Vector will not learn it again.")
  expect(view.changes).toEqual([
    { route: "/memory/m1", body: { action: "undo" } },
    { route: "/memory/m1", body: { action: "undo" } },
  ])
})

test("the next turn, which learned nothing, has no line", async () => {
  await using view = await mount({
    entries: { m1: entry("m1", "Use tabs") },
    learned: { msg_1: ["m1"] },
    messages: [user("msg_1"), reply("msg_2", "msg_1")],
  })
  await view.frame('Learned from what you typed: "Use tabs"')
  view.setMessages([user("msg_1"), reply("msg_2", "msg_1"), user("msg_3"), reply("msg_4", "msg_3")])
  expect(await view.settled()).not.toContain("Learned")
  view.undo()
  await view.settled()
  expect(view.changes).toEqual([])
})

test("what the owner's memory routes refuse, as for a guest, shows nothing", async () => {
  await using view = await mount({
    entries: { m1: 403 },
    learned: { msg_1: ["m1"] },
    messages: [user("msg_1")],
  })
  const screen = await view.settled()
  expect(screen).toContain("end of view")
  expect(screen).not.toContain("Learned")
})
