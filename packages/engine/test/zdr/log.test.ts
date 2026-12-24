import { afterAll, afterEach, beforeEach, expect } from "bun:test"
import type { LanguageModelV3CallOptions } from "@ai-sdk/provider"
import { Effect, Exit, Layer, Stream } from "effect"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { httpClient } from "@vectordevai/core/effect/app-node-platform"
import { FreeModels } from "@vectordevai/core/free-models"
import { EgressAttribution } from "@vectordevai/core/local-mode/attribution"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { ModelPlans } from "@vectordevai/core/model-plans"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import { FREE_MODEL_FALLBACKS } from "@vectordevai/schema/free-model"
import { Agent } from "@/agent/agent"
import { SubagentModel } from "@/agent/subagent-model"
import { Config } from "@/config/config"
import { MCP } from "@/mcp"
import { Provider } from "@/provider/provider"
import { ReviewRoutes } from "@/review/route"
import { BrowserTool } from "@/tool/browser"
import type { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { VectorCloudTool } from "@/tool/vector-cloud"
import { WebFetchTool } from "@/tool/webfetch"
import { MessageID, SessionID } from "@/session/schema"
import { ZdrLog } from "@/zdr/log"
import { codiumCatalogV2, codiumGateway, codiumModel } from "../../../core/test/fixture/codium-gateway"
import { NetworkGuard } from "../../../core/test/lib/network-guard"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { setZdr } from "../lib/zdr"

// The network log while zero data retention is on: each kind of request the engine makes or refuses for it leaves one
// line, saying which agreement covered it or why it was refused, and nothing is logged while it is off. Core's own
// tests cover the log itself, every registry source and what no part of Vector labelled
// (core/test/local-mode/egress-zdr.test.ts). Every server here is on this computer.

const guard = NetworkGuard.use()
const hits: string[] = []
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: async (request) => {
    hits.push(new URL(request.url).pathname)
    if (new URL(request.url).pathname === "/page") return new Response("A page.")
    return Response.json({ error: { message: "The recorder answers nothing." } }, { status: 400 })
  },
})
const origin = server.url.origin
const token = "vct_synthetic-private-account.token"
const gateway = codiumGateway(token)
afterAll(() => {
  server.stop(true)
  gateway.stop()
})
beforeEach(async () => {
  await Egress.erase()
})
afterEach(async () => {
  hits.length = 0
  Egress.configure(LocalPolicy.OFF)
  setZdr()
  await disposeAllInstances()
})

// The lines the model servers and services above left, without the config's and the harness's own.
const lines = (source?: string) => Egress.events().filter((event) => source === undefined || event.source === source)

const providerIt = testEffect(
  LayerNode.compile(Provider.node, [
    [
      FreeModels.node,
      Layer.succeed(FreeModels.Service, {
        catalog: () => Effect.succeed({ enabled: true, updatedAt: 1, models: [...FREE_MODEL_FALLBACKS] }),
        forKey: () => Effect.succeed([]),
        trainingConsent: () => Effect.succeed(false),
        setTrainingConsent: (accepted) => Effect.succeed(accepted),
        changes: Stream.empty,
      }),
    ],
    [
      FreeModels.credentialsNode,
      Layer.succeed(FreeModels.CredentialsService, {
        get: (provider) => Effect.succeed(provider === "vector" ? token : undefined),
      }),
    ],
    [
      ModelPlans.node,
      Layer.succeed(ModelPlans.Service, {
        catalog: (value) => Effect.succeed(value === token ? codiumCatalogV2 : { enabled: false, models: [] }),
        request: gateway.forward,
      }),
    ],
  ]),
)
const listed = (id: string) => ({
  id,
  name: id,
  attachment: false,
  reasoning: false,
  temperature: false,
  tool_call: true,
  release_date: "2025-01-01",
  limit: { context: 100_000, output: 10_000 },
  cost: { input: 1, output: 2 },
  options: {},
})
const custom = (name: string, baseURL: string) => ({
  name,
  env: [],
  npm: "@ai-sdk/openai-compatible",
  models: { coder: listed("coder") },
  options: { apiKey: "synthetic-not-a-key", baseURL },
})
const options = {
  trusted: true,
  config: {
    provider: {
      loop: custom("My server", `${origin}/v1`),
      acme: custom("Acme", "https://api.acme.invalid/v1"),
      openrouter: { options: { apiKey: "sk-or-synthetic-not-a-key", baseURL: `${origin}/api/v1` } },
      anthropic: { options: { apiKey: "sk-ant-synthetic-not-a-key", baseURL: `${origin}/v1` } },
    },
  },
}

