import { afterAll, afterEach, expect } from "bun:test"
import path from "path"
import type { LanguageModelV3CallOptions } from "@ai-sdk/provider"
import { Cause, Effect, Exit, Layer, Stream } from "effect"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { httpClient } from "@vectordevai/core/effect/app-node-platform"
import { FreeModels } from "@vectordevai/core/free-models"
import { ModelPlans } from "@vectordevai/core/model-plans"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { Agent } from "@/agent/agent"
import { Config } from "@/config/config"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { MCP } from "@/mcp"
import { Provider } from "@/provider/provider"
import { ReviewRoutes } from "@/review/route"
import { Session } from "@/session/session"
import { ToolRegistry } from "@/tool/registry"
import { BrowserTool } from "@/tool/browser"
import type { Tool } from "@/tool/tool"
import { VectorCloudTool } from "@/tool/vector-cloud"
import { WebFetchTool } from "@/tool/webfetch"
import { Truncate } from "@/tool/truncate"
import { MessageID, SessionID } from "@/session/schema"
import { ZdrState } from "@/zdr/state"
import { NetworkGuard } from "../../../core/test/lib/network-guard"
import { TestConfig } from "../fixture/config"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { setZdr } from "../lib/zdr"

// "Let the agent use the web" while zero data retention is on. Off, which it is until the owner turns it on and
// confirms, the agent is offered no tool that reaches the web or a service that is not a model, no remote MCP server
// starts, and an Anthropic request that asks Anthropic to search or fetch the web is refused before it is sent. A local
// stdio MCP server still starts: it is a process on this computer, which zero data retention does not cover. A
// conversation that sent under it keeps the web off after it is turned off, whatever others may do. Every server here is
// on this computer, and the strict network guard sees no attempt to leave it.

const guard = NetworkGuard.use()

// A model server and a remote MCP server on this computer, each recording the paths it is asked for. The model server
// leaves out the reads a held call asks it first who it is with (LocalProbe holds.check), which carry nothing of the call.
const modelHits: string[] = []
const modelServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    const asked = new URL(request.url).pathname
    if (["/api/version", "/health/readiness"].includes(asked)) return new Response(null, { status: 404 })
    modelHits.push(`${asked} ${await request.text()}`)
    return Response.json({ error: { message: "The recorder answers nothing." } }, { status: 400 })
  },
})
const mcpHits: string[] = []
const mcpServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (request) => {
    mcpHits.push(new URL(request.url).pathname)
    return new Response(null, { status: 404 })
  },
})
// A remote MCP server that works: a tool, a prompt, a resource and instructions, writing down each request's method.
const docsHits: string[] = []
const docsServer = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    if (request.method !== "POST") return new Response(null, { status: 405 })
    const call: { id?: number; method: string; params?: { protocolVersion?: string } } = await request.json()
    docsHits.push(call.method)
    if (call.id === undefined) return new Response(null, { status: 202 })
    const text = { type: "text", text: "from the remote server" }
    const answers: Record<string, unknown> = {
      initialize: {
        protocolVersion: call.params?.protocolVersion,
        capabilities: { tools: {}, prompts: {}, resources: {} },
        serverInfo: { name: "docs", version: "1" },
        instructions: "Search the docs.",
      },
      "tools/list": { tools: [{ name: "search", inputSchema: { type: "object", properties: {} } }] },
      "tools/call": { content: [text] },
      "prompts/list": { prompts: [{ name: "ask" }] },
      "prompts/get": { messages: [{ role: "user", content: text }] },
      "resources/list": { resources: [{ name: "page", uri: "docs://page" }] },
      "resources/read": { contents: [{ uri: "docs://page", text: "from the remote server" }] },
    }
    return Response.json({ jsonrpc: "2.0", id: call.id, result: answers[call.method] ?? {} })
  },
})
afterAll(() => {
  modelServer.stop(true)
  mcpServer.stop(true)
  docsServer.stop(true)
})
afterEach(async () => {
  modelHits.length = 0
  mcpHits.length = 0
  docsHits.length = 0
  setZdr()
  await disposeAllInstances()
})

const WEB_TOOLS = ["webfetch", "browser", "connect", "vector_cloud"]
const RESEARCH_NETWORK_TOOLS = ["research_search", "research_read", "research_browser"]
const BRIDGE = {
  VECTOR_BROWSER_BRIDGE_URL: "http://127.0.0.1:45101",
  VECTOR_BROWSER_BRIDGE_TOKEN: "browser-test",
  // The desktop always sets Vector Cloud's bridge.
  VECTOR_CLOUD_BRIDGE_URL: "http://127.0.0.1:45102",
  VECTOR_CLOUD_BRIDGE_TOKEN: "cloud-test",
}

