import { expect, test } from "bun:test"
import path from "node:path"
import { Flag } from "@vectordevai/core/flag/flag"
import { PermissionMode } from "@vectordevai/schema/permission-mode"
import { ServerAuth } from "../../src/server/auth"
import { Server } from "../../src/server/server"
import { Manual } from "../../src/session/manual"
import { tmpdir } from "../fixture/fixture"
import { testProviderConfig } from "../lib/test-provider"

const keys = [
  "VECTOR_SERVER_USERNAME",
  "VECTOR_SERVER_PASSWORD",
  "VECTOR_SERVER_GUEST_USERNAME",
  "VECTOR_SERVER_GUEST_PASSWORD",
  "VECTOR_SERVER_GUEST_WORKSPACES",
  "VECTOR_SERVER_GUEST_WORKSPACE_DIRECTORIES",
  "VECTOR_DISABLE_DEFAULT_PLUGINS",
] as const

const body = (delta: unknown, finish: string) =>
  [
    { id: "x", object: "chat.completion.chunk", choices: [{ index: 0, delta }] },
    { id: "x", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: finish }] },
  ]
    .map((item) => `data: ${JSON.stringify(item)}\n\n`)
    .join("") + "data: [DONE]\n\n"

const WINDOW = "a".repeat(43)
const OTHER = "b".repeat(43)