const PROMPT: LanguageModelV3CallOptions["prompt"] = [
  { role: "user", content: [{ type: "text", text: "A prompt that must never be in the log" }] },
]
// One call as the session processor makes it, for `scope`: the error it ended with, if any.
const send = (
  providerID: string,
  modelID: string,
  scope: EgressAttribution.Info = { sessionID: "ses_zdr_log", agent: "build" },
  tools?: LanguageModelV3CallOptions["tools"],
) =>
  Effect.gen(function* () {
    const provider = yield* Provider.Service
    const found = yield* provider.getModel(ProviderV2.ID.make(providerID), ModelV2.ID.make(modelID))
    return yield* ask(found, scope, tools)
  })
const ask = (
  model: Provider.Model,
  scope: EgressAttribution.Info = { sessionID: "ses_zdr_log", agent: "build" },
  tools?: LanguageModelV3CallOptions["tools"],
) =>
  Effect.gen(function* () {
    const provider = yield* Provider.Service
    const language = yield* provider.getLanguage(model)
    return yield* Effect.promise(() =>
      EgressAttribution.run(scope, () => language.doStream({ prompt: PROMPT, ...(tools ? { tools } : {}) })).then(
        () => undefined,
        (error: unknown) => error,
      ),
    )
  })

const AGREEMENT = { id: "openrouter", operator: "OpenRouter", attestedAt: "2026-12-04" }

providerIt.instance(
  "a model call is listed with the agreement that covers it, its provider, session and size, never what it says",
  () =>
    Effect.gen(function* () {
      setZdr({ enabled: true, attested: [AGREEMENT] })
      expect(yield* send("openrouter", "deepseek/deepseek-chat-v3.1")).not.toBeInstanceOf(ReviewRoutes.Refused)
      expect(hits).toEqual(["/api/v1/chat/completions"])
      expect(lines()).toMatchObject([
        {
          purpose: "inference",
          origin,
          method: "POST",
          decision: "allow",
          rule: "zero-data-retention",
          session_id: "ses_zdr_log",
          agent: "build",
          provider: "OpenRouter",
          settings: ["zdr"],
          zdr: {
            decision: "allow",
            rule: "agreement",
            agreement: "OpenRouter",
            reason: "Your agreement with OpenRouter, added 2026-12-04, covers this.",
          },
        },
      ])
      expect(lines()[0]?.bytes_out).toBeGreaterThan(0)
      expect(JSON.stringify(lines())).not.toMatch(/must never|chat\/completions|synthetic/)
      expect(guard.outside()).toEqual([])
    }),
  options,
)

providerIt.instance(
  "titles, summaries and helpers are listed as themselves, and a server on this computer needs no agreement",
  () =>
    Effect.gen(function* () {
      setZdr({ enabled: true })
      for (const agent of ["title", "summary", "compaction", "brain.learn"])
        yield* send("loop", "coder", { sessionID: "ses_zdr_log", agent })
      const calls = lines("local-inference")
      expect(calls.map((event) => event.agent)).toEqual(["title", "summary", "compaction", "brain.learn"])
      expect(calls).toMatchObject(
        Array.from({ length: 4 }, () => ({
          provider: "My server",
          zdr: { decision: "allow", rule: "this-computer" },
        })),
      )
      // Besides them only the reads that ask the server, before its first call, whether it passes the model on.
      expect(new Set(lines().map((event) => event.source))).toEqual(new Set(["local-server-check", "local-inference"]))
      expect(new Set(lines().map((event) => event.origin))).toEqual(new Set([calls[0]!.origin]))
    }),
  options,
)

