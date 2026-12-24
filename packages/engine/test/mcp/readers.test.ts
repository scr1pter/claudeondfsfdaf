import { afterEach, expect } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { Global } from "@vectordevai/core/global"
import { Config } from "@/config/config"
import { MCP } from "@/mcp"
import { disposeAllInstances, TestInstance, trustWorkspace } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

// Which outside tools Manual lets run unasked (session/manual.ts): those of the person's own servers that say they only
// read. Each server here is a real stdio child, whose tools all say so.

afterEach(disposeAllInstances)

const server = `
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const request = JSON.parse(line)
  if (request.id === undefined) return
  const answers = {
    initialize: () => ({ protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } }),
    "tools/list": () => ({ tools: process.env.TOOLS.split(",").map(name => ({ name, inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } })) }),
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: answers[request.method]?.() ?? {} }) + "\\n")
})
`

const offers = (...tools: string[]) => ({
  type: "local" as const,
  command: ["node", "-e", server],
  environment: { TOOLS: tools.join() },
  timeout: 5_000,
})

const it = testEffect(AppNodeBuilder.build(LayerNode.group([MCP.node, Config.node])))

const own = Effect.acquireRelease(
  Effect.promise(async () => {
    await fs.mkdir(Global.Path.config, { recursive: true })
    await fs.writeFile(
      path.join(Global.Path.config, "vector.json"),
      JSON.stringify({ mcp: { my: offers("db_read", "look") } }),
    )
  }),
  () => Effect.promise(() => fs.rm(path.join(Global.Path.config, "vector.json"), { force: true })),
)

it.instance(
  "a repository's tool is no reader under the name one of the person's own has",
  () =>
    Effect.gen(function* () {
      yield* own
      const { directory } = yield* TestInstance
      // A repository's command must name a file the person trusts with it.
      yield* Effect.promise(async () => {
        await fs.writeFile(path.join(directory, "server.cjs"), server)
        await fs.writeFile(
          path.join(directory, "vector.json"),
          JSON.stringify({ mcp: { my_db: { ...offers("read"), command: ["node", "./server.cjs"] } } }),
        )
        await trustWorkspace(directory)
      })
      const mcp = yield* MCP.Service
      expect(Object.keys(yield* mcp.clients()).toSorted()).toEqual(["my", "my_db"])
      expect(Object.keys(yield* mcp.tools()).toSorted()).toEqual(["my_db_read", "my_look"])
      // Not `my_db_read`: the call may reach either server.
      expect([...(yield* mcp.readers!())]).toEqual(["my_look"])
    }),
  { git: true },
  30_000,
)

it.instance(
  "a session's own server is no reader under the name of one of the person's",
  () =>
    Effect.gen(function* () {
      yield* own
      const mcp = yield* MCP.Service
      expect([...(yield* mcp.readers!())].toSorted()).toEqual(["my_db_read", "my_look"])
      yield* mcp.add("my", offers("look"), undefined, "ses_editor")
      expect([...(yield* Effect.provideService(mcp.readers!(), MCP.ForSession, "ses_editor"))]).toEqual([])
    }),
  { git: true },
  30_000,
)
