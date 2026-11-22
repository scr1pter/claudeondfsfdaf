import { describe, expect, test } from "bun:test"
import { createServer } from "node:http"
import path from "node:path"
import { Cause, Effect, Exit } from "effect"
import type { Computer } from "@vectordevai/schema/computer"
import { ComputerTransport } from "@/computer/transport"
import * as HostedActions from "../../../hosted-computer/src/actions"
import { tmpdir } from "../fixture/fixture"

// The engine's computer tool on a cloud computer (item 23): one action is one `POST /v1/computer {v: 1, input}` on
// hostd's Unix socket. hostd here is a fake listening on a socket in the test's own folder; nothing leaves this
// computer.

type Seen = { method?: string; url?: string; body: unknown }

async function fakeHostd(socket: string, answer: (seen: Seen) => { status: number; body: unknown }) {
  const seen: Seen[] = []
  const server = createServer(async (request, response) => {
    let text = ""
    for await (const chunk of request) text += chunk
    const entry = { method: request.method, url: request.url, body: text ? JSON.parse(text) : undefined }
    seen.push(entry)
    const reply = answer(entry)
    const body = JSON.stringify(reply.body)
    response
      .writeHead(reply.status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) })
      .end(body)
  })
  await new Promise<void>((resolve) => server.listen(socket, resolve))
  return { seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) }
}

const failure = async (effect: Effect.Effect<unknown, ComputerTransport.ComputerError>) => {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isSuccess(exit)) throw new Error("expected the action to be refused")
  return Cause.squash(exit.cause) as ComputerTransport.ComputerError
}

// hostd's own refusal of an action, in its own words (packages/hosted-computer/src/actions.ts toStep).
const hostdSays = (step: HostedActions.ToolStep) => {
  try {
    HostedActions.toStep(step, undefined)
    return undefined
  } catch (error) {
    return (error as HostedActions.ActionError).message
  }
}

describe("the computer tool's cloud computer transport", () => {
  test("a computer action reaches hostd's /v1/computer as {v: 1, input}, and its answer comes back as is", async () => {
    await using dir = await tmpdir()
    const socket = path.join(dir.path, "hostd.sock")
    const secure = { ok: false, action: "type", code: "secure_field", message: "A password.", handoff: "credential" }
    const hostd = await fakeHostd(socket, (seen) =>
      (seen.body as { input: { action: string } }).input.action === "type"
        ? { status: 200, body: secure }
        : { status: 200, body: { ok: true, action: "click" } },
    )
    try {
      const click: Computer.ToolInput = { action: "click", x: 10, y: 20 }
      const clicked = await Effect.runPromise(ComputerTransport.hosted({ socket }, click))
      expect(clicked).toEqual({ ok: true, action: "click" })
      const batch: Computer.ToolInput = {
        action: "screenshot",
        actions: [
          { action: "mouse_move", x: 1, y: 2 },
          { action: "wait", seconds: 1 },
        ],
      }
      await Effect.runPromise(ComputerTransport.hosted({ socket }, batch, { format: "webp" }))
      // An action hostd could not carry out is its answer, not a transport failure.
      expect(
        await Effect.runPromise(ComputerTransport.hosted({ socket }, { action: "type", text: "hunter2" })),
      ).toMatchObject({ ok: false, code: "secure_field", handoff: "credential" })
      expect(hostd.seen).toEqual([
        { method: "POST", url: "/v1/computer", body: { v: 1, input: click } },
        { method: "POST", url: "/v1/computer", body: { v: 1, input: batch, format: "webp" } },
        { method: "POST", url: "/v1/computer", body: { v: 1, input: { action: "type", text: "hunter2" } } },
      ])
      expect(ComputerTransport.HOSTED_PROTOCOL).toBe(HostedActions.PROTOCOL)
    } finally {
      await hostd.close()
    }
  })

  test("an action a cloud computer cannot do never reaches the socket, refused in hostd's own words", async () => {
    await using dir = await tmpdir()
    const socket = path.join(dir.path, "hostd.sock")
    const hostd = await fakeHostd(socket, () => ({ status: 200, body: { ok: true, action: "screenshot" } }))
    try {
      expect([...ComputerTransport.HOSTED_UNSUPPORTED]).toEqual([...HostedActions.UNSUPPORTED])
      const refused: { input: Computer.ToolInput; step: HostedActions.ToolStep }[] = [
        { input: { action: "list_apps" }, step: { action: "list_apps" } },
        { input: { action: "open_app", app: "Mail" }, step: { action: "open_app", app: "Mail" } },
        { input: { action: "focus_window", window: "w1" }, step: { action: "focus_window", window: "w1" } },
        { input: { action: "read_ui" }, step: { action: "read_ui" } },
        { input: { action: "click", ref: "ui_1" }, step: { action: "click", ref: "ui_1" } },
        // One unsupported step refuses the whole batch: none of it reaches hostd.
        {
          input: { action: "screenshot", actions: [{ action: "mouse_move", x: 1, y: 1 }, { action: "read_ui" }] },
          step: { action: "read_ui" },
        },
      ]
      for (const item of refused) {
        const error = await failure(ComputerTransport.hosted({ socket }, item.input))
        expect(error.code).toBe("unsupported_action")
        expect(error.message).toBe(hostdSays(item.step)!)
      }
      expect(hostd.seen).toEqual([])
    } finally {
      await hostd.close()
    }
  })

  test("a cloud computer that does not answer is unavailable, and a stopped call says so", async () => {
    await using dir = await tmpdir()
    const missing = path.join(dir.path, "nobody.sock")
    expect((await failure(ComputerTransport.hosted({ socket: missing }, { action: "screenshot" }))).code).toBe(
      "unavailable",
    )
    const socket = path.join(dir.path, "hostd.sock")
    const hostd = await fakeHostd(socket, () => ({ status: 404, body: { ok: false, message: "Not found." } }))
    try {
      expect((await failure(ComputerTransport.hosted({ socket }, { action: "screenshot" }))).code).toBe("unavailable")
      const stopped = new AbortController()
      stopped.abort()
      const options = { signal: stopped.signal }
      const halted = await failure(ComputerTransport.hosted({ socket }, { action: "screenshot" }, options))
      expect(halted.code).toBe("stopped")
      // The 404 reached hostd; the stopped call did not.
      expect(hostd.seen).toHaveLength(1)
    } finally {
      await hostd.close()
    }
  })
})