providerIt.instance(
  "every model call it refuses is listed with the reason, though nothing is sent",
  () =>
    Effect.gen(function* () {
      // Chosen before it was turned on: once it is, the ones it keeps off are not offered.
      const provider = yield* Provider.Service
      const [claude, acme, codium, free] = yield* Effect.forEach(
        [
          ["anthropic", "claude-haiku-4-5"],
          ["acme", "coder"],
          [ModelPlans.PROVIDER_ID, codiumModel.id],
          ["vector", FREE_MODEL_FALLBACKS[0]!.id],
        ] as const,
        (item) => provider.getModel(ProviderV2.ID.make(item[0]), ModelV2.ID.make(item[1])),
      )
      setZdr({ enabled: true })
      const refused = [
        yield* ask(claude!, undefined, [
          { type: "provider", id: "anthropic.web_search_20250305", name: "web_search", args: {} },
        ]),
        ...(yield* Effect.forEach([acme!, codium!, free!], (model) =>
          ask(model).pipe(Effect.catchDefect((defect) => Effect.succeed(defect))),
        )),
      ]
      refused.forEach((error) => expect(error).toBeInstanceOf(ReviewRoutes.Refused))
      expect(hits).toEqual([])
      expect(gateway.seen).toHaveLength(0)
      expect(lines()).toMatchObject([
        { source: "local-inference", provider: "Anthropic", zdr: { refusal: "web-access-off" } },
        {
          origin: "https://api.acme.invalid",
          provider: "Acme",
          reason: "Vector has no record that your agreement with Acme covers zero data retention.",
          zdr: { refusal: "unattested-provider" },
        },
        { source: "vector-codium", origin: "https://vectordev.ai", zdr: { refusal: "codium-unaccepted" } },
        { source: "vector-free-models", origin: "https://vectordev.ai", zdr: { refusal: "free-model" } },
      ])
      lines().forEach((event) =>
        expect(event).toMatchObject({
          decision: "block",
          rule: "zero-data-retention",
          zdr: { decision: "block", rule: "refused" },
        }),
      )
    }),
  options,
)

providerIt.instance(
  "a subagent asked to run on a model it keeps off is listed, for the conversation that asked",
  () =>
    Effect.gen(function* () {
      setZdr({ enabled: true })
      const asked = SubagentModel.choose({
        parent: {
          model: { providerID: ProviderV2.ID.make("loop"), modelID: ModelV2.ID.make("coder") },
          free: false,
          learnedSmall: false,
          guest: false,
        },
        next: { name: "general", mode: "subagent", native: true, permission: [], options: {} },
        ask: { fork: false, model: "acme/coder" },
        local: false,
        zdr: true,
      }).pipe(Effect.flip)
      const context = yield* Effect.context<Provider.Service>()
      const refused = yield* Effect.promise(() =>
        EgressAttribution.run({ sessionID: "ses_zdr_log" }, () => Effect.runPromiseWith(context)(asked)),
      )
      expect(refused.message).toContain("acme/coder is not offered while zero data retention is on")
      expect(hits).toEqual([])
      expect(lines()).toMatchObject([
        {
          origin: "https://api.acme.invalid",
          provider: "Acme",
          session_id: "ses_zdr_log",
          decision: "block",
          zdr: { rule: "refused", refusal: "unattested-provider" },
        },
      ])
    }),
  options,
)

providerIt.instance(
  "a helper whose own model it keeps off is listed as that helper, and a model nobody knows is not",
  () =>
    Effect.gen(function* () {
      setZdr({ enabled: true })
      const provider = yield* Provider.Service
      const wanted = (providerID: string, modelID: string) =>
        provider
          .getModel(ProviderV2.ID.make(providerID), ModelV2.ID.make(modelID))
          .pipe(
            Effect.tapError(ZdrLog.notOffered(provider, { sessionID: "ses_zdr_log", agent: "compaction" })),
            Effect.flip,
          )
      yield* wanted("acme", "coder")
      yield* wanted("acme", "no-such-model")
      expect(lines()).toMatchObject([
        {
          origin: "https://api.acme.invalid",
          provider: "Acme",
          agent: "compaction",
          session_id: "ses_zdr_log",
          zdr: { rule: "refused", refusal: "unattested-provider" },
        },
      ])
    }),
  options,
)