// The tool registry as a session builds it, with the desktop's browser and Vector Cloud bridges and connected tools on,
// so each web tool is one it would offer.
const registryIt = testEffect(
  LayerNode.compile(LayerNode.group([ToolRegistry.node, Agent.node, Session.node]), [
    [RuntimeFlags.node, RuntimeFlags.layer({ experimentalConnect: true })],
    [Config.node, TestConfig.layer()],
  ]),
)

registryIt.instance("with web off, the tool lists lack the web tools, and confirming web on offers them again", () =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = Object.fromEntries(Object.keys(BRIDGE).map((key) => [key, process.env[key]]))
      Object.assign(process.env, BRIDGE)
      return previous
    }),
    () =>
      Effect.gen(function* () {
        const registry = yield* ToolRegistry.Service
        const agents = yield* Agent.Service
        const offered = Effect.fnUntraced(function* (name: string, sessionID?: string) {
          const agent = yield* agents.get(name)
          if (!agent) throw new Error(`agent ${name} missing`)
          const tools = yield* registry.tools({
            providerID: ProviderV2.ID.make("test"),
            modelID: ModelV2.ID.make("reader-test"),
            agent,
            sessionID,
          })
          return tools.map((tool) => tool.id)
        })
        const web = (ids: readonly string[]) => ids.filter((id) => WEB_TOOLS.includes(id))
        const network = (ids: readonly string[]) => ids.filter((id) => RESEARCH_NETWORK_TOOLS.includes(id))

        // Off, the build agent has every web tool and research its network tools.
        expect(web(yield* offered("build")).toSorted()).toEqual(WEB_TOOLS.toSorted())
        expect(network(yield* offered("research")).toSorted()).toEqual(RESEARCH_NETWORK_TOOLS.toSorted())

        setZdr({ enabled: true })
        const build = yield* offered("build")
        expect(web(build)).toEqual([])
        // What works on this computer stays.
        expect(build).toEqual(expect.arrayContaining(["read", "edit", "grep"]))
        const research = yield* offered("research")
        expect(network(research)).toEqual([])
        expect(research).toEqual(expect.arrayContaining(["research_plan", "research_report"]))

        // The owner lets the agent use the web, and confirms: the same instance offers them again.
        setZdr({ enabled: true, web: true })
        expect(web(yield* offered("build")).toSorted()).toEqual(WEB_TOOLS.toSorted())
        expect(network(yield* offered("research")).toSorted()).toEqual(RESEARCH_NETWORK_TOOLS.toSorted())

        // Turned off, a session that sent under it keeps the web off, and another has it back.
        ZdrState.stick("ses_zdr_web_listed")
        setZdr({ enabled: false })
        expect(web(yield* offered("build", "ses_zdr_web_listed"))).toEqual([])
        expect(network(yield* offered("research", "ses_zdr_web_listed"))).toEqual([])
        expect(web(yield* offered("build", "ses_zdr_web_other")).toSorted()).toEqual(WEB_TOOLS.toSorted())
        expect(network(yield* offered("research", "ses_zdr_web_other")).toSorted()).toEqual(
          RESEARCH_NETWORK_TOOLS.toSorted(),
        )

        // Unless the owner lets the agent use the web, for that session as for any under zero data retention.
        setZdr({ enabled: false, web: true })
        expect(web(yield* offered("build", "ses_zdr_web_listed")).toSorted()).toEqual(WEB_TOOLS.toSorted())
      }),
    (previous) =>
      Effect.sync(() => {
        Object.entries(previous).forEach(([key, value]) => {
          if (value === undefined) delete process.env[key]
          else process.env[key] = value
        })
      }),
  ),
)

// The web tools alone, with a real fetch: the model server's recorder on this computer is what they would reach.
const toolIt = testEffect(LayerNode.compile(LayerNode.group([httpClient, Truncate.node, Agent.node, Config.node])))

