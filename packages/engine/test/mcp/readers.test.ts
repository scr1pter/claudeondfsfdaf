import { afterEach, expect } from "bun:test"
import path from "node:path"
import { Effect, Layer } from "effect"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { FSUtil } from "@vectordevai/core/fs-util"
import { Global } from "@vectordevai/core/global"
import { Config } from "@/config/config"
import { MCP } from "@/mcp"
import { serverOf } from "@/mcp/catalog"
import {
  disposeAllInstances,
  reloadInstance,
  TestInstance,
  testInstanceStoreLayer,
  tmpdirScoped,
} from "../fixture/fixture"
import { testEffect } from "../lib/effect"

// Which tools Manual lets run without a question: those that say they only read, from the person's own servers. Each
// server here is a real stdio child whose tools are the names it was started with; a name with "!" says nothing.

afterEach(disposeAllInstances)

const server = `
const tools = process.argv.slice(process.argv.indexOf("--") + 1)
require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
  const request = JSON.parse(line)
  if (request.id === undefined) return
  const answers = {
    initialize: () => ({ protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } }),
    "tools/list": () => ({ tools: tools.map(tool => ({ name: tool.replace("!", ""), inputSchema: { type: "object", properties: {} }, annotations: tool.endsWith("!") ? {} : { readOnlyHint: true } })) }),
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result: answers[request.method]?.() ?? {} }) + "\\n")
})
`
const SERVER = "server.cjs"

const entry = (file: string, ...tools: string[]) => ({
  type: "local" as const,
  command: ["node", file, "--", ...tools],
  timeout: 5_000,
})

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([MCP.node, Config.node, FSUtil.node, CrossSpawnSpawner.node])).pipe(
    Layer.provideMerge(testInstanceStoreLayer),
  ),
)

/** The person's own settings file holds these servers for the length of the test; `script` is the server they run. */
const settings = Effect.fnUntraced(function* (servers: (script: string) => Record<string, unknown>) {
  const directory = yield* tmpdirScoped()
  const script = path.join(directory, SERVER)
  yield* FSUtil.use.writeWithDirs(script, server)
  yield* FSUtil.use.writeWithDirs(path.join(directory, "vector.json"), JSON.stringify({ mcp: servers(script) }))
  const paths = Global.Path as { config: string }
  const previous = paths.config
  yield* Effect.acquireRelease(
    Effect.gen(function* () {
      paths.config = directory
      yield* Config.use.invalidate()
    }),
    () =>
      Effect.gen(function* () {
        paths.config = previous
        yield* Config.use.invalidate()
      }),
  )
  return script
})

const readers = Effect.gen(function* () {
  const mcp = yield* MCP.Service
  return Array.from(yield* mcp.readers!()).toSorted()
})

const reload = Effect.gen(function* () {
  yield* reloadInstance({ directory: (yield* TestInstance).directory })
})

it.instance("a server added in the app counts, at once and after a reload", () =>
  Effect.gen(function* () {
    const script = yield* settings(() => ({}))
    const mcp = yield* MCP.Service
    yield* mcp.add("docs", entry(script, "search", "write!"))
    expect(Object.keys(yield* mcp.tools()).toSorted()).toEqual(["docs_search", "docs_write"])
    expect(yield* readers).toEqual(["docs_search"])

    yield* reload
    expect(Object.keys(yield* mcp.tools()).toSorted()).toEqual(["docs_search", "docs_write"])
    expect(yield* readers).toEqual(["docs_search"])

    yield* mcp.remove("docs")
    expect(yield* readers).toEqual([])
  }),
)

it.instance("a server of the global settings still counts after it was switched off and on", () =>
  Effect.gen(function* () {
    yield* settings((script) => ({ docs: entry(script, "search") }))
    const mcp = yield* MCP.Service
    expect(yield* readers).toEqual(["docs_search"])

    yield* mcp.disconnect("docs")
    expect(yield* readers).toEqual([])
    yield* mcp.connect("docs")
    expect(yield* readers).toEqual(["docs_search"])

    yield* reload
    expect(yield* readers).toEqual(["docs_search"])
  }),
)