providerIt.instance(
  "with it off nothing is listed, and with Vector Local on alone a line is as it always was",
  () =>
    Effect.gen(function* () {
      setZdr({ enabled: false })
      yield* send("loop", "coder")
      expect(lines()).toEqual([])

      Egress.configure(LocalPolicy.resolve({ global: { enabled: true, endpoints: [origin] } }))
      yield* send("loop", "coder")
      expect(lines("local-inference")).toHaveLength(1)
      expect(Object.keys(lines("local-inference")[0]!)).toEqual(
        expect.not.arrayContaining(["zdr", "settings", "provider", "agent"]) as string[],
      )
    }),
  options,
)

const toolIt = testEffect(LayerNode.compile(LayerNode.group([httpClient, Truncate.node, Agent.node, Config.node])))
const ctx: Tool.Context = {
  sessionID: SessionID.make("ses_zdr_web"),
  messageID: MessageID.ascending(),
  agent: "build",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.void,
}

toolIt.instance(
  "a web tool is listed when the web is off and it is refused, and when the web is on and it is sent",
  () =>
    Effect.gen(function* () {
      const fetch = yield* (yield* WebFetchTool).init()
      const browser = yield* (yield* BrowserTool).init()
      const cloud = yield* (yield* VectorCloudTool).init()
      setZdr({ enabled: true })
      yield* fetch.execute({ url: `${origin}/page?token=secret`, format: "text" }, ctx).pipe(Effect.exit)
      yield* browser.execute({ action: "open_url", url: "https://docs.example.com/guide" }, ctx)
      yield* cloud.execute({ action: "status" }, ctx).pipe(Effect.exit)
      expect(hits).toEqual([])
      expect(lines()).toMatchObject([
        { source: "webfetch", tool: "webfetch", origin },
        { source: "agent-browser", tool: "browser", origin: "https://docs.example.com" },
        { source: "vector-cloud", tool: "vector_cloud" },
      ])
      lines().forEach((event) =>
        expect(event).toMatchObject({
          decision: "block",
          reason: "Agents can't use the web.",
          session_id: "ses_zdr_web",
          zdr: { rule: "refused" },
        }),
      )
      expect(JSON.stringify(lines())).not.toMatch(/secret|guide/)

      yield* Effect.promise(() => Egress.erase())
      setZdr({ enabled: true, web: true })
      const read = yield* fetch.execute({ url: `${origin}/page?token=secret`, format: "text" }, ctx)
      expect(read.output).toContain("A page.")
      expect(lines("webfetch")).toMatchObject([
        { origin, decision: "allow", zdr: { decision: "allow", rule: "web-allowed" } },
      ])
    }),
)

const mcpIt = testEffect(LayerNode.compile(MCP.node))

mcpIt.instance(
  "a remote MCP server is listed when it is refused, its sign-in too, and when it is asked",
  () =>
    Effect.gen(function* () {
      const mcp = yield* MCP.Service
      setZdr({ enabled: true })
      yield* mcp.add("remote-docs", { type: "remote", url: `${origin}/mcp`, oauth: false })
      yield* mcp.add("remote-sign-in", { type: "remote", url: `${origin}/mcp` })
      expect(Exit.isFailure(yield* mcp.startAuth("remote-sign-in").pipe(Effect.exit))).toBe(true)
      expect(hits).toEqual([])
      expect(lines("mcp-remote").length).toBeGreaterThanOrEqual(3)
      lines("mcp-remote").forEach((event) =>
        expect(event).toMatchObject({ origin, decision: "block", zdr: { rule: "refused" } }),
      )

      yield* Effect.promise(() => Egress.erase())
      setZdr({ enabled: true, web: true })
      yield* mcp.connect("remote-docs")
      expect(hits.length).toBeGreaterThan(0)
      // One it stopped before it reached the server is listed too.
      expect(lines("mcp-remote").length).toBeGreaterThanOrEqual(hits.length)
      expect(lines("mcp-remote")[0]).toMatchObject({ origin, decision: "allow", zdr: { rule: "web-allowed" } })
      // The first request is the one that opens the connection: asking whether it may go is no request.
      expect(lines("mcp-remote")[0]).toMatchObject({ method: "POST", bytes_out: expect.any(Number) })
    }),
  60_000,
)