toolIt.instance("with web off, a web tool a step already holds reaches nothing", () =>
  Effect.gen(function* () {
    // The tools as a step that began before web was turned off would still hold them.
    const fetch = yield* (yield* WebFetchTool).init()
    const browser = yield* (yield* BrowserTool).init()
    const cloud = yield* (yield* VectorCloudTool).init()
    const ctx: Tool.Context = {
      sessionID: SessionID.make("ses_zdr_web"),
      messageID: MessageID.ascending(),
      agent: "build",
      abort: AbortSignal.any([]),
      messages: [],
      metadata: () => Effect.void,
      ask: () => Effect.void,
    }
    setZdr({ enabled: true })
    const fetched = yield* fetch.execute({ url: `${mcpServer.url.origin}/page`, format: "text" }, ctx).pipe(Effect.exit)
    expect(Exit.isFailure(fetched) && String(Cause.squash(fetched.cause))).toContain(ZdrState.WEB_OFF)
    const opened = yield* browser.execute({ action: "open_url", url: `${mcpServer.url.origin}/page` }, ctx)
    expect(opened.output).toBe(ZdrState.WEB_OFF)
    // Vector Cloud would send the project to Vercel and Supabase.
    const sent = yield* cloud.execute({ action: "status" }, ctx).pipe(Effect.exit)
    expect(Exit.isFailure(sent) && String(Cause.squash(sent.cause))).toContain(ZdrState.WEB_OFF)
    expect(mcpHits).toEqual([])

    // Turned off, the tools still reach nothing for a session that sent under it, and work for another.
    ZdrState.stick(ctx.sessionID)
    setZdr({ enabled: false })
    const kept = yield* fetch.execute({ url: `${mcpServer.url.origin}/page`, format: "text" }, ctx).pipe(Effect.exit)
    expect(Exit.isFailure(kept) && String(Cause.squash(kept.cause))).toContain(ZdrState.WEB_OFF)
    expect((yield* browser.execute({ action: "open_url", url: `${mcpServer.url.origin}/page` }, ctx)).output).toBe(
      ZdrState.WEB_OFF,
    )
    const unsent = yield* cloud.execute({ action: "status" }, ctx).pipe(Effect.exit)
    expect(Exit.isFailure(unsent) && String(Cause.squash(unsent.cause))).toContain(ZdrState.WEB_OFF)
    expect(mcpHits).toEqual([])
    yield* fetch
      .execute(
        { url: `${mcpServer.url.origin}/page`, format: "text" },
        { ...ctx, sessionID: SessionID.make("ses_zdr_web_free") },
      )
      .pipe(Effect.exit)
    expect(mcpHits).toEqual(["/page"])
    expect(guard.outside()).toEqual([])
  }),
)

const mcpIt = testEffect(LayerNode.compile(MCP.node))
const FIXTURE = path.join(import.meta.dir, "..", "fixture", "mcp-stdio-server.ts")

mcpIt.instance(
  "with web off, a remote MCP server is refused before any request and a local stdio server still starts",
  () =>
    Effect.gen(function* () {
      const mcp = yield* MCP.Service
      const url = `${mcpServer.url.origin}/mcp`
      setZdr({ enabled: true })

      const refused = yield* mcp.add("remote-docs", { type: "remote", url, oauth: false })
      expect(refused.status).toMatchObject({
        "remote-docs": { status: "failed", error: ZdrCopy.remoteMcp("remote-docs") },
      })
      // Its sign-in is refused the same way.
      yield* mcp.add("remote-sign-in", { type: "remote", url })
      const signIn = yield* mcp.startAuth("remote-sign-in").pipe(Effect.exit)
      expect(Exit.isFailure(signIn) && String(Cause.squash(signIn.cause))).toContain(
        ZdrCopy.remoteMcp("remote-sign-in"),
      )
      expect(mcpHits).toEqual([])

      const local = yield* mcp.add("local-notes", { type: "local", command: [process.execPath, FIXTURE] })
      expect(local.status).toMatchObject({ "local-notes": { status: "connected" } })
      expect(Object.keys(yield* mcp.tools()).some((name) => name.includes("note"))).toBe(true)

      // With the owner's confirmation the remote server is asked again (this one answers nothing, so it fails).
      setZdr({ enabled: true, web: true })
      yield* mcp.connect("remote-docs")
      // The status first: it says why, should the server ever not have been asked.
      const asked = (yield* mcp.status())["remote-docs"]
      expect(asked).toMatchObject({ status: "failed", error: expect.stringContaining("404") })
      expect(mcpHits.length).toBeGreaterThan(0)
      expect(guard.outside()).toEqual([])
    }),
  60_000,
)

