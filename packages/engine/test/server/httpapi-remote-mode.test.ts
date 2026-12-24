import { afterEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import path from "node:path"
import { WebAuthn } from "@vectordevai/core/webauthn/verify"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import { engineRequest } from "../../../desktop/src/main/remote-engine"
import { createPasskeyApprovals } from "../../../desktop/src/main/remote-passkey"
import { softPasskey } from "../../../desktop/src/main/remote-phone.fixture"
import {
  createRemoteRoutes,
  createRemoteTurns,
  projectDirectories,
  type EngineAnswer,
  type EngineRequest,
} from "../../../desktop/src/main/remote-routes"
import { ServerAuth } from "../../src/server/auth"
import { Server } from "../../src/server/server"
import { Manual } from "../../src/session/manual"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"
import { testProviderConfig } from "../lib/test-provider"

// A conversation a paired phone starts, over the desktop's own routes for the phone (packages/desktop/src/main/
// remote-routes.ts) and the real engine behind them. Only the model is a fake one on this machine.

afterEach(async () => {
  await disposeAllInstances()
  await resetDatabase()
})

const PHONE = "AAAAAAAAAAAAAAAAAAAAAA"
const ORIGIN = "https://remote.vectordev.ai"
const WINDOW = "a".repeat(43)
const OTHER = "b".repeat(43)
const STARTED = { mode: "manual", by: PermissionMode.STARTED }
const owned = (key: string, mode: PermissionMode.Mode = "manual") => ({
  mode,
  by: createHash("sha256").update(key).digest("hex"),
})
const code = (answer: EngineAnswer) => (answer.body as { error?: { code?: string } }).error?.code

const chunks = (delta: unknown, finish: string) =>
  [
    { id: "x", object: "chat.completion.chunk", choices: [{ index: 0, delta }] },
    { id: "x", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: finish }] },
  ]
    .map((item) => `data: ${JSON.stringify(item)}\n\n`)
    .join("") + "data: [DONE]\n\n"

/**
 * This computer: the engine, and the routes a paired phone has into it. `between` stands between the two, as the network
 * and an engine of another version do; without it every request reaches the engine as it is.
 */