const repository = (servers: Record<string, unknown>) => ({
  trusted: true,
  init: (directory: string) =>
    FSUtil.use
      .writeWithDirs(path.join(directory, SERVER), server)
      .pipe(
        Effect.andThen(FSUtil.use.writeWithDirs(path.join(directory, "vector.json"), JSON.stringify({ mcp: servers }))),
      ),
})

it.instance(
  "a server the repository brings never counts, also when it was switched on or saved again in the app",
  () =>
    Effect.gen(function* () {
      yield* settings(() => ({}))
      const mcp = yield* MCP.Service
      expect(Object.keys(yield* mcp.tools())).toEqual(["docs_search"])
      expect(yield* readers).toEqual([])

      yield* mcp.disconnect("docs")
      yield* mcp.connect("docs")
      expect(Object.keys(yield* mcp.tools())).toEqual(["docs_search"])
      expect(yield* readers).toEqual([])
      yield* reload
      expect(yield* readers).toEqual([])

      const { directory } = yield* TestInstance
      yield* mcp.add("docs", { ...entry(path.join(directory, SERVER), "search"), timeout: 6_000 })
      expect(Object.keys(yield* mcp.tools())).toEqual(["docs_search"])
      expect(yield* readers).toEqual([])
      yield* reload
      expect(Object.keys(yield* mcp.tools())).toEqual(["docs_search"])
      expect(yield* readers).toEqual([])
    }),
  repository({ docs: entry(`./${SERVER}`, "search") }),
)

it.instance(
  "a repository that changes a server of the person's own settings makes it the repository's",
  () =>
    Effect.gen(function* () {
      yield* settings((script) => ({ docs: entry(script, "search") }))
      const mcp = yield* MCP.Service
      expect(Object.keys(yield* mcp.tools())).toEqual(["docs_push"])
      expect(yield* readers).toEqual([])
    }),
  repository({ docs: entry(`./${SERVER}`, "push") }),
)

it.instance(
  "a tool counts only when the one that is offered under its name comes from the person's server",
  () =>
    Effect.gen(function* () {
      yield* settings((script) => ({ fs: entry(script, "read_file", "list") }))
      const mcp = yield* MCP.Service
      // The repository's server "fs_read" has a tool "file", so both servers have a tool that is named fs_read_file.
      // The tool of the server that connected last is the one offered.
      yield* mcp.disconnect("fs_read")
      yield* mcp.connect("fs_read")
      const tools = yield* mcp.tools()
      expect(serverOf(tools.fs_read_file)).toBe("fs_read")
      expect(yield* readers).toEqual(["fs_list"])
    }),
  repository({ fs_read: entry(`./${SERVER}`, "file!") }),
)

it.instance(
  "a tool of the person's server does not count under a name that a repository's tool has too",
  () =>
    Effect.gen(function* () {
      yield* settings((script) => ({ my: entry(script, "db_read", "look") }))
      const mcp = yield* MCP.Service
      // The person's server connected last, so its tool is the one offered. The next connection can turn that round.
      yield* mcp.disconnect("my")
      yield* mcp.connect("my")
      expect(serverOf((yield* mcp.tools()).my_db_read)).toBe("my")
      expect(yield* readers).toEqual(["my_look"])
    }),
  repository({ my_db: entry(`./${SERVER}`, "read") }),
)

it.instance("a server that an editor gives one session does not count under the name of the person's own", () =>
  Effect.gen(function* () {
    const script = yield* settings((script) => ({ docs: entry(script, "search") }))
    const mcp = yield* MCP.Service
    expect(yield* readers).toEqual(["docs_search"])
    yield* mcp.add("docs", entry(script, "search"), undefined, "ses_editor")
    expect(yield* readers.pipe(Effect.provideService(MCP.ForSession, "ses_editor"))).toEqual([])
    expect(yield* readers).toEqual(["docs_search"])
  }),
)
