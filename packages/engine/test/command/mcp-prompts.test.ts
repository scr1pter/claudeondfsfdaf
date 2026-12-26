import { afterEach, expect } from "bun:test"
import { Effect } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Command } from "@/command"
import { MCP } from "@/mcp"
import { disposeAllInstances } from "../fixture/fixture"
import { pollWithTimeout, testEffect } from "../lib/effect"

// The project's command list follows its MCP servers: each server is a real stdio child with one prompt, which the
// command list offers as "<server>:summarize" for as long as the server is connected.

afterEach(disposeAllInstances)

const server = `
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const request = JSON.parse(line)
  if (request.id === undefined) return
  const answers = {
    initialize: () => ({ protocolVersion: request.params.protocolVersion, capabilities: { prompts: {} }, serverInfo: { name: "fixture", version: "1" } }),
    "prompts/list": () => ({ prompts: [{ name: "summarize", description: "Summarize a topic", arguments: [{ name: "topic", required: true }] }] }),
    "prompts/get": () => ({ messages: [{ role: "user", content: { type: "text", text: "Summarize " + request.params.arguments.topic } }] }),
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: answers[request.method]?.() ?? {} }) + "\\n")
})
`

const config = { type: "local" as const, command: ["node", "-e", server], timeout: 5_000 }

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Command.node, MCP.node])))

const prompts = Effect.gen(function* () {
  const command = yield* Command.Service
  return (yield* command.list()).filter((item) => item.source === "mcp").map((item) => item.name)
})

it.instance(
  "a server's prompts are commands while it is connected, from the moment it is added until it is removed",
  () =>
    Effect.gen(function* () {
      const command = yield* Command.Service
      const mcp = yield* MCP.Service
      // The list exists before any server does, as in an open project.
      expect((yield* command.list()).map((item) => item.name)).toContain(Command.Default.INIT)
      expect(yield* prompts).toEqual([])

      yield* mcp.add("echo", config)
      expect(yield* prompts).toEqual(["echo:summarize"])
      const added = yield* command.get("echo:summarize")
      expect(added).toMatchObject({ source: "mcp", description: "Summarize a topic", hints: ["$1"] })
      expect(yield* Effect.promise(async () => added?.template)).toBe("Summarize $1")
      // The rest of the list stays.
      expect((yield* command.list()).map((item) => item.name)).toContain(Command.Default.INIT)

      yield* mcp.disconnect("echo")
      expect(yield* prompts).toEqual([])
      expect(yield* command.get("echo:summarize")).toBeUndefined()

      yield* mcp.connect("echo")
      expect(yield* prompts).toEqual(["echo:summarize"])

      yield* mcp.remove("echo")
      expect(yield* prompts).toEqual([])
    }),
)

it.instance("a server whose connection closes takes its prompts off the list", () =>
  Effect.gen(function* () {
    const mcp = yield* MCP.Service
    yield* mcp.add("echo", config)
    expect(yield* prompts).toEqual(["echo:summarize"])
    const transport = (yield* mcp.clients()).echo?.transport
    if (!transport || !("pid" in transport) || typeof transport.pid !== "number") throw new Error("no server process")
    process.kill(transport.pid)
    yield* pollWithTimeout(
      Effect.map(prompts, (names) => (names.length === 0 ? true : undefined)),
      "the closed server's prompt stayed on the list",
    )
    expect((yield* mcp.status()).echo?.status).toBe("failed")
  }),
)

it.instance("a review session's list has no MCP prompt, whatever servers are connected", () =>
  Effect.gen(function* () {
    const command = yield* Command.Service
    const mcp = yield* MCP.Service
    yield* mcp.add("echo", config)
    expect(yield* prompts).toEqual(["echo:summarize"])
    expect((yield* command.list("vectorscope.review")).filter((item) => item.source === "mcp")).toEqual([])
    expect(yield* command.get("echo:summarize", "vectorscope.review")).toBeUndefined()
  }),
)
