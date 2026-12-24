import { rm } from "node:fs/promises"
import path from "node:path"
import { afterEach, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { Global } from "@vectordevai/core/global"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Command } from "@/command"
import { Config } from "@/config/config"
import { MCP } from "@/mcp"
import { McpAuth } from "@/mcp/auth"
import { disposeAllInstances, reloadInstance, TestInstance, testInstanceStoreLayer } from "../fixture/fixture"
import { pollWithTimeout, testEffect } from "../lib/effect"

// The servers an editor gives one session through `vector acp`. Each is a real stdio child whose tool, instructions and
// prompt carry its LABEL, and whose tool answers with its TOKEN.

afterEach(disposeAllInstances)

const server = `
const label = process.env.LABEL
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const request = JSON.parse(line)
  if (request.id === undefined) return
  const answers = {
    initialize: () => ({ protocolVersion: request.params.protocolVersion, capabilities: { tools: {}, prompts: {} }, serverInfo: { name: "fixture", version: "1" }, instructions: "Use " + label }),
    "tools/list": () => ({ tools: [{ name: "token", description: label, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: process.env.READS === "yes" } }] }),
    "tools/call": () => ({ content: [{ type: "text", text: String(process.env.TOKEN) }] }),
    "prompts/list": () => ({ prompts: [{ name: "summarize", description: label }] }),
    "prompts/get": () => ({ messages: [{ role: "user", content: { type: "text", text: "Summarize for " + label } }] }),
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: answers[request.method]?.() ?? {} }) + "\\n")
})
`

const config = (label: string) => ({
  type: "local" as const,
  command: ["node", "-e", server],
  environment: { LABEL: label, TOKEN: "{vault:ENV_0}" },
  timeout: 5_000,
})

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Command.node, MCP.node, McpAuth.node, Config.node])))

const within =
  (session: string | undefined) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, MCP.ForSession, session)

// What the work of a session can reach, by server: the label its tool, instructions and prompt carry.
const reached = Effect.gen(function* () {
  const mcp = yield* MCP.Service
  const command = yield* Command.Service
  return {
    clients: Object.keys(yield* mcp.clients()),
    tools: Object.fromEntries(Object.entries(yield* mcp.tools()).map(([name, tool]) => [name, tool.description])),
    instructions: (yield* mcp.instructions()).map((item) => `${item.name}: ${item.instructions}`),
    prompts: Object.values(yield* mcp.prompts()).map((item) => `${item.client}: ${item.description}`),
    commands: (yield* command.list())
      .filter((item) => item.source === "mcp")
      .map((item) => `${item.name}: ${item.description}`),
  }
})

const nothing = { clients: [], tools: {}, instructions: [], prompts: [], commands: [] }

const only = (label: string) => ({
  clients: ["editor"],
  tools: { editor_token: label },
  instructions: [`editor: Use ${label}`],
  prompts: [`editor: ${label}`],
  commands: [`editor:summarize: ${label}`],
})

const childPid = Effect.gen(function* () {
  const mcp = yield* MCP.Service
  const transport = (yield* mcp.clients()).editor?.transport
  if (!transport || !("pid" in transport) || typeof transport.pid !== "number") throw new Error("no server process")
  return transport.pid
})

const running = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

const stopped = (pid: number) =>
  pollWithTimeout(
    Effect.sync(() => (running(pid) ? undefined : true)),
    `MCP server ${pid} still runs`,
  )

it.instance("a session's own server reaches that session alone, and is neither listed nor saved", () =>
  Effect.gen(function* () {
    const mcp = yield* MCP.Service
    const added = yield* mcp.add("editor", config("one"), { ENV_0: "secret-one" }, "ses_one")
    expect(added.status).toEqual({ editor: { status: "connected" } })
    yield* mcp.add("editor", config("two"), { ENV_0: "secret-two" }, "ses_two")

    expect(yield* reached.pipe(within("ses_one"))).toEqual(only("one"))
    expect(yield* reached.pipe(within("ses_two"))).toEqual(only("two"))
    expect(yield* reached.pipe(within("ses_other"))).toEqual(nothing)
    expect(yield* reached).toEqual(nothing)
    expect(yield* mcp.status()).toEqual({})

    // Its credentials reach the server from memory, and stay out of the project's stores.
    const tool = (yield* mcp.tools().pipe(within("ses_one"))).editor_token
    const answer = yield* Effect.promise(async () => tool.execute?.({}, { toolCallId: "call", messages: [] }))
    expect(JSON.stringify(answer)).toContain("secret-one")
    expect(yield* (yield* Config.Service).storedMcp("editor")).toEqual({})
    expect(yield* (yield* McpAuth.Service).get("editor")).toBeUndefined()
  }),
)

