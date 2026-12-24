import { expect, test } from "bun:test"
import { Flag } from "@vectordevai/core/flag/flag"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { ServerAuth } from "../../src/server/auth"
import { Server } from "../../src/server/server"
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

type Part = {
  id: string
  messageID: string
  type: string
  tool?: string
  text?: string
  synthetic?: boolean
  metadata?: Record<string, unknown>
  state?: { status: string; metadata?: { plan?: SessionPlan.Plan } }
}
type Message = { info: { id: string; role: string }; parts: Part[] }

const body = (delta: unknown, finish: string) =>
  [
    { id: "x", object: "chat.completion.chunk", choices: [{ index: 0, delta }] },
    { id: "x", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: finish }] },
  ]
    .map((item) => `data: ${JSON.stringify(item)}\n\n`)
    .join("") + "data: [DONE]\n\n"

test("only the owner changes, approves, continues or discards a plan, over every route that can", async () => {
  const seen: { messages: { role: string }[]; tools?: { function: { name: string } }[] }[] = []
  // Saves a plan whenever it is offered plan_write and has not called it yet.
  await using provider = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const input = (await request.json()) as (typeof seen)[number]
      seen.push(input)
      const write =
        input.tools?.some((tool) => tool.function.name === "plan_write") && input.messages.at(-1)?.role !== "tool"
      const plan = JSON.stringify({ title: "A plan", steps: [{ title: "First" }] })
      return new Response(
        write
          ? body(
              {
                tool_calls: [
                  { index: 0, id: "call_1", type: "function", function: { name: "plan_write", arguments: plan } },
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
    config: {
      ...testProviderConfig(`${provider.url.origin}/v1`),
      model: "lmstudio/test-model",
      command: { look: { template: "Look at $ARGUMENTS" } },
    },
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
  try {
    const { id, ...created } = (await (
      await send("POST", "/session", owner, { metadata: { plan: { state: "ready" }, mine: 1 } })
    ).json()) as { id: string; metadata?: unknown }
    expect(created.metadata).toEqual({ mine: 1 })
    const at = `/session/${id}`
    const messages = async () => (await (await send("GET", `${at}/message`, owner)).json()) as Message[]
    const summary = async () =>
      ((await (await send("GET", at, owner)).json()) as { metadata?: { plan?: SessionPlan.Summary } }).metadata?.plan
    const say = (op: unknown, agent = "build") => ({
      agent,
      parts: [{ type: "text", text: "Go", metadata: { [SessionPlan.KEY]: op } }],
    })

    // A guest may ask for a plan.
    expect((await send("POST", `${at}/message`, guest, say({ op: "request" }, "plan"))).status).toBe(200)
    const stored = await messages()
    const asked = stored[0]
    const write = stored.flatMap((message) => message.parts).find((part) => part.tool === "plan_write")
    const plan = write?.state?.metadata?.plan
    if (!write || !plan) throw new Error("The plan was not saved")
    expect(await summary()).toMatchObject({ state: "ready", version: plan.version })

    // The plan's copy made the project's first `.vector` folder. The project was trusted without it and still loads, for
    // this API and the newer one.
    expect(await Bun.file(`${tmp.path}/.vector/plans/.gitignore`).exists()).toBe(true)
    expect((await send("POST", "/instance/dispose", owner)).status).toBe(200)
    for (const route of ["/config", "/api/agent"]) {
      const loaded = await send("GET", route, owner)
      expect([route, loaded.status]).toEqual([route, 200])
      await loaded.text()
    }

    const ops = {
      edit: { op: "edit", base: plan.version, plan: { ...plan, version: "plan_mine" } },
      approve: { op: "approve", version: plan.version, mode: "full" },
      continue: { op: "continue", step: plan.steps[0].id },
      discard: { op: "discard" },
    }
    for (const op of Object.values(ops))
      for (const route of ["message", "prompt_async"]) {
        const refused = await send("POST", `${at}/${route}`, guest, say(op))
        expect([op.op, route, refused.status]).toEqual([op.op, route, 400])
        expect(((await refused.json()) as { message: string }).message).toContain("Only the owner of this conversation")
      }

    // Nothing on the part and message routes makes, changes or takes away a part of the plan.
    const text = asked.parts.find((part) => part.type === "text")
    if (!text) throw new Error("The request has no text")
    const patch = (who: string, part: Part) =>
      send("PATCH", `${at}/message/${part.messageID}/part/${part.id}`, who, part)
    for (const who of [owner, guest]) {
      expect((await patch(who, { ...text, metadata: { [SessionPlan.KEY]: ops.approve } })).status).toBe(400)
      expect((await patch(who, { ...text, metadata: {} })).status).toBe(400)
      expect(
        (await patch(who, { ...write, state: { ...write.state, status: "completed", metadata: {} } })).status,
      ).toBe(400)
      expect((await patch(who, { ...write, id: "prt_made_up" })).status).toBe(400)
    }
    expect((await send("DELETE", `${at}/message/${write.messageID}`, guest)).status).toBe(400)
    expect((await send("DELETE", `${at}/message/${write.messageID}/part/${write.id}`, guest)).status).toBe(400)
    expect(await messages()).toEqual(stored)
    // The words of a request are the sender's to change.
    expect((await patch(owner, { ...text, text: "Go on" })).status).toBe(200)

    // Commands stay closed to a guest. One asks for a plan only when it says so and runs on the plan agent, or when it
    // is sent to the plan agent while a plan is asked for.
    const other = ((await (await send("POST", "/session", owner, {})).json()) as { id: string }).id
    const offered = async (input: Record<string, unknown>, session = id) => {
      seen.length = 0
      const result = await send("POST", `/session/${session}/command`, owner, {
        command: "look",
        arguments: "it",
        ...input,
      })
      expect(result.status).toBe(200)
      return seen.some((request) => request.tools?.some((tool) => tool.function.name === "plan_write"))
    }
    expect(await offered({ agent: "plan", plan: true })).toBe(true)
    expect(await offered({ agent: "plan" })).toBe(true)
    expect(await offered({ agent: "plan" }, other)).toBe(false)
    expect(await offered({}, other)).toBe(false)
    // In Plan mode no command leaves it, whichever agent its sender names.
    const elsewhere = await send("POST", `${at}/command`, owner, {
      command: "look",
      arguments: "it",
      agent: "build",
      plan: true,
    })
    expect(elsewhere.status).toBe(400)
    expect(((await elsewhere.json()) as { message: string }).message).toBe(
      "This command runs on another agent. Leave Plan mode to use it.",
    )

    const closed = await send("POST", `${at}/command`, guest, {
      command: "look",
      arguments: "",
      agent: "plan",
      plan: true,
    })
    expect(closed.status).toBe(403)

    // The newer API's runner knows nothing of plans, so it takes nothing for this conversation while one waits.
    const kept = await messages()
    for (const [route, input] of [
      ["prompt", { prompt: { text: "Go" } }],
      ["prompt", { prompt: { text: "Go" }, resume: false }],
      ["compact", undefined],
    ] as const) {
      const refused = await send("POST", `/api/session/${id}/${route}`, owner, input)
      expect([route, refused.status]).toEqual([route, 403])
      expect(await refused.text()).toContain("This conversation is planning.")
    }
    expect(await messages()).toEqual(kept)

    // The owner may do all of it, on both prompt routes.
    const version = (await summary())?.version
    expect(
      (await send("POST", `${at}/prompt_async`, owner, { ...say({ ...ops.edit, base: version }), noReply: true }))
        .status,
    ).toBe(204)
    for (let wait = 0; wait < 100 && (await summary())?.version !== "plan_mine"; wait++) await Bun.sleep(20)
    expect(await summary()).toMatchObject({ state: "ready", version: "plan_mine" })
    expect((await send("POST", `${at}/message`, owner, say({ ...ops.approve, version: "plan_mine" }))).status).toBe(200)
    expect(await summary()).toMatchObject({ state: "running", version: "plan_mine" })
    // An approval's words, and the plan stored with them, stay what they were.
    const approval = (await messages()).findLast((message) => message.info.role === "user")
    for (const part of approval?.parts ?? []) expect((await patch(owner, { ...part, text: "x" })).status).toBe(400)
    expect((await send("DELETE", `${at}/message/${approval?.info.id}`, owner)).status).toBe(200)
    expect(await summary()).toMatchObject({ state: "ready", version: "plan_mine" })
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