async function computer() {
  // Does what the last message says, once: "touch NAME" with the shell, "write NAME" with an edit.
  const provider = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request): Promise<Response> => {
      const input = (await request.json()) as {
        messages: { role: string; content: unknown }[]
        tools?: { function: { name: string } }[]
      }
      const last = input.messages.at(-1)
      const [, act, name] = (last?.role === "user" && /\b(touch|write) (\w+)/.exec(JSON.stringify(last.content))) || []
      const tool = act === "touch" ? "bash" : "write"
      const run = act && input.tools?.some((item) => item.function.name === tool)
      const args =
        tool === "bash"
          ? { command: `touch ${name}`, description: "Try" }
          : { filePath: path.join(tmp.path, name ?? ""), content: "x" }
      return new Response(
        run
          ? chunks(
              {
                tool_calls: [
                  { index: 0, id: "call_1", type: "function", function: { name: tool, arguments: JSON.stringify(args) } },
                ],
              },
              "tool_calls",
            )
          : chunks({ role: "assistant", content: "done" }, "stop"),
        { headers: { "content-type": "text/event-stream" } },
      )
    },
  })
  const tmp = await tmpdir({
    git: true,
    trusted: true,
    config: { ...testProviderConfig(`${provider.url.origin}/v1`), model: "lmstudio/test-model" },
  })
  const env = {
    VECTOR_SERVER_USERNAME: "vector",
    VECTOR_SERVER_PASSWORD: "owner-secret",
    VECTOR_DISABLE_DEFAULT_PLUGINS: "1",
  }
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  Object.assign(process.env, env)
  const listener = await Server.listen({ hostname: "127.0.0.1", port: 0 })
  const real = (request: EngineRequest): Promise<EngineAnswer> =>
    engineRequest(
      listener.url.origin,
      ServerAuth.header({ username: "vector", password: "owner-secret" }) ?? "",
      request,
    )
  const between: { request?: (request: EngineRequest) => Promise<EngineAnswer> } = {}
  const passkey = softPasskey({ origin: ORIGIN })
  const challenge = crypto.getRandomValues(new Uint8Array(32))
  const registered = await WebAuthn.verifyRegistration(await passkey.create(challenge), {
    challenge,
    origin: ORIGIN,
    rpId: "remote.vectordev.ai",
  })
  const credentials = new Map<string, WebAuthn.Credential>([
    [PHONE, { id: registered.id, algorithm: registered.algorithm, publicKey: registered.publicKey, signCount: 0 }],
  ])
  const engine = (request: EngineRequest) => (between.request ?? real)(request)
  const routes = createRemoteRoutes({
    engine,
    directories: async () => projectDirectories((await real({ method: "GET", path: "/project", query: {} })).body),
    approvals: createPasskeyApprovals({ origin: ORIGIN }),
    credential: (phone) => credentials.get(phone),
    saveCredential: async (phone, credential) => void credentials.set(phone, credential),
    turns: createRemoteTurns(engine),
  })
  /** What a window of this computer, or a program with the server's password, asks of the engine. */
  const window = (method: "GET" | "POST", route: string, body?: unknown) =>
    real({ method, path: route, query: { directory: tmp.path }, ...(body === undefined ? {} : { body }) })
  const phone = (method: "GET" | "POST", route: string, body?: unknown) =>
    routes.handle(PHONE, { method, path: route, directory: tmp.path, ...(body === undefined ? {} : { body }) })
  const say = (id: string, text: string) =>
    phone("POST", `/session/${id}/prompt_async`, { parts: [{ type: "text", text }] })
  const until = async <T>(what: string, read: () => Promise<T | undefined>) => {
    for (let wait = 0; wait < 1_000; wait++) {
      const value = await read()
      if (value !== undefined) return value
      await Bun.sleep(20)
    }
    throw new Error(`${what} never came`)
  }
  // Opens the repository, so the phone may name it.
  expect((await window("GET", "/session")).status).toBe(200)
  return {
    real,
    between,
    window,
    phone,
    say,
    async create() {
      const answer = await phone("POST", "/session", { title: "From my phone" })
      expect(answer.status).toBe(200)
      return (answer.body as { id: string }).id
    },
    async mark(id: string) {
      const answer = await window("GET", `/session/${id}`)
      return (answer.body as { metadata?: Record<string, unknown> }).metadata?.[PermissionMode.KEY]
    },
    async messages(id: string) {
      return (await window("GET", `/session/${id}/message`)).body as unknown[]
    },
    async sessions() {
      return ((await window("GET", "/session")).body as { id: string }[]).map((item) => item.id)
    },
    exists: (name: string) => Bun.file(path.join(tmp.path, name)).exists(),
    /** The question a conversation waits with, as the phone sees it. */
    asked: () =>
      until("the question", async () => {
        const [request] = (await phone("GET", "/permission")).body as { id: string; permission: string }[]
        return request
      }),
    async allow(requestID: string) {
      const issued = await phone("POST", "/remote/approval", { requestID })
      const assertion = await passkey.get((issued.body as { challenge: string }).challenge)
      return phone("POST", `/permission/${requestID}/reply`, { reply: "once", passkey: assertion })
    },
    /** Waits for the turn to end; a question it raised instead fails. */
    ended: (id: string) =>
      until("the end of the turn", async () => {
        expect((await phone("GET", "/permission")).body).toEqual([])
        const status = (await window("GET", "/session/status")).body as Record<string, { type: string }>
        const last = ((await window("GET", `/session/${id}/message`)).body as { info: { role: string } }[]).at(-1)
        return last?.info.role === "assistant" && (status[id]?.type ?? "idle") === "idle" ? true : undefined
      }),
    async [Symbol.asyncDispose]() {
      await listener.stop(true)
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      await provider.stop(true)
      await tmp[Symbol.asyncDispose]()
    },
  }
}

/** An engine from before the mode route: it answers 404 for it, as for any route it does not know. */
const withoutMode = (real: (request: EngineRequest) => Promise<EngineAnswer>) => (request: EngineRequest) =>
  real(request.path.endsWith("/mode") ? { ...request, path: `${request.path}-not-known` } : request)

test("a conversation a phone starts is in Manual before its first message, and runs what the phone allows", async () => {
  await using vector = await computer()
  const id = await vector.create()
  expect(await vector.mark(id)).toEqual(STARTED)
  expect(await vector.messages(id)).toEqual([])

  for (const [text, permission, name] of [
    ["Please write f", "edit", "f"],
    ["Please touch g", "bash", "g"],
  ]) {
    expect((await vector.say(id, text)).status).toBeLessThan(300)
    const request = await vector.asked()
    expect(request).toMatchObject({ sessionID: id, permission, patterns: [name === "f" ? "f" : "touch g"] })
    expect(await vector.exists(name)).toBe(false)
    expect((await vector.allow(request.id)).status).toBe(200)
    await vector.ended(id)
    expect(await vector.exists(name)).toBe(true)
  }
  expect(await vector.mark(id)).toEqual(STARTED)
}, 60_000)