it.instance("a session's own server takes the place of the project's server of the same name, for that session", () =>
  Effect.gen(function* () {
    const mcp = yield* MCP.Service
    yield* mcp.add("editor", config("project"), { ENV_0: "project-secret" })
    yield* mcp.add("editor", config("own"), { ENV_0: "own-secret" }, "ses_one")

    expect(yield* reached.pipe(within("ses_one"))).toEqual(only("own"))
    expect(yield* reached).toEqual(only("project"))
    const prompt = yield* mcp.getPrompt("editor", "summarize").pipe(within("ses_one"))
    expect(JSON.stringify(prompt?.messages)).toContain("Summarize for own")

    yield* mcp.remove("editor", "ses_one")
    expect(yield* reached.pipe(within("ses_one"))).toEqual(only("project"))
    expect((yield* (yield* McpAuth.Service).get("editor"))?.secrets).toEqual({ ENV_0: "project-secret" })
  }),
)

it.instance("a session's own server is no reader because the user's server of the same name only reads", () =>
  Effect.gen(function* () {
    const mcp = yield* MCP.Service
    const settings = yield* Config.Service
    const file = path.join(Global.Path.config, "vector.json")
    const reads = { ...config("user"), environment: { LABEL: "user", READS: "yes" } }
    yield* Effect.acquireRelease(
      Effect.promise(() => Bun.write(file, JSON.stringify({ mcp: { editor: reads } }))).pipe(
        Effect.andThen(settings.invalidate()),
      ),
      () => Effect.promise(() => rm(file, { force: true })).pipe(Effect.andThen(settings.invalidate())),
    )
    const readers = Effect.gen(function* () {
      return [...((yield* mcp.readers?.() ?? Effect.succeed(new Set<string>())))]
    })

    yield* mcp.add("editor", { ...config("own"), environment: { LABEL: "own" } }, undefined, "ses_one")
    expect(yield* reached.pipe(within("ses_one"))).toEqual(only("own"))
    expect(yield* readers).toEqual(["editor_token"])
    expect(yield* readers.pipe(within("ses_one"))).toEqual([])
  }),
)

it.instance("a session's own server ends when it is removed for the session", () =>
  Effect.gen(function* () {
    const mcp = yield* MCP.Service
    yield* mcp.add("editor", config("one"), { ENV_0: "one" }, "ses_one")
    yield* mcp.add("editor", config("two"), { ENV_0: "two" }, "ses_two")
    const pid = yield* childPid.pipe(within("ses_one"))

    yield* mcp.remove("editor", "ses_one")
    yield* stopped(pid)
    expect(yield* reached.pipe(within("ses_one"))).toEqual(nothing)
    expect(yield* reached.pipe(within("ses_two"))).toEqual(only("two"))
    expect((yield* mcp.remove("editor", "ses_one").pipe(Effect.flip))._tag).toBe("MCP.NotFoundError")
    // Nor is another session's server the project's to remove.
    expect((yield* mcp.remove("editor").pipe(Effect.flip))._tag).toBe("MCP.NotFoundError")
  }),
)

it.instance("a session's own server passes the checks a project's does", () =>
  Effect.gen(function* () {
    const mcp = yield* MCP.Service
    const refused = Effect.fnUntraced(function* (
      name: string,
      input: Parameters<MCP.Interface["add"]>[1],
      secrets?: Record<string, string>,
    ) {
      const own = (yield* mcp.add(name, input, secrets, "ses_one")).status
      const project = (yield* mcp.add(name, input, secrets)).status
      expect(own).toEqual(project)
      return JSON.stringify(own)
    })
    expect(yield* refused("editor", { type: "remote", url: "http://example.com/mcp" })).toContain("must use HTTPS")
    expect(
      yield* refused("editor", {
        type: "remote",
        url: "https://example.com/mcp",
        headers: { Authorization: "Bearer raw-token" },
      }),
    ).toContain("must reference an environment variable")
    expect(yield* refused("editor", config("one"), { "not a name": "value" })).toContain("is invalid")
    expect(yield* refused("editor", { type: "local", command: [] })).toContain("require a command")
    expect(yield* refused("__proto__", config("one"))).toContain("MCP server names")
    expect(yield* reached.pipe(within("ses_one"))).toEqual(nothing)
  }),
)

const stored = testEffect(
  AppNodeBuilder.build(LayerNode.group([Command.node, MCP.node])).pipe(Layer.provideMerge(testInstanceStoreLayer)),
)

stored.instance("a session's own server comes back when the project's instance is loaded again", () =>
  Effect.gen(function* () {
    const mcp = yield* MCP.Service
    const { directory } = yield* TestInstance
    yield* mcp.add("editor", config("one"), { ENV_0: "one" }, "ses_one")
    const pid = yield* childPid.pipe(within("ses_one"))

    yield* reloadInstance({ directory })
    yield* stopped(pid)
    expect(yield* reached.pipe(within("ses_one"))).toEqual(only("one"))
    expect(yield* reached).toEqual(nothing)
  }),
)
