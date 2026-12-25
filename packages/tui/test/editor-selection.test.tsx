import { expect, mock, test } from "bun:test"
import { mkdtemp, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { TuiPluginApi } from "@vectordevai/plugin/tui"
import { createTestRenderer } from "@opentui/core/testing"
import { Effect } from "effect"
import { Global } from "@vectordevai/core/global"
// Loaded with this file, not in the test: compiling the whole app takes seconds, which are not the test's own.
import { run } from "../src/app"
import { createTuiResolvedConfig } from "./fixture/tui-runtime"
import { createEventSource, createFetch, directory, json } from "./fixture/tui-sdk"

const sessionID = "ses_editor"
const session = {
  id: sessionID,
  title: "Editor session",
  slug: "editor",
  projectID: "project",
  directory,
  version: "0.0.0-test",
  time: { created: 0, updated: 0 },
}
const model = {
  id: "coder",
  providerID: "local",
  name: "Coder",
  limit: { context: 100_000, output: 8_000 },
  cost: { input: 0, output: 0, cache: { read: 0, write: 0 } },
  capabilities: { input: { text: true }, output: { text: true }, toolcall: true },
  status: "active",
  variants: {},
  options: {},
  headers: {},
}
const provider = { id: "local", name: "Local", source: "config", env: [], options: {}, models: { coder: model } }

test("a message takes the editor's selection along, but not from a file that holds credentials", async () => {
  const setup = await createTestRenderer({ width: 160, height: 30, useThread: false })
  const core = await import("@opentui/core")
  mock.module("@opentui/core", () => ({ ...core, createCliRenderer: async () => setup.renderer }))
  const folder = await mkdtemp(path.join(tmpdir(), "vector-editor-"))
  await Bun.write(path.join(folder, ".env"), "")
  await symlink(path.join(folder, ".env"), path.join(folder, "notes.txt"))

  const editors = new Set<{ send(text: string): unknown }>()
  const editor = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request, server) => (server.upgrade(request) ? undefined : new Response(null, { status: 400 })),
    websocket: { open: (socket) => void editors.add(socket), message() {} },
  })
  const kept = { ...process.env }
  Object.assign(process.env, { VECTOR_EDITOR_SSE_PORT: String(editor.port), VECTOR_EDITOR_AUTH_TOKEN: "test" })

  const sent: string[] = []
  const calls = createFetch((url) => {
    if (url.pathname === "/session") return json([session])
    if (url.pathname === `/session/${sessionID}`) return json(session)
    if (url.pathname.startsWith(`/session/${sessionID}/`)) return json([])
    if (url.pathname === "/agent")
      return json([{ name: "build", mode: "primary", permission: [], options: {}, model: undefined }])
    if (url.pathname === "/config/providers") return json({ providers: [provider], default: { local: "coder" } })
    if (url.pathname === "/provider")
      return json({ all: [provider], default: { local: "coder" }, connected: ["local"] })
  })
  const send = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    if (request.method === "POST" && /\/session\/[^/]+\/(message|prompt_async)$/.test(new URL(request.url).pathname))
      sent.push(await request.clone().text())
    return calls.fetch(request)
  }

  const started = Promise.withResolvers<TuiPluginApi>()
  const frame = async (wanted: () => boolean) => {
    const deadline = Date.now() + 5_000
    while (!wanted()) {
      if (Date.now() > deadline) throw new Error(`Not reached: ${wanted}\n${setup.captureCharFrame()}`)
      await setup.renderOnce()
      await Bun.sleep(10)
    }
  }

  try {
    const task = Effect.runPromise(
      run({
        url: "http://test",
        directory,
        config: createTuiResolvedConfig({ plugin_enabled: {} }),
        fetch: Object.assign(send, { preconnect: fetch.preconnect }),
        events: createEventSource().source,
        args: { continue: true },
        pluginHost: {
          start: async (input) => {
            input.runtime.setupSlots(input.api)
            started.resolve(input.api)
          },
          dispose: async () => {},
        },
      }).pipe(Effect.provide(Global.layerWith({ state: folder }))),
    )
    const api = await started.promise
    await frame(() => editors.size > 0)

    const select = (filePath: string, text: string) =>
      editors.forEach((socket) =>
        socket.send(
          JSON.stringify({
            jsonrpc: "2.0",
            method: "selection_changed",
            params: { filePath, text, selection: { start: { line: 2, character: 0 }, end: { line: 3, character: 4 } } },
          }),
        ),
      )
    const say = async (words: string) => {
      await setup.mockInput.typeText(words)
      await frame(() => setup.captureCharFrame().includes(words))
      const before = sent.length
      setup.mockInput.pressEnter()
      await frame(() => sent.length > before)
      return sent[before]
    }

    select(path.join(folder, "app.ts"), "const chosen = 1")
    await frame(() => setup.captureCharFrame().includes("app.ts#"))
    expect(setup.captureCharFrame()).not.toContain("not added")
    expect(await say("explain this")).toContain("const chosen = 1")

    for (const name of ["server.pem", ".ENV", "notes.txt"]) {
      select(path.join(folder, name), `chosen in ${name}`)
      await frame(() => setup.captureCharFrame().includes(`${name} not added: may hold secrets`))
      const body = await say(`and ${name.length}`)
      expect(body).toContain(`and ${name.length}`)
      expect(body).not.toContain("chosen in")
      expect(body).not.toContain("editor_context")
    }

    select(path.join(folder, "other.ts"), "const next = 2")
    await frame(() => setup.captureCharFrame().includes("other.ts#"))
    expect(await say("and this")).toContain("const next = 2")

    api.keymap.dispatchCommand("app.exit")
    await task
  } finally {
    for (const name of ["VECTOR_EDITOR_SSE_PORT", "VECTOR_EDITOR_AUTH_TOKEN"])
      if (kept[name] === undefined) delete process.env[name]
      else process.env[name] = kept[name]
    await editor.stop(true)
    if (!setup.renderer.isDestroyed) setup.renderer.destroy()
    mock.restore()
    await rm(folder, { recursive: true, force: true })
  }
})