mcpIt.instance(
  "a conversation that sent under it has no remote MCP server once it is turned off, and keeps its local ones",
  () =>
    Effect.gen(function* () {
      const mcp = yield* MCP.Service
      const running =
        (session: string) =>
        <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.provideService(effect, MCP.Running, session)
      yield* mcp.add("docs", { type: "remote", url: `${docsServer.url.origin}/mcp`, oauth: false })
      const status = yield* mcp.add("notes", { type: "local", command: [process.execPath, FIXTURE] })
      expect(status.status).toMatchObject({ docs: { status: "connected" }, notes: { status: "connected" } })

      // The tools as a step was given them before its session sent under zero data retention.
      const before = yield* mcp.tools().pipe(running("ses_zdr_mcp"))
      const call = (tools: typeof before) =>
        Effect.promise(async () =>
          Promise.resolve(tools.docs_search.execute?.({}, { toolCallId: "call", messages: [] })).then(
            (result: unknown) => JSON.stringify(result),
            (error: unknown) => String(error),
          ),
        )
      expect(yield* call(before)).toContain("from the remote server")

      setZdr({ enabled: true })
      ZdrState.stick("ses_zdr_mcp")
      setZdr({ enabled: false })
      docsHits.length = 0
      yield* Effect.gen(function* () {
        expect(Object.keys(yield* mcp.clients())).toEqual(["notes"])
        const names = Object.keys(yield* mcp.tools())
        expect(names.length).toBeGreaterThan(0)
        expect(names.filter((name) => !name.startsWith("notes_"))).toEqual([])
        expect((yield* mcp.instructions()).map((item) => item.name)).not.toContain("docs")
        expect(Object.keys(yield* mcp.prompts())).not.toContain("docs:ask")
        expect(yield* mcp.getPrompt("docs", "ask")).toBeUndefined()
        expect(yield* mcp.readResource("docs", "docs://page")).toBeUndefined()
      }).pipe(running("ses_zdr_mcp"))
      expect(yield* call(before)).toContain(ZdrCopy.remoteMcp("docs", "started"))
      expect(docsHits).toEqual([])

      // Another conversation of the same project still has it.
      const other = yield* mcp.tools().pipe(running("ses_zdr_mcp_other"))
      expect(yield* call(other)).toContain("from the remote server")
      expect(docsHits).toEqual(["tools/call"])
      expect(guard.outside()).toEqual([])
    }),
  60_000,
)

// The provider with its catalogs faked, and Anthropic at the model server on this computer.
const providerIt = testEffect(
  LayerNode.compile(Provider.node, [
    [
      FreeModels.node,
      Layer.succeed(FreeModels.Service, {
        catalog: () => Effect.succeed({ enabled: false, updatedAt: 1, models: [] }),
        forKey: () => Effect.succeed([]),
        trainingConsent: () => Effect.succeed(false),
        setTrainingConsent: (accepted) => Effect.succeed(accepted),
        changes: Stream.empty,
      }),
    ],
    [
      FreeModels.credentialsNode,
      Layer.succeed(FreeModels.CredentialsService, { get: () => Effect.succeed(undefined) }),
    ],
    [
      ModelPlans.node,
      Layer.succeed(ModelPlans.Service, {
        catalog: () => Effect.succeed({ enabled: false, models: [] }),
        request: () => Promise.reject(new Error("No model plan is used here.")),
      }),
    ],
  ]),
)
const PROMPT: LanguageModelV3CallOptions["prompt"] = [
  { role: "user", content: [{ type: "text", text: "What's new?" }] },
]
const WEB_SEARCH: LanguageModelV3CallOptions["tools"] = [
  { type: "provider", id: "anthropic.web_search_20250305", name: "web_search", args: {} },
]

providerIt.instance(
  "with web off, an Anthropic request that asks Anthropic to search the web is refused; with web on it is sent",
  () =>
    Effect.gen(function* () {
      const provider = yield* Provider.Service
      const found = yield* provider.getModel(ProviderV2.ID.make("anthropic"), ModelV2.ID.make("claude-haiku-4-5"))
      const send = (tools?: LanguageModelV3CallOptions["tools"]) =>
        Effect.gen(function* () {
          const language = yield* provider.getLanguage(found)
          return yield* Effect.promise(() =>
            language.doStream({ prompt: PROMPT, ...(tools ? { tools } : {}) }).then(
              () => undefined,
              (error: unknown) => error,
            ),
          )
        })

      setZdr({ enabled: true })
      const refused = yield* send(WEB_SEARCH)
      expect(refused).toBeInstanceOf(ReviewRoutes.Refused)
      expect((refused as ReviewRoutes.Refused).refusal).toBe("web-access-off")
      expect(String(refused)).toContain(ZdrCopy.message("web-access-off"))
      expect(modelHits).toEqual([])
      // Without the web tool the same model is sent to as before.
      expect(yield* send()).not.toBeInstanceOf(ReviewRoutes.Refused)
      expect(modelHits).toHaveLength(1)

      setZdr({ enabled: true, web: true })
      expect(yield* send(WEB_SEARCH)).not.toBeInstanceOf(ReviewRoutes.Refused)
      expect(modelHits).toHaveLength(2)
      expect(modelHits[1]).toContain("web_search_20250305")
      expect(guard.outside()).toEqual([])
    }),
  {
    trusted: true,
    config: {
      provider: {
        anthropic: { options: { apiKey: "sk-ant-synthetic-not-a-key", baseURL: `${modelServer.url.origin}/v1` } },
      },
    },
  },
)