test("only the owner's window sets the mode, and a turn anybody starts in Manual asks first", async () => {
  // Runs `touch f` once for every message, whenever it is offered the shell.
  await using provider = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const input = (await request.json()) as {
        messages: { role: string }[]
        tools?: { function: { name: string } }[]
      }
      const run = input.tools?.some((tool) => tool.function.name === "bash") && input.messages.at(-1)?.role !== "tool"
      return new Response(
        run
          ? body(
              {
                tool_calls: [
                  {
                    index: 0,
                    id: "call_1",
                    type: "function",
                    function: { name: "bash", arguments: JSON.stringify({ command: "touch f", description: "Try" }) },
                  },
                ],
              },
              "tool_calls",
            )
          : body({ role: "assistant", content: "done" }, "stop"),
        { headers: { "content-type": "text/event-stream" } },
      )
    },
  })
  await using tmp = await tmpdir({
    git: true,
    trusted: true,
    config: { ...testProviderConfig(`${provider.url.origin}/v1`), model: "lmstudio/test-model" },
  })
  const previousWorkspace = Flag.VECTOR_WORKSPACE_ID
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  Object.assign(process.env, {
    VECTOR_SERVER_USERNAME: "vector",
    VECTOR_SERVER_PASSWORD: "owner-secret",
    VECTOR_SERVER_GUEST_USERNAME: "guest",
    VECTOR_SERVER_GUEST_PASSWORD: "guest-secret",
    VECTOR_SERVER_GUEST_WORKSPACES: "wrk_allowed",
    VECTOR_SERVER_GUEST_WORKSPACE_DIRECTORIES: JSON.stringify({ wrk_allowed: tmp.path }),
    VECTOR_DISABLE_DEFAULT_PLUGINS: "1",
  })
  Flag.VECTOR_WORKSPACE_ID = "wrk_allowed"
  const listener = await Server.listen({ hostname: "127.0.0.1", port: 0 })
  const owner = ServerAuth.header({ username: "vector", password: "owner-secret" }) ?? ""
  const guest = ServerAuth.header({ username: "guest", password: "guest-secret" }) ?? ""
  const send = (method: string, route: string, who: string, input?: unknown) =>
    fetch(new URL(`${route}?directory=${encodeURIComponent(tmp.path)}`, listener.url), {
      method,
      headers: { authorization: who, "content-type": "application/json" },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
      keepalive: false,
    })
  const json = async <T>(response: Promise<Response>) => (await (await response).json()) as T
  const ran = () => Bun.file(path.join(tmp.path, "f")).exists()
  try {
    // What the engine says it can do is for who may use it.
    const able = (who: string) =>
      json<{ permissionMode?: boolean }>(send("GET", "/experimental/capabilities", who)).then(
        (value) => value.permissionMode === true,
      )
    expect([await able(owner), await able(guest)]).toEqual([true, false])

    // A conversation cannot be made in a mode.
    const created = await json<{ id: string; metadata?: Record<string, unknown> }>(
      send("POST", "/session", owner, { metadata: { [PermissionMode.KEY]: { mode: "full", by: "" }, mine: 1 } }),
    )
    expect(created.metadata).toEqual({ mine: 1 })
    const at = `/session/${created.id}`
    const mode = async () =>
      (await json<{ metadata?: Record<string, { mode: string }> }>(send("GET", at, owner))).metadata?.[
        PermissionMode.KEY
      ]?.mode

    expect((await send("POST", `${at}/mode`, guest, { mode: "manual", key: WINDOW })).status).toBe(403)
    expect((await send("POST", `${at}/mode`, owner, { mode: "manual", key: "short" })).status).toBe(400)
    expect(await mode()).toBeUndefined()
    const set = await json<{ id: string; metadata: Record<string, unknown> }>(
      send("POST", `${at}/mode`, owner, { mode: "manual", key: WINDOW }),
    )
    expect(set).toMatchObject({ id: created.id, metadata: { mine: 1, [PermissionMode.KEY]: { mode: "manual" } } })
    expect(JSON.stringify(set)).not.toContain(WINDOW)

    // The server's password alone does not loosen it, on any route.
    const refused = await send("POST", `${at}/mode`, owner, { mode: "full", key: OTHER })
    expect(refused.status).toBe(403)
    expect(((await refused.json()) as { message: string }).message).toBe(Manual.REFUSED)
    expect((await send("POST", `${at}/mode`, guest, { mode: "full", key: WINDOW })).status).toBe(403)
    expect((await send("PATCH", at, owner, { metadata: {} })).status).toBe(200)
    expect(
      (await send("PATCH", at, owner, { metadata: { [PermissionMode.KEY]: { mode: "full", by: "" } } })).status,
    ).toBe(200)
    expect(
      (await send("PATCH", at, owner, { permission: [{ permission: "*", pattern: "*", action: "allow" }] })).status,
    ).toBe(200)
    expect(await mode()).toBe("manual")

    // Every turn asks, whoever starts it and whatever it brings along.
    const say = { agent: "build", parts: [{ type: "text", text: "Create the file f, please" }] }
    for (const [who, input] of [
      [owner, say],
      [owner, { ...say, tools: { bash: true } }],
      [guest, say],
    ] as const) {
      const turn = send("POST", `${at}/message`, who, input)
      const asked = await (async () => {
        for (let wait = 0; wait < 500; wait++) {
          const [request] = await json<{ id: string; permission: string; patterns: string[] }[]>(
            send("GET", "/permission", owner),
          )
          if (request) return request
          await Bun.sleep(20)
        }
      })()
      expect(asked).toMatchObject({ permission: "bash", patterns: ["touch f"] })
      expect(await ran()).toBe(false)
      expect((await send("POST", `/permission/${asked?.id}/reply`, guest, { reply: "once" })).status).toBe(403)
      expect((await send("POST", `/permission/${asked?.id}/reply`, owner, { reply: "reject" })).status).toBe(200)
      expect((await turn).status).toBe(200)
      expect(await ran()).toBe(false)
    }

    expect((await send("POST", `${at}/mode`, owner, { mode: "full", key: WINDOW })).status).toBe(200)
    expect(await mode()).toBe("full")
    expect((await send("POST", `${at}/message`, owner, say)).status).toBe(200)
    expect(await ran()).toBe(true)
  } finally {
    Flag.VECTOR_WORKSPACE_ID = previousWorkspace
    await listener.stop(true)
    for (const key of keys) {
      const value = previous[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}, 60_000)