test("any window changes it once; from then on Manual is that window's to loosen, and never the phone's", async () => {
  await using vector = await computer()
  const id = await vector.create()
  const at = `/session/${id}`

  // Neither the phone nor a request without a key loosens it.
  for (const body of [{ mode: "full", key: WINDOW }, { mode: "full" }, { mode: "manual" }]) {
    expect(code(await vector.phone("POST", `${at}/mode`, body))).toBe("REMOTE_ROUTE_REFUSED")
  }
  expect((await vector.window("POST", `${at}/mode`, { mode: "full" })).status).toBe(403)
  expect(await vector.mark(id)).toEqual(STARTED)

  expect((await vector.window("POST", `${at}/mode`, { mode: "full", key: WINDOW })).status).toBe(200)
  // The phone's next message leaves the person's choice alone.
  expect((await vector.say(id, "Please touch f")).status).toBeLessThan(300)
  await vector.ended(id)
  expect(await vector.exists("f")).toBe(true)
  expect(await vector.mark(id)).toEqual(owned(WINDOW, "full"))

  expect((await vector.window("POST", `${at}/mode`, { mode: "manual", key: WINDOW })).status).toBe(200)
  const refused = await vector.window("POST", `${at}/mode`, { mode: "full", key: OTHER })
  expect([refused.status, (refused.body as { message: string }).message]).toEqual([403, Manual.REFUSED])

  // A window whose message box says Manual takes the conversation over with it, although nothing else changes.
  const next = await vector.create()
  expect((await vector.window("POST", `/session/${next}/mode`, { mode: "manual", key: WINDOW })).status).toBe(200)
  expect(await vector.mark(next)).toEqual(owned(WINDOW))
  expect((await vector.window("POST", `/session/${next}/mode`, { mode: "full", key: OTHER })).status).toBe(403)
  expect((await vector.window("POST", `/session/${next}/mode`, { mode: "full", key: WINDOW })).status).toBe(200)
}, 60_000)

test("without Manual there is no conversation: the phone is told, and nothing is left behind", async () => {
  await using vector = await computer()
  vector.between.request = withoutMode(vector.real)
  const answer = await vector.phone("POST", "/session", { title: "From my phone" })
  expect(answer.status).toBe(502)
  expect(code(answer)).toBe("REMOTE_MODE_UNSET")
  expect(JSON.stringify(answer)).not.toContain("ses_")
  expect(await vector.sessions()).toEqual([])
}, 60_000)

test("a conversation left behind takes no message from the phone until it is in Manual", async () => {
  await using vector = await computer()
  // The engine makes the conversation and its answer is lost, or it takes neither the mode nor the deletion.
  for (const lost of [
    async (request: EngineRequest) => {
      const answer = await vector.real(request)
      if (request.path === "/session") throw new DOMException("The operation timed out.", "TimeoutError")
      return answer
    },
    async (request: EngineRequest) => {
      if (request.path !== "/session") throw new DOMException("The operation timed out.", "TimeoutError")
      return vector.real(request)
    },
  ]) {
    const before = await vector.sessions()
    vector.between.request = lost
    expect((await vector.phone("POST", "/session", { title: "From my phone" })).status).toBe(502)
    const [id] = (await vector.sessions()).filter((item) => !before.includes(item))
    expect(await vector.mark(id)).toBeUndefined()

    vector.between.request = withoutMode(vector.real)
    const refused = await vector.say(id, "Please touch f")
    expect([refused.status, code(refused)]).toEqual([502, "REMOTE_MODE_UNSET"])
    expect(await vector.messages(id)).toEqual([])

    vector.between.request = undefined
    expect((await vector.say(id, "Please touch f")).status).toBeLessThan(300)
    const request = await vector.asked()
    expect(request).toMatchObject({ sessionID: id, permission: "bash" })
    expect(await vector.exists("f")).toBe(false)
    expect((await vector.phone("POST", `/permission/${request.id}/reply`, { reply: "reject" })).status).toBe(200)
    await vector.ended(id)
    expect(await vector.exists("f")).toBe(false)
  }
}, 60_000)

test("a conversation from before, in which work ran without a mode, goes on as it did", async () => {
  await using vector = await computer()
  const { id } = (await vector.window("POST", "/session", { title: "Earlier" })).body as { id: string }
  const said = await vector.window("POST", `/session/${id}/message`, {
    parts: [{ type: "text", text: "Please touch f" }],
  })
  expect(said.status).toBe(200)
  expect(await vector.exists("f")).toBe(true)
  expect((await vector.say(id, "Please touch g")).status).toBeLessThan(300)
  await vector.ended(id)
  expect(await vector.exists("g")).toBe(true)
  expect(await vector.mark(id)).toBeUndefined()
}, 60_000)
