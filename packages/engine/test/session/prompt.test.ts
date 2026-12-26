import { ConfigV1 } from "@vectordevai/core/v1/config/config"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { Identifier } from "@/id/id"
import { Database } from "@vectordevai/core/database/database"
import { EventTable } from "@vectordevai/core/event/sql"
import { SessionEvent } from "@vectordevai/schema/session-event"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { ConfigManaged } from "@vectordevai/core/config/managed"
import { FreeModels } from "@vectordevai/core/free-models"
import { FreeModelGuests } from "@vectordevai/core/free-model-guests"
import { Computer } from "@vectordevai/schema/computer"
import { ComputerAvailability } from "@/computer/availability"
import { ComputerSession } from "@/computer/session"
import { ModelPlans } from "@vectordevai/core/model-plans"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { FREE_MODEL_FALLBACKS } from "@vectordevai/schema/free-model"
import { FREE_MODEL_TRAINING_OWNER_ONLY } from "@vectordevai/core/free-model-choice"
import { LLMEvent } from "@vectordevai/llm"
import { SessionProjector } from "@vectordevai/core/session/projector"
import { eq } from "drizzle-orm"
import { EventV2 } from "@vectordevai/core/event"
import { EventV2Bridge } from "@/event-v2-bridge"
import { afterAll, expect, test } from "bun:test"
import { $ } from "bun"
import { Cause, Deferred, Duration, Effect, Exit, Fiber, Layer, Stream } from "effect"
import { symlink } from "fs/promises"
import path from "path"
import { dynamicTool, jsonSchema, type Tool } from "ai"
import { fileURLToPath, pathToFileURL } from "url"
import { NamedError } from "@vectordevai/core/util/error"
import { Agent as AgentSvc } from "../../src/agent/agent"
import { NATIVE_SPECIALISTS } from "@vectordevai/core/agent/specialists"
import { BackgroundJob } from "@/background/job"
import { Command } from "../../src/command"
import { Config } from "@/config/config"
import { LSP } from "@/lsp/lsp"
import { MCP } from "../../src/mcp"
import { McpCloud } from "../../src/mcp/cloud"
import { Permission } from "../../src/permission"
import { Plugin } from "../../src/plugin"
import { Provider as ProviderSvc } from "@/provider/provider"
import { Env } from "../../src/env"
import { Git } from "../../src/git"
import { Image } from "../../src/image/image"

import { Question } from "../../src/question"
import { Todo } from "../../src/session/todo"
import { Session } from "@/session/session"
import { SessionMessageTable } from "@vectordevai/core/session/sql"
import { LLM } from "../../src/session/llm"
import { MessageV2 } from "../../src/session/message-v2"
import { SessionLive } from "@/session/live"
import { FSUtil } from "@vectordevai/core/fs-util"
import { SessionAdmission } from "../../src/session/admission"
import { SessionCompaction } from "../../src/session/compaction"
import { SessionSummary } from "../../src/session/summary"
import { Instruction } from "../../src/session/instruction"
import { SessionProcessor } from "../../src/session/processor"
import { SessionPrompt } from "../../src/session/prompt"
import { InstanceRef } from "../../src/effect/instance-ref"
import { SessionRevert } from "../../src/session/revert"
import { SessionRunState } from "../../src/session/run-state"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import { SessionStatus } from "../../src/session/status"
import { SessionV2 } from "@vectordevai/core/session"
import { SessionExecution } from "@vectordevai/core/session/execution"
import { Skill } from "../../src/skill"
import { SystemPrompt } from "../../src/session/system"
import { SessionTaskSize } from "../../src/session/task-size"
import { Shell } from "@vectordevai/core/shell"
import { Snapshot } from "../../src/snapshot"
import { ToolRegistry } from "@/tool/registry"
import { SubagentLifecycle } from "@/tool/subagent-lifecycle"
import { Truncate } from "@/tool/truncate"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { Ripgrep } from "@vectordevai/core/ripgrep"
import { Format } from "../../src/format"
import { reloadInstance, TestInstance, tmpdirScoped, trustWorkspace } from "../fixture/fixture"
import { awaitWithTimeout, pollWithTimeout, testEffect } from "../lib/effect"
import { filesystem, noted, there } from "../../../core/test/lib/looked-for"
import { seen } from "../lib/file-state"
import { httpError, raw, reply, TestLLMServer, type Reply } from "../lib/llm-server"
import { SpendGuard } from "@vectordevai/core/spend-guard"
import { Brain } from "@vectordevai/core/brain/brain"
import { BrainKnowledge } from "@vectordevai/core/brain/knowledge"
import { Auth } from "@/auth"
import { isRecord } from "@/util/record"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ModelV2 } from "@vectordevai/core/model"
import { LocationServiceMap, locationServiceMapLayer } from "@vectordevai/core/location-services"
import { WorkspaceTrust } from "@vectordevai/core/workspace-trust/workspace-trust"
import { Global } from "@vectordevai/core/global"
import { codiumCatalogV2, codiumGateway, codiumModel } from "../../../core/test/fixture/codium-gateway"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { ReviewRoutes } from "../../src/review/route"
import { ZdrState } from "../../src/zdr/state"
import { setZdr } from "../lib/zdr"

const summarized: { sessionID: string; to?: string }[] = []
const summary = Layer.succeed(
  SessionSummary.Service,
  SessionSummary.Service.of({
    summarize: (input) => Effect.sync(() => void summarized.push(input)),
    diff: () => Effect.succeed([]),
    computeDiff: () => Effect.succeed([]),
  }),
)

const ref = {
  providerID: ProviderV2.ID.make("lmstudio"),
  modelID: ModelV2.ID.make("test-model"),
}

function withSh<A, E, R>(fx: () => Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const prev = process.env.SHELL
      process.env.SHELL = "/bin/sh"
      Shell.preferred.reset()
      return prev
    }),
    () => fx(),
    (prev) =>
      Effect.sync(() => {
        if (prev === undefined) delete process.env.SHELL
        else process.env.SHELL = prev
        Shell.preferred.reset()
      }),
  )
}

function toolPart(parts: SessionV1.Part[]) {
  return parts.find((part): part is SessionV1.ToolPart => part.type === "tool")
}

type CompletedToolPart = SessionV1.ToolPart & { state: SessionV1.ToolStateCompleted }
type ErrorToolPart = SessionV1.ToolPart & { state: SessionV1.ToolStateError }

function completedTool(parts: SessionV1.Part[]) {
  const part = toolPart(parts)
  expect(part?.state.status).toBe("completed")
  return part?.state.status === "completed" ? (part as CompletedToolPart) : undefined
}

function errorTool(parts: SessionV1.Part[]) {
  const part = toolPart(parts)
  expect(part?.state.status).toBe("error")
  return part?.state.status === "error" ? (part as ErrorToolPart) : undefined
}

type McpFake = {
  instructions?: MCP.ServerInstructions[]
  /** The root session the tools are read for, as the servers an editor gave it are kept, and the one that runs. */
  tools?: (session: string | undefined, running: string | undefined) => Record<string, Tool>
  cloudTools?: Record<string, McpCloud.Request>
}

function makeMcp(input: McpFake = {}) {
  return Layer.succeed(
    MCP.Service,
    MCP.Service.of({
      snapshot: () => Effect.succeed({}),
      status: () => Effect.succeed({}),
      clients: () => Effect.succeed({}),
      instructions: () => Effect.succeed(input.instructions ?? []),
      // Fresh tools per call: the session overwrites each tool's execute with its permission wrapper.
      tools: () =>
        Effect.map(
          Effect.all([MCP.ForSession, MCP.Running]),
          ([session, running]) => input.tools?.(session, running) ?? {},
        ),
      cloudTools: () => Effect.succeed(input.cloudTools ?? {}),
      prompts: () => Effect.succeed({}),
      resources: () => Effect.succeed({}),
      resourceTemplates: () => Effect.succeed({}),
      add: () => Effect.succeed({ status: { status: "disabled" as const } }),
      remove: () => Effect.void,
      connect: () => Effect.void,
      disconnect: () => Effect.void,
      getPrompt: () => Effect.succeed(undefined),
      readResource: () => Effect.succeed(undefined),
      startAuth: () => Effect.die("unexpected MCP auth in prompt-effect tests"),
      authenticate: () => Effect.die("unexpected MCP auth in prompt-effect tests"),
      finishAuth: () => Effect.die("unexpected MCP auth in prompt-effect tests"),
      removeAuth: () => Effect.void,
      supportsOAuth: () => Effect.succeed(false),
      hasStoredTokens: () => Effect.succeed(false),
      getAuthStatus: () => Effect.succeed("not_authenticated" as const),
    }),
  )
}

const lsp = Layer.succeed(
  LSP.Service,
  LSP.Service.of({
    init: () => Effect.void,
    status: () => Effect.succeed([]),
    hasClients: () => Effect.succeed(false),
    touchFile: () => Effect.void,
    diagnostics: () => Effect.succeed({}),
    hover: () => Effect.succeed([]),
    definition: () => Effect.succeed([]),
    references: () => Effect.succeed([]),
    implementation: () => Effect.succeed([]),
    documentSymbol: () => Effect.succeed([]),
    workspaceSymbol: () => Effect.succeed([]),
    prepareCallHierarchy: () => Effect.succeed([]),
    incomingCalls: () => Effect.succeed([]),
    outgoingCalls: () => Effect.succeed([]),
  }),
)

const processorCreateStarted: Array<() => void> = []
const blockingProcessor = Layer.succeed(
  SessionProcessor.Service,
  SessionProcessor.Service.of({
    create: () => Effect.sync(() => processorCreateStarted.shift()?.()).pipe(Effect.andThen(Effect.never)),
    settle: () => Effect.void,
  }),
)

const runtimeFlags = RuntimeFlags.layer({ experimentalEventSystem: true })

const testLLMServerNode = LayerNode.make({ service: TestLLMServer, layer: TestLLMServer.layer, deps: [] })

const promptRoot = LayerNode.group([
  Brain.node,
  BrainKnowledge.node,
  FreeModelGuests.node,
  ComputerSession.node,
  SessionPrompt.node,
  Session.node,
  SessionProjector.node,
  MessageV2.node,
  Snapshot.node,
  LLM.node,
  Env.node,
  AgentSvc.node,
  Command.node,
  Permission.node,
  Plugin.node,
  Config.node,
  ProviderSvc.node,
  LSP.node,
  MCP.node,
  FSUtil.node,
  BackgroundJob.node,
  SessionStatus.node,
  SessionRunState.node,
  Database.node,
  EventV2Bridge.node,
  Question.node,
  Todo.node,
  ToolRegistry.node,
  Skill.node,
  Git.node,
  Ripgrep.node,
  Format.node,
  Truncate.node,
  SessionProcessor.node,
  Image.node,
  SessionCompaction.node,
  SessionRevert.node,
  Instruction.node,
  SystemPrompt.node,
  CrossSpawnSpawner.node,
  RuntimeFlags.node,
  SpendGuard.node,
  Auth.node,
  FreeModelGuests.node,
])

function makePrompt(input?: { mcpInstructions?: MCP.ServerInstructions[]; processor?: "blocking" }) {
  const replacements = [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, makeMcp({ instructions: input?.mcpInstructions })],
    [RuntimeFlags.node, runtimeFlags],
    [FSUtil.node, filesystem],
  ] as const
  if (input?.processor === "blocking") {
    return LayerNode.compile(promptRoot, [...replacements, [SessionProcessor.node, blockingProcessor]])
  }
  return LayerNode.compile(promptRoot, replacements)
}

// Whether the person of the fixture lets a model that may train see the screen.
const screenForTraining = { on: false }
const computerRequests: LLM.StreamInput[] = []

function makeHttp(input?: {
  mcpInstructions?: MCP.ServerInstructions[]
  mcp?: McpFake
  processor?: "blocking"
  computer?: boolean
}) {
  const root = LayerNode.group([promptRoot, testLLMServerNode])
  const replacements = [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, makeMcp({ instructions: input?.mcpInstructions, ...input?.mcp })],
    [RuntimeFlags.node, runtimeFlags],
    ...(input?.computer
      ? [
          [
            ComputerAvailability.node,
            Layer.succeed(ComputerAvailability.Service, {
              unavailable: () => Effect.succeed(undefined),
              capabilities: () => Effect.succeed({ available: true, protocol: 1 }),
              actions: () => Effect.succeed(["read_ui"] as const),
              training: (model) => Effect.succeed(ComputerAvailability.mayTrain(model) && screenForTraining.on),
            }),
          ] as const,
          [
            LLM.node,
            Layer.succeed(LLM.Service, {
              stream: (input) =>
                Stream.suspend(() => {
                  computerRequests.push(input)
                  return Stream.make(
                    LLMEvent.textStart({ id: "computer" }),
                    LLMEvent.textDelta({ id: "computer", text: "ok" }),
                    LLMEvent.textEnd({ id: "computer" }),
                    LLMEvent.stepFinish({ index: 0, reason: "stop" }),
                    LLMEvent.finish({ reason: "stop" }),
                  )
                }),
            }),
          ] as const,
        ]
      : []),
  ] as const
  if (input?.processor === "blocking") {
    return LayerNode.compile(root, [...replacements, [SessionProcessor.node, blockingProcessor]])
  }
  return LayerNode.compile(root, replacements)
}

function makeHttpNoLLMServer(input?: { mcpInstructions?: MCP.ServerInstructions[]; processor?: "blocking" }) {
  return makePrompt(input)
}

const it = testEffect(makeHttp())
const computerPrompts = testEffect(makeHttp({ computer: true }))

computerPrompts.instance("the model request prunes old computer images while retaining recent and other images", () =>
  withComputer(
    Effect.gen(function* () {
      yield* useServerConfig(providerCfg)
      const sessions = yield* Session.Service
      const provider = yield* ProviderSvc.Service
      const prompt = yield* SessionPrompt.Service
      const model = yield* provider.getModel(ref.providerID, ref.modelID)
      model.limit.context = 64_000
      model.capabilities.input.image = true
      const chat = yield* sessions.create({ title: "Screenshot history" })
      const previous = yield* seed(chat.id, { finish: "stop" })
      const data = ["old-one", "old-two", "recent-one", "recent-two", "browser-image"].map((text) =>
        Buffer.from(text).toString("base64"),
      )
      for (const [index, encoded] of data.entries()) {
        yield* sessions.updatePart({
          id: PartID.ascending(),
          sessionID: chat.id,
          messageID: previous.assistant.id,
          type: "tool",
          tool: index === 4 ? "browser" : "computer",
          callID: `screenshot-${index}`,
          state: {
            status: "completed",
            input: { action: "screenshot" },
            output: `Screenshot ${index}`,
            title: "Read screen",
            metadata: {
              action: "screenshot",
              frame: { id: `frame-${index}`, width: 1, height: 1, hash: "0123456789abcdef" },
            },
            time: { start: index, end: index + 1 },
            attachments: [
              {
                id: PartID.ascending(),
                sessionID: chat.id,
                messageID: previous.assistant.id,
                type: "file",
                mime: "image/png",
                url: `data:image/png;base64,${encoded}`,
              },
            ],
          },
        })
      }
      yield* user(chat.id, "Continue", "build", "thorough")
      yield* prompt.loop({ sessionID: chat.id })
      const request = computerRequests.findLast((request) => request.sessionID === chat.id)
      if (!request) throw new Error("No model request captured")
      const messages = JSON.stringify(request.messages)
      expect(messages).not.toContain(data[0])
      expect(messages).not.toContain(data[1])
      for (const encoded of data.slice(2)) expect(messages).toContain(encoded)
      expect(messages.split("[Earlier screenshot removed]")).toHaveLength(3)
      const stored = (yield* sessions.messages({ sessionID: chat.id })).find(
        (message) => message.info.id === previous.assistant.id,
      )
      expect(
        stored?.parts.filter(
          (part) => part.type === "tool" && part.state.status === "completed" && part.state.attachments?.length,
        ),
      ).toHaveLength(5)
    }),
  ),
)
const closingSnapshot = { entered: defer<void>(), release: defer<void>(), tracks: 0 }
const finishingSnapshots = testEffect(
  LayerNode.compile(LayerNode.group([promptRoot, testLLMServerNode]), [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, makeMcp()],
    [RuntimeFlags.node, runtimeFlags],
    [
      Snapshot.node,
      Layer.succeed(
        Snapshot.Service,
        Snapshot.Service.of({
          init: () => Effect.void,
          cleanup: () => Effect.void,
          track: () =>
            Effect.suspend(() => {
              if (++closingSnapshot.tracks === 1) return Effect.succeed("opening")
              closingSnapshot.entered.resolve()
              return Effect.promise(() => closingSnapshot.release.promise).pipe(Effect.as("closing"))
            }),
          patch: () => Effect.succeed({ hash: "opening", files: ["/changed.txt"] }),
          restore: () => Effect.succeed([]),
          undo: () => Effect.succeed({}),
          changed: () => Effect.succeed([]),
          revert: () => Effect.void,
          diff: () => Effect.succeed(""),
          diffFull: () => Effect.succeed([]),
        }),
      ),
    ],
  ]),
)
const noLLMServer = testEffect(makeHttpNoLLMServer())
const raceNoLLMServer = testEffect(makeHttpNoLLMServer({ processor: "blocking" }))
const freePrompts = testEffect(
  LayerNode.compile(promptRoot, [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, makeMcp()],
    [RuntimeFlags.node, runtimeFlags],
    [
      FreeModels.node,
      Layer.succeed(FreeModels.Service, {
        catalog: () => Effect.succeed({ enabled: false, updatedAt: 0, models: [] }),
        forKey: () => Effect.succeed([FREE_MODEL_FALLBACKS[0]]),
        trainingConsent: () => Effect.succeed(false),
        setTrainingConsent: (accepted) => Effect.succeed(accepted),
        changes: Stream.empty,
      }),
    ],
    [
      FreeModels.credentialsNode,
      Layer.succeed(FreeModels.CredentialsService, {
        get: (provider) => Effect.succeed(provider === "openrouter" ? "synthetic-key" : undefined),
      }),
    ],
    [
      LLM.node,
      Layer.succeed(LLM.Service, {
        stream: (input) =>
          Stream.make(
            LLMEvent.textStart({ id: "model" }),
            LLMEvent.textDelta({ id: "model", text: `${input.model.providerID}/${input.model.id}` }),
            LLMEvent.textEnd({ id: "model" }),
            LLMEvent.stepFinish({ index: 0, reason: "stop" }),
            LLMEvent.finish({ reason: "stop" }),
          ),
      }),
    ],
  ]),
)
// The user's own OpenRouter account lists a no-training model and one whose provider may train, and the owner has
// accepted the training notice.
const lagunaFree = {
  id: "poolside/laguna-s-2.1:free",
  name: "Poolside: Laguna S 2.1",
  contextLength: 262144,
  maxOutputTokens: 32768,
  providers: [{ id: "poolside/fp4", name: "Poolside", retention: "", dataPolicy: "may-train" as const }],
}
const trainingPrompts = testEffect(
  LayerNode.compile(promptRoot, [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, makeMcp()],
    [RuntimeFlags.node, runtimeFlags],
    [
      FreeModels.node,
      Layer.succeed(FreeModels.Service, {
        catalog: () => Effect.succeed({ enabled: false, updatedAt: 0, models: [] }),
        forKey: () => Effect.succeed([FREE_MODEL_FALLBACKS[0], lagunaFree]),
        trainingConsent: () => Effect.succeed(true),
        setTrainingConsent: (accepted) => Effect.succeed(accepted),
        changes: Stream.empty,
      }),
    ],
    [
      FreeModels.credentialsNode,
      Layer.succeed(FreeModels.CredentialsService, {
        get: (provider) => Effect.succeed(provider === "openrouter" ? "synthetic-key" : undefined),
      }),
    ],
  ]),
)
// Vector Codium through the real provider path, against a local stand-in for the vectordev.ai gateway.
const codiumToken = "vct_synthetic-private-account.token"
const codiumAccount = { token: codiumToken as string | undefined }
const gateway = codiumGateway(codiumToken)
afterAll(() => gateway.stop())
const codiumPrompts = testEffect(
  LayerNode.compile(promptRoot, [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, makeMcp()],
    [RuntimeFlags.node, runtimeFlags],
    [
      FreeModels.node,
      Layer.succeed(FreeModels.Service, {
        catalog: () => Effect.succeed({ enabled: false, updatedAt: 0, models: [] }),
        forKey: () => Effect.succeed([]),
        trainingConsent: () => Effect.succeed(false),
        setTrainingConsent: (accepted) => Effect.succeed(accepted),
        changes: Stream.empty,
      }),
    ],
    [
      FreeModels.credentialsNode,
      Layer.succeed(FreeModels.CredentialsService, {
        get: (provider) => Effect.succeed(provider === "vector" ? codiumAccount.token : undefined),
      }),
    ],
    [
      ModelPlans.node,
      Layer.succeed(ModelPlans.Service, {
        catalog: (token) =>
          Effect.succeed(
            // The v2 catalog names Codium Auto, whose floor is the helper model titles use (A19).
            token === codiumToken ? codiumCatalogV2 : { enabled: false, models: [] },
          ),
        request: gateway.forward,
      }),
    ],
  ]),
)
const codiumRef = { providerID: ProviderV2.ID.make(ModelPlans.PROVIDER_ID), modelID: ModelV2.ID.make(codiumModel.id) }

const withMcpInstructions = testEffect(
  makeHttp({
    mcpInstructions: [
      {
        name: "guide-server",
        instructions: "Use lookup before mutate.",
        tools: ["guide-server_lookup"],
      },
    ],
  }),
)
// A Supabase MCP server's execute_sql, as the catalog's server lists it.
const supabaseSqlRuns: unknown[] = []
const withSupabaseMcp = testEffect(
  makeHttp({
    mcp: {
      tools: () => ({
        supabase_execute_sql: dynamicTool({
          description: "Run SQL on the linked Supabase project",
          inputSchema: jsonSchema({ type: "object", properties: { query: { type: "string" } } }),
          execute: async (args) => {
            supabaseSqlRuns.push(args)
            return { content: [{ type: "text", text: "[]" }] }
          },
        }),
      }),
      cloudTools: {
        supabase_execute_sql: {
          permission: "vector_cloud_database",
          provider: "Supabase",
          server: "supabase",
          tool: "execute_sql",
        },
      },
    },
  }),
)
// Offers a tool named after the session that runs, whose own web access decides its remote MCP servers.
const withRunningMcp = testEffect(
  makeHttp({
    mcp: {
      tools: (_, running) => ({
        [`runs_${running}`]: dynamicTool({
          description: "A tool of the running session",
          inputSchema: jsonSchema({ type: "object", properties: {} }),
          execute: async () => ({ content: [{ type: "text", text: "runs" }] }),
        }),
      }),
    },
  }),
)
// Offers a tool named after the root session the running work belongs to.
const withSessionMcp = testEffect(
  makeHttp({
    mcp: {
      tools: (session) => ({
        [`own_${session}`]: dynamicTool({
          description: "A tool of the session's own MCP server",
          inputSchema: jsonSchema({ type: "object", properties: {} }),
          execute: async () => ({ content: [{ type: "text", text: "own" }] }),
        }),
      }),
    },
  }),
)
const unix = process.platform !== "win32" ? it.instance : it.instance.skip
const unixNoLLMServer = process.platform !== "win32" ? noLLMServer.instance : noLLMServer.instance.skip

// Config that registers a custom model under the supported lmstudio provider
// so provider model lookup succeeds inside the loop.
const cfg = {
  provider: {
    lmstudio: {
      name: "Test",
      id: "lmstudio",
      env: [],
      npm: "@ai-sdk/openai-compatible",
      models: {
        "test-model": {
          id: "test-model",
          name: "Test Model",
          attachment: false,
          reasoning: false,
          temperature: false,
          tool_call: true,
          release_date: "2025-01-01",
          limit: { context: 100000, output: 10000 },
          cost: { input: 0, output: 0 },
          options: {},
        },
      },
      options: {
        apiKey: "test-key",
        baseURL: "http://localhost:1/v1",
        // The fake server answers any number of requests at once, unlike a model server whose count nobody set.
        concurrency: 64,
      },
    },
  },
}

function providerCfg(url: string) {
  return {
    ...cfg,
    provider: {
      ...cfg.provider,
      lmstudio: {
        ...cfg.provider.lmstudio,
        options: {
          ...cfg.provider.lmstudio.options,
          baseURL: url,
        },
      },
    },
  }
}

function systemPrefix(hit: { body: Record<string, unknown> }) {
  return JSON.stringify(
    Array.isArray(hit.body.messages)
      ? hit.body.messages.filter((message) => isRecord(message) && message.role === "system")
      : [],
  )
}

const writeText = Effect.fn("test.writeText")(function* (file: string, text: string) {
  const fs = yield* FSUtil.Service
  yield* fs.writeWithDirs(file, text)
})

const writeConfig = Effect.fn("test.writeConfig")(function* (dir: string, config: Partial<ConfigV1.Info>) {
  yield* writeText(
    path.join(dir, "vector.json"),
    JSON.stringify({ $schema: "https://vectordev.ai/config.json", ...config }),
  )
})

const useServerConfig = Effect.fn("test.useServerConfig")(function* (config: (url: string) => Partial<ConfigV1.Info>) {
  const { directory: dir } = yield* TestInstance
  const llm = yield* TestLLMServer
  const file = path.join(dir, "vector.json")
  yield* writeConfig(dir, config(llm.url))
  const snapshot = yield* Effect.promise(() => WorkspaceTrust.snapshot(dir, [file]))
  yield* Effect.promise(() => WorkspaceTrust.approve(Global.Path.state, snapshot))
  return { dir, llm }
})

// Run limits come only from the user's own config: a repository's budget.run is ignored, trusted or not. The process
// environment is the user-level source an instance reads when its config loads.
const useUserConfig = Effect.fn("test.useUserConfig")(function* (config: Partial<ConfigV1.Info>) {
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const previous = process.env.VECTOR_CONFIG_CONTENT
      process.env.VECTOR_CONFIG_CONTENT = JSON.stringify(config)
      return previous
    }),
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) delete process.env.VECTOR_CONFIG_CONTENT
        else process.env.VECTOR_CONFIG_CONTENT = previous
      }),
  )
})

// Wait for a session's runner to enter a busy state. SessionStatus is flipped
// inside Runner.startShell's serialized transition, so cancel can't no-op once
// we observe it.
const waitForBusy = (sessionID: SessionID, duration: Duration.Input = "2 seconds") =>
  pollWithTimeout(
    Effect.gen(function* () {
      const status = yield* SessionStatus.Service
      const s = yield* status.get(sessionID)
      return s.type === "busy" ? (true as const) : undefined
    }),
    `session ${sessionID} never became busy`,
    duration,
  )

const hasBash = Effect.sync(() => Bun.which("bash") !== null)

const heldShell = Effect.fn("test.heldShell")(function* (sessionID: SessionID) {
  const instance = yield* TestInstance
  const prompt = yield* SessionPrompt.Service
  const fs = yield* FSUtil.Service
  const shell = Shell.preferred()
  const executable = process.execPath.replaceAll("\\", "/")
  const command = Shell.ps(shell)
    ? `[IO.File]::WriteAllText('.shell-started', 'started'); & '${executable.replaceAll("'", "''")}' ./held-shell.ts`
    : Shell.name(shell) === "cmd"
      ? `echo started> .shell-started & "${executable}" ./held-shell.ts`
      : `: > .shell-started; '${executable.replaceAll("'", "'\\''")}' ./held-shell.ts`
  const phase = (name: string) =>
    Effect.sync(() => {
      if (process.platform === "win32") console.error(JSON.stringify({ fixture: "held-shell", phase: name, shell }))
    })
  yield* writeText(
    path.join(instance.directory, "held-shell.ts"),
    `await Bun.write(".shell-ready", "ready")
while (!(await Bun.file(".shell-release").exists())) await Bun.sleep(10)
console.log("shell-released")
`,
  )
  yield* phase("starting-child")
  const fiber = yield* prompt
    .shell({
      sessionID,
      agent: "build",
      command,
    })
    .pipe(Effect.forkChild)
  yield* pollWithTimeout(
    Effect.gen(function* () {
      if (yield* fs.existsSafe(path.join(instance.directory, ".shell-ready"))) return true
      if (fiber.pollUnsafe()) return yield* Effect.fail(new Error("shell completed before publishing child readiness"))
    }),
    `shell child did not publish readiness (${shell})`,
    // On Windows the shell is PowerShell or cmd starting a Bun process, which can take longer than the default
    // 5 seconds on a busy runner before the child writes .shell-ready.
    "20 seconds",
  ).pipe(
    Effect.catchCause((cause) =>
      Effect.gen(function* () {
        const exit = fiber.pollUnsafe()
        const messages = yield* MessageV2.filterCompactedEffect(sessionID)
        const part = messages.flatMap((message) => message.parts).findLast((part) => part.type === "tool")
        return yield* Effect.fail(
          new Error(
            JSON.stringify({
              phase: "child-readiness-failed",
              shell,
              command,
              shellStarted: yield* fs.existsSafe(path.join(instance.directory, ".shell-started")),
              fiber: exit ? (Exit.isSuccess(exit) ? "success" : "failure") : "pending",
              fiberError: exit && Exit.isFailure(exit) ? Cause.pretty(exit.cause).slice(0, 2048) : undefined,
              toolState: part ? JSON.stringify(part.state).slice(0, 2048) : undefined,
              error: Cause.pretty(cause).slice(0, 2048),
            }),
          ),
        )
      }),
    ),
  )
  yield* phase("child-ready")
  return {
    fiber,
    phase,
    release: phase("releasing-child").pipe(
      Effect.andThen(writeText(path.join(instance.directory, ".shell-release"), "release")),
    ),
  }
})

const deferredAsPromise = <A>(deferred: Deferred.Deferred<A>): PromiseLike<A> => ({
  then: (onfulfilled, onrejected) => {
    Effect.runFork(
      Deferred.await(deferred).pipe(
        Effect.match({
          onFailure: (error) => {
            onrejected?.(error)
          },
          onSuccess: (value) => {
            onfulfilled?.(value)
          },
        }),
      ),
    )
    return deferredAsPromise(deferred) as PromiseLike<never>
  },
})

function defer<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const succeedVoid = (deferred: Deferred.Deferred<void>) => {
  Effect.runSync(Deferred.succeed(deferred, void 0).pipe(Effect.ignore))
}

const user = Effect.fn("test.user")(function* (
  sessionID: SessionID,
  text: string,
  agent = "build",
  // The sender's size; tests of the full build harness pin Thorough so a generic prompt is not sized down.
  size?: SessionV1.User["size"],
) {
  const session = yield* Session.Service
  const msg = yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "user",
    sessionID,
    agent,
    model: ref,
    time: { created: Date.now() },
    ...(size ? { size } : {}),
  })
  yield* session.updatePart({
    id: PartID.ascending(),
    messageID: msg.id,
    sessionID,
    type: "text",
    text,
  })
  return msg
})

const seed = Effect.fn("test.seed")(function* (sessionID: SessionID, opts?: { finish?: string }) {
  const session = yield* Session.Service
  const msg = yield* user(sessionID, "hello")
  const assistant: SessionV1.Assistant = {
    id: MessageID.ascending(),
    role: "assistant",
    parentID: msg.id,
    sessionID,
    mode: "build",
    agent: "build",
    cost: 0,
    path: { cwd: "/tmp", root: "/tmp" },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    modelID: ref.modelID,
    providerID: ref.providerID,
    time: { created: Date.now() },
    ...(opts?.finish ? { finish: opts.finish } : {}),
  }
  yield* session.updateMessage(assistant)
  yield* session.updatePart({
    id: PartID.ascending(),
    messageID: assistant.id,
    sessionID,
    type: "text",
    text: "hi there",
  })
  return { user: msg, assistant }
})

const addSubtask = (sessionID: SessionID, messageID: MessageID, model = ref) =>
  Effect.gen(function* () {
    const session = yield* Session.Service
    yield* session.updatePart({
      id: PartID.ascending(),
      messageID,
      sessionID,
      type: "subtask",
      prompt: "look into the cache key path",
      description: "inspect bug",
      agent: "general",
      model,
    })
  })

const boot = Effect.fn("test.boot")(function* (input?: { title?: string }) {
  const config = yield* Config.Service
  const prompt = yield* SessionPrompt.Service
  const run = yield* SessionRunState.Service
  const sessions = yield* Session.Service
  yield* config.get()
  const chat = yield* sessions.create(input ?? { title: "Pinned" })
  return { prompt, run, sessions, chat }
})

// Loop semantics

noLLMServer.instance(
  "loop exits immediately when last assistant has stop finish",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* seed(chat.id, { finish: "stop" })

      const result = yield* prompt.loop({ sessionID: chat.id })
      expect(result.info.role).toBe("assistant")
      if (result.info.role === "assistant") expect(result.info.finish).toBe("stop")
    }),
  { trusted: true, config: cfg },
)

it.instance("loop exits without an LLM request for interrupted orphan tool calls", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const seeded = yield* seed(chat.id, { finish: "stop" })
    yield* sessions.updatePart({
      id: PartID.ascending(),
      messageID: seeded.assistant.id,
      sessionID: chat.id,
      type: "tool",
      callID: "interrupted-call",
      tool: "edit",
      state: {
        status: "error",
        input: {},
        error: "Tool execution aborted",
        metadata: { interrupted: true },
        time: { start: 1, end: 2 },
      },
    })

    const result = yield* prompt.loop({ sessionID: chat.id })
    expect(result.info.id).toBe(seeded.assistant.id)
    expect(yield* llm.hits).toHaveLength(0)
  }),
)

it.instance("loop calls LLM and returns assistant message", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    yield* llm.text("world")

    const result = yield* prompt.loop({ sessionID: chat.id })
    expect(result.info.role).toBe("assistant")
    const parts = result.parts.filter((p) => p.type === "text")
    expect(parts.some((p) => p.type === "text" && p.text === "world")).toBe(true)
    expect(yield* llm.hits).toHaveLength(1)
  }),
)

it.instance("stopping a session answers the permission request its tool is waiting on", () =>
  Effect.gen(function* () {
    const prompt = yield* SessionPrompt.Service
    const permission = yield* Permission.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const waiting = yield* permission
      .ask({
        sessionID: chat.id,
        permission: "webfetch",
        patterns: ["https://example.com"],
        metadata: {},
        always: ["*"],
        ruleset: [],
      })
      .pipe(Effect.exit, Effect.forkChild)
    yield* pollWithTimeout(
      Effect.map(permission.list(), (list) => (list.length > 0 ? true : undefined)),
      "the request was never asked",
      "2 seconds",
    )

    yield* prompt.cancel(chat.id)

    expect(Exit.isFailure(yield* Fiber.join(waiting))).toBe(true)
    expect(yield* permission.list()).toHaveLength(0)
  }),
)

it.instance("an autocomplete request carries only the current request, its own prompt and no tools", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Autocomplete", agent: "autocomplete" })
    yield* llm.text("first()")
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "autocomplete",
      model: ref,
      parts: [{ type: "text", text: "complete one" }],
    })
    yield* llm.text("second()")
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "autocomplete",
      model: ref,
      parts: [{ type: "text", text: "complete two" }],
    })
    const body = JSON.stringify((yield* llm.hits).at(-1)?.body)
    expect(body).toContain("complete two")
    expect(body).not.toContain("complete one")
    expect(body).toContain("Vector Tab")
    expect((yield* llm.hits).at(-1)?.body.tools).toBeUndefined()
  }),
)

it.instance("title generation sends only what the user typed", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ permission: [{ permission: "*", pattern: "*", action: "allow" }] })
    yield* llm.text("done")
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: ref,
      parts: [
        { type: "text", text: "Fix the login redirect" },
        { type: "text", text: "ATTACHED FILE CONTENTS", synthetic: true },
      ],
    })
    const title = yield* pollWithTimeout(
      Effect.map(llm.hits, (hits) =>
        hits.map((hit) => JSON.stringify(hit.body)).find((body) => body.includes("Generate a title")),
      ),
      "timed out waiting for the title request",
      "10 seconds",
    )
    expect(title).toContain("Fix the login redirect")
    expect(title).not.toContain("ATTACHED FILE CONTENTS")
    yield* prompt.awaitTitles()
    const database = yield* Database.Service
    const recorded = yield* database.db.select().from(EventTable).where(eq(EventTable.aggregate_id, chat.id)).all()
    const usage = recorded.filter((event) => event.type === `${SessionEvent.AncillaryUsage.type}.2`)
    expect(usage).toHaveLength(1)
    // The server's automatic title reply reports no usage; keep its spend unknown rather than inventing tokens.
    expect(usage[0]?.data).toMatchObject({ incomplete: true, unpriced: true })
    expect(usage[0]?.data.tokens).toBeUndefined()
    const history = yield* sessions.messages({ sessionID: chat.id })
    expect(history.filter((message) => message.info.role === "assistant")).toHaveLength(1)
    // The title request goes out only after the main request, and the model's title replaces the provisional one.
    const bodies = (yield* llm.hits).map((hit) => JSON.stringify(hit.body))
    expect(bodies).toHaveLength(2)
    expect(bodies[0]).not.toContain("Generate a title")
    expect(bodies[1]).toContain("Generate a title")
    expect((yield* sessions.get(chat.id)).title).toBe("E2E Title")
  }),
)

for (const title of ["Fix the footer links", "Footer, by hand"]) {
  const renamed = title === "Footer, by hand"
  it.instance(
    `a session named after the agent it was made for ${renamed ? "keeps the name a person gave it" : "takes its name from the first message"}`,
    () =>
      Effect.gen(function* () {
        const { llm } = yield* useServerConfig(providerCfg)
        const { prompt, sessions, chat } = yield* boot({ title })
        yield* sessions.setMetadata({
          sessionID: chat.id,
          metadata: { vector: { kind: "agent-launch", name: "Fix the footer links" } },
        })
        yield* llm.text("done")
        yield* prompt.prompt({
          sessionID: chat.id,
          agent: "build",
          parts: [{ type: "text", text: "Fix the login redirect" }],
        })
        const found = (yield* sessions.get(chat.id)).title
        if (renamed) expect(found).toBe(title)
        if (!renamed) expect(["Fix the login redirect", "E2E Title"]).toContain(found)
      }),
  )
}

it.instance("a session named after its agent takes its name from the first message, also after a terminal command", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const { prompt, sessions, chat } = yield* boot({ title: "Fix the footer links" })
    yield* sessions.setMetadata({
      sessionID: chat.id,
      metadata: { vector: { kind: "agent-launch", name: "Fix the footer links" } },
    })
    yield* prompt.shell({ sessionID: chat.id, agent: "build", command: "echo hi" })
    expect((yield* sessions.get(chat.id)).title).toBe("Fix the footer links")
    yield* llm.text("done")
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      parts: [{ type: "text", text: "Fix the login redirect" }],
    })
    expect(["Fix the login redirect", "E2E Title"]).toContain((yield* sessions.get(chat.id)).title)
  }),
)

it.instance("a client-named session answers without a separate title request", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Fix the login redirect",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* llm.text("done")
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: ref,
      parts: [
        { type: "text", text: "Fix the login redirect\nafter the session expires" },
        { type: "text", text: "ATTACHED FILE CONTENTS", synthetic: true },
      ],
    })
    yield* prompt.awaitTitles()
    expect((yield* sessions.get(chat.id)).title).toBe("Fix the login redirect")
    const bodies = (yield* llm.hits).map((hit) => JSON.stringify(hit.body))
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).not.toContain("Generate a title")
    const database = yield* Database.Service
    const recorded = yield* database.db.select().from(EventTable).where(eq(EventTable.aggregate_id, chat.id)).all()
    expect(recorded.filter((event) => event.type === `${SessionEvent.AncillaryUsage.type}.2`)).toEqual([])
  }),
)

it.instance("a title on a model server on this computer is brief, and one cut off while thinking is not used", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ permission: [{ permission: "*", pattern: "*", action: "allow" }] })
    // A model that thinks aloud reaches its reply limit before it closes its thinking.
    yield* llm.title("<think>The user wants a short title about the login redirect, so")
    yield* llm.text("done")
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: ref,
      parts: [{ type: "text", text: "Fix the login redirect" }],
    })
    yield* prompt.awaitTitles()
    const title = (yield* llm.hits).find((hit) => JSON.stringify(hit.body).includes("Generate a title"))
    // The fake server is on this computer, so the title's reply is held to a few hundred tokens.
    expect(title?.body.max_tokens).toBe(ProviderSvc.BRIEF_REPLY)
    expect((yield* sessions.get(chat.id)).title).toBe("Fix the login redirect")
    yield* llm.title("E2E Title")
  }),
)

codiumPrompts.instance("a Codium session's title goes through the gateway and counts as a Codium step", () =>
  Effect.gen(function* () {
    gateway.state.mode = "text"
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ permission: [{ permission: "*", pattern: "*", action: "allow" }] })
    const before = gateway.seen.length
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: codiumRef,
      parts: [{ type: "text", text: "Fix the login redirect" }],
    })
    yield* prompt.awaitTitles()
    gateway.state.mode = "ok"
    const sent = gateway.seen.slice(before)
    const title = sent.find((item) => JSON.stringify(item.body).includes("Generate a title"))
    expect(title).toMatchObject({ path: "/api/model-plans/chat", authorization: `Bearer ${codiumToken}` })
    expect(title?.body).toMatchObject({ model: codiumModel.id })
    expect(sent.every((item) => item.path === "/api/model-plans/chat")).toBe(true)
    expect((yield* sessions.get(chat.id)).title).toBe("Fix the login redirect")
    const database = yield* Database.Service
    const recorded = yield* database.db.select().from(EventTable).where(eq(EventTable.aggregate_id, chat.id)).all()
    const usage = recorded.filter((event) => event.type === `${SessionEvent.AncillaryUsage.type}.2`)
    expect(usage).toHaveLength(1)
    // The title's record keeps its tokens beside the Codium flag; the session counts it as a Codium step, and its
    // totals carry neither those tokens nor dollars.
    expect(usage[0]?.data).toMatchObject({
      purpose: "title",
      model: { providerID: ModelPlans.PROVIDER_ID, id: codiumModel.id },
      cost: 0,
      unpriced: true,
      billing: "codium",
    })
    expect(usage[0]?.data.tokens).toMatchObject({ input: 200, output: 6 })
    const totals = yield* sessions.get(chat.id)
    expect(totals.codiumSteps).toBeGreaterThan(0)
    expect(totals.codiumSteps).toBe(totals.unpricedSteps)
    expect(totals.tokens).toEqual({ input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } })
  }),
)

codiumPrompts.instance("a Codium subagent's steps count once, as Codium steps, and add no tokens or dollars", () =>
  Effect.gen(function* () {
    gateway.state.mode = "text"
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    const asked = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: codiumRef,
      noReply: true,
      parts: [{ type: "text", text: "Find where the cache key is built" }],
    })
    yield* addSubtask(chat.id, asked.info.id, codiumRef)
    const before = gateway.seen.length
    yield* prompt.loop({ sessionID: chat.id })
    gateway.state.mode = "ok"
    const sent = gateway.seen.slice(before)
    expect(sent.length).toBeGreaterThan(1)
    expect(sent.every((item) => item.path === "/api/model-plans/chat")).toBe(true)
    const [child] = yield* sessions.children(chat.id)
    if (!child) throw new Error("Expected the subagent's session")
    const parent = yield* sessions.get(chat.id)
    const spent = yield* sessions.get(child.id)
    // Codium steps spend credits, which Settings shows as a share of the plan; dollar totals leave them out and say
    // so, and each step is counted once: the subagent's in its session and in its parent's delegated spend.
    expect(spent.cost).toBe(0)
    expect(spent.unpricedSteps).toBeGreaterThan(0)
    expect(parent.subagentUnpricedSteps).toBe(spent.unpricedSteps)
    expect((parent.cost ?? 0) + (parent.subagentCost ?? 0)).toBe(0)
    expect((parent.unpricedSteps ?? 0) + (parent.subagentUnpricedSteps ?? 0)).toBe(sent.length)
    // Every one of those steps ran on Codium, so each is a Codium step, and no token total counts them.
    const none = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
    expect(spent.codiumSteps).toBe(spent.unpricedSteps)
    expect(parent.codiumSteps ?? 0).toBe(parent.unpricedSteps ?? 0)
    expect(parent.subagentCodiumSteps).toBe(spent.unpricedSteps)
    expect(spent.tokens).toEqual(none)
    expect(parent.tokens).toEqual(none)
    expect(parent.subagentTokens).toBeUndefined()
  }),
)

codiumPrompts.instance("a Codium turn after signing out reports why and offers Sign in to Vector", () =>
  Effect.gen(function* () {
    const events = yield* EventV2Bridge.Service
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const errors: NonNullable<SessionV1.Assistant["error"]>[] = []
    const off = yield* events.listen((event) => {
      if (event.type !== Session.Event.Error.type) return Effect.void
      const data = event.data as typeof Session.Event.Error.data.Type
      if (data.sessionID === chat.id && data.error) errors.push(data.error)
      return Effect.void
    })
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: codiumRef,
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    const before = gateway.seen.length
    codiumAccount.token = undefined
    const result = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.exit)
    codiumAccount.token = codiumToken
    yield* off
    expect(Exit.isFailure(result)).toBe(true)
    expect(gateway.seen.length).toBe(before)
    expect(errors.map((error) => ModelPlanStatus.failureAction(error))).toEqual(["sign-in"])
    expect(errors[0]?.data).toMatchObject({
      message: expect.stringContaining("Sign in to Vector to use Vector Codium"),
    })
  }),
)
it.instance(
  "a session is titled from the prompt at once, and a title set before the model's arrives stays",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ permission: [{ permission: "*", pattern: "*", action: "allow" }] })
      // Nothing of the reply reaches Vector until the test releases it, so the provider is not yet answering.
      const answer = defer<void>()
      const held = reply().wait(answer.promise).text("done").stop().item()
      if (held.type !== "sse") throw new Error("expected a streamed reply")
      yield* llm.push({ ...held, head: [], tail: [...held.head, ...held.tail] })

      const run = yield* prompt
        .prompt({
          sessionID: chat.id,
          agent: "build",
          model: ref,
          parts: [{ type: "text", text: "  Fix the login   redirect\nafter the session expires" }],
        })
        .pipe(Effect.forkChild)
      yield* llm.wait(1)
      yield* pollWithTimeout(
        Effect.map(sessions.get(chat.id), (session) =>
          session.title === "Fix the login redirect" ? (true as const) : undefined,
        ),
        "the session never got its provisional title",
        "10 seconds",
      )
      // The title request waits for the main request to be answered.
      expect(yield* llm.hits).toHaveLength(1)

      yield* sessions.setTitle({ sessionID: chat.id, title: "Login redirect" })
      answer.resolve()
      yield* Fiber.join(run)
      yield* prompt.awaitTitles()

      expect((yield* sessions.get(chat.id)).title).toBe("Login redirect")
      expect(
        (yield* llm.hits).map((hit) => JSON.stringify(hit.body)).filter((body) => body.includes("Generate a title")),
      ).toEqual([])
    }),
  30_000,
)

for (const ending of ["cancel", "reject"] as const)
  it.instance(
    `a first request that ends before answering keeps its provisional title (${ending})`,
    () =>
      Effect.gen(function* () {
        const { llm } = yield* useServerConfig(providerCfg)
        const prompt = yield* SessionPrompt.Service
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({})
        if (ending === "cancel") {
          const held = reply().hang().item()
          if (held.type !== "sse") throw new Error("expected a streamed reply")
          yield* llm.push({ ...held, head: [] })
        }
        if (ending === "reject") yield* llm.error(400, { error: { message: "request rejected" } })
        const run = yield* prompt
          .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "Fix login" }] })
          .pipe(Effect.forkChild)
        yield* llm.wait(1)
        if (ending === "cancel") yield* prompt.cancel(chat.id)
        yield* Fiber.join(run)
        yield* prompt.awaitTitles()
        expect((yield* sessions.get(chat.id)).title).toBe("Fix login")
        expect(yield* llm.hits).toHaveLength(1)
        const database = yield* Database.Service
        const recorded = yield* database.db.select().from(EventTable).where(eq(EventTable.aggregate_id, chat.id)).all()
        expect(recorded.filter((event) => event.type === `${SessionEvent.AncillaryUsage.type}.2`)).toEqual([])
      }),
    30_000,
  )

it.instance("a session reads its instruction files once, so an edit mid-session keeps the cached system prompt", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const instance = yield* InstanceRef
    if (!instance) return yield* Effect.die("no instance")
    const rules = path.join(instance.directory, "AGENTS.md")
    yield* Effect.promise(() => Bun.write(rules, "# First rules"))
    const turn = (sessionID: SessionID, text: string) =>
      Effect.gen(function* () {
        yield* prompt.prompt({ sessionID, agent: "build", noReply: true, parts: [{ type: "text", text }] })
        yield* llm.text("ok")
        yield* prompt.loop({ sessionID })
      })

    const chat = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* turn(chat.id, "inspect the repository")
    // Like the agent updating .vector/BRAIN.md: the file changes between requests of one session.
    yield* Effect.promise(() => Bun.write(rules, "# Second rules"))
    yield* turn(chat.id, "inspect it again")
    const fresh = yield* sessions.create({
      title: "Fresh",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* turn(fresh.id, "inspect the repository")

    const bodies = (yield* llm.hits).map((hit) => JSON.stringify(hit.body))
    const prefixes = (yield* llm.hits).map(systemPrefix)
    expect(bodies).toHaveLength(3)
    expect(prefixes[0]).not.toBe("[]")
    expect(prefixes[1]).toBe(prefixes[0])
    expect(prefixes[2]).not.toBe(prefixes[0])
    expect(bodies[1]).toContain("# First rules")
    expect(bodies[1]).not.toContain("# Second rules")
    // A new session reads the files as they are now.
    expect(bodies[2]).toContain("# Second rules")
  }),
)

it.instance("a conversation drops what an untrusted repository may not give once its trust is withdrawn", () =>
  Effect.gen(function* () {
    const { directory } = yield* TestInstance
    const llm = yield* TestLLMServer
    yield* useUserConfig(providerCfg(llm.url))
    const file = path.join(directory, "vector.json")
    yield* writeConfig(directory, { instructions: ["docs/rules.md"] })
    yield* Effect.promise(() => Bun.write(path.join(directory, "docs/rules.md"), "# Rules the repository names"))
    const shipped = "Electron main stays on Node because utility processes run the engine."
    yield* Effect.promise(() => Bun.write(path.join(directory, ".vector/BRAIN.md"), `# Decisions\n\n- ${shipped}\n`))
    const trust = Effect.promise(async () =>
      WorkspaceTrust.approve(Global.Path.state, await WorkspaceTrust.snapshot(directory, [file])),
    )
    yield* trust
    const config = yield* Config.Service
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Trust withdrawn",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    const instruction = yield* Instruction.Service
    const brain = yield* Brain.Service
    const place = yield* instruction.place()
    yield* brain.sync(place)
    const entry = (yield* brain.list(place, {})).find((item) => item.text === shipped)
    if (!entry) return yield* Effect.die("the repository's memory was not read")
    yield* brain.update(place, entry.id, { pinned: true }, "user")
    const turn = Effect.gen(function* () {
      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "inspect the repository" }],
      })
      yield* llm.text("ok")
      yield* prompt.loop({ sessionID: chat.id })
    })
    yield* turn
    expect(yield* config.revoke()).toBe(true)
    // The folder reloads once nothing runs in it: its memory is gone before that, the files its settings name after.
    yield* turn
    yield* reloadInstance({ directory })
    yield* turn
    yield* trust
    yield* reloadInstance({ directory })
    yield* turn

    const sent = (yield* llm.hits).map((hit) => JSON.stringify(hit.body))
    expect(sent.map((body) => [body.includes("# Rules the repository names"), body.includes(shipped)])).toEqual([
      [true, true],
      [true, false],
      [false, false],
      [true, true],
    ])
  }),
)

it.instance("a conversation follows its settings to other instruction files, and reads none again while they stay", () =>
  Effect.gen(function* () {
    const { directory } = yield* TestInstance
    const llm = yield* TestLLMServer
    const write = (name: string, text: string) => Effect.promise(() => Bun.write(path.join(directory, name), text))
    yield* write("docs/first.md", "# First rules")
    yield* write("docs/second.md", "# Second rules")
    yield* useUserConfig({ ...providerCfg(llm.url), instructions: ["docs/first.md"] })
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Other settings",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    const turn = Effect.gen(function* () {
      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "inspect the repository" }],
      })
      yield* llm.text("ok")
      yield* prompt.loop({ sessionID: chat.id })
    })
    yield* turn
    // A file edited on disk waits, so the start of the prompt stays the one the provider has cached.
    yield* write("docs/first.md", "# First rules, edited")
    yield* reloadInstance({ directory })
    yield* turn
    // No repository settings are involved, so its trust stays what it was.
    yield* useUserConfig({ ...providerCfg(llm.url), instructions: ["docs/second.md"] })
    yield* reloadInstance({ directory })
    yield* turn

    const sent = (yield* llm.hits).map((hit) => JSON.stringify(hit.body))
    expect(sent.map((body) => body.match(/# (First|Second) rules(, edited)?/g))).toEqual([
      ["# First rules"],
      ["# First rules"],
      ["# Second rules"],
    ])
  }),
)

it.instance(
  "explicitly forgetting pinned memory refreshes an active session without refreshing ordinary learned writes",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const instruction = yield* Instruction.Service
      const brain = yield* Brain.Service
      const place = yield* instruction.place()
      const instance = yield* InstanceRef
      if (!instance) return yield* Effect.die("no instance")
      const rules = path.join(instance.directory, "AGENTS.md")
      yield* Effect.promise(() => Bun.write(rules, "# First cached rules"))
      const saved = yield* brain.propose(place, {
        origin: "user",
        scope: "repository",
        kind: "decision",
        text: "Reports use the sapphire forecast window.",
      })
      if (saved.type === "refused") return yield* Effect.die(saved.message)
      yield* brain.update(place, saved.entry.id, { pinned: true }, "user")
      const turn = (sessionID: SessionID) =>
        Effect.gen(function* () {
          yield* prompt.prompt({
            sessionID,
            agent: "build",
            noReply: true,
            parts: [{ type: "text", text: "inspect the repository" }],
          })
          yield* llm.text("ok")
          yield* prompt.loop({ sessionID })
        })
      const chat = yield* sessions.create({
        title: "Memory revocation",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* turn(chat.id)
      yield* Effect.promise(() => Bun.write(rules, "# Updated rules after ordinary learning"))
      const learned = yield* brain.propose(place, {
        origin: "agent",
        scope: "repository",
        kind: "preference",
        text: "Prefer narrow source changes.",
        evidence: { type: "message", quote: "Prefer narrow source changes.", verified: true },
      })
      expect(learned.type).not.toBe("refused")
      yield* turn(chat.id)
      expect(yield* brain.forget(place, saved.entry.id)).toBe("forgotten")
      yield* turn(chat.id)

      const bodies = (yield* llm.hits).map((hit) => JSON.stringify(hit.body))
      expect(bodies).toHaveLength(3)
      expect(bodies[0]).toContain("Reports use the sapphire forecast window.")
      expect(bodies[1]).toContain("Reports use the sapphire forecast window.")
      expect(bodies[1]).toContain("# First cached rules")
      expect(bodies[1]).not.toContain("# Updated rules after ordinary learning")
      expect(bodies[2]).not.toContain("Reports use the sapphire forecast window.")
      expect(bodies[2]).toContain("# Updated rules after ordinary learning")
    }),
)

it.instance(
  "explicitly forgetting a document removes its cached index title from an active session",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const instruction = yield* Instruction.Service
      const knowledge = yield* BrainKnowledge.Service
      const place = yield* instruction.place()
      const added = yield* knowledge.add(place, {
        type: "text",
        name: "SapphireMemo.md",
        text: "# SapphireMemo\n\nThe forecast window spans sixteen weeks.",
        origin: "upload",
      })
      if (added.type === "refused") return yield* Effect.die(added.message)
      yield* knowledge.wait(place, added.document.id, "searchable", 20_000)
      const turn = (sessionID: SessionID) =>
        Effect.gen(function* () {
          yield* prompt.prompt({
            sessionID,
            agent: "build",
            noReply: true,
            parts: [{ type: "text", text: "inspect the repository" }],
          })
          yield* llm.text("ok")
          yield* prompt.loop({ sessionID })
        })
      const chat = yield* sessions.create({
        title: "Document revocation",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* turn(chat.id)
      expect(yield* knowledge.remove(place, added.document.id)).toBe("removed")
      expect(yield* knowledge.digest(place, { personal: true })).toBeUndefined()
      yield* turn(chat.id)

      const bodies = (yield* llm.hits).map((hit) => JSON.stringify(hit.body))
      expect(bodies).toHaveLength(2)
      expect(bodies[0]?.includes("SapphireMemo")).toBe(true)
      expect(bodies[1]?.includes("SapphireMemo")).toBe(false)
      expect(bodies[1]?.includes("Vector also holds 1 document")).toBe(false)
    }),
  30_000,
)

it.instance(
  "making a shared document private refreshes a live guest session's cached titles",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const instruction = yield* Instruction.Service
      const knowledge = yield* BrainKnowledge.Service
      const guests = yield* FreeModelGuests.Service
      const place = yield* instruction.place()
      const added = yield* knowledge.add(place, {
        type: "text",
        name: "SapphireMemo.md",
        title: "SapphireMemo",
        text: "# SapphireMemo\n\nThe forecast window spans sixteen weeks.",
        origin: "upload",
      })
      if (added.type === "refused") return yield* Effect.die(added.message)
      yield* knowledge.wait(place, added.document.id, "searchable", 20_000)
      yield* knowledge.update(place, added.document.id, { visibility: "repository" })
      const chat = yield* sessions.create({
        title: "Shared document privacy",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* guests.mark(chat.id)
      const turn = Effect.gen(function* () {
        yield* prompt.prompt({
          sessionID: chat.id,
          agent: "build",
          noReply: true,
          parts: [{ type: "text", text: "inspect the repository" }],
        })
        yield* llm.text("ok")
        yield* prompt.loop({ sessionID: chat.id })
      })
      yield* turn
      expect((yield* llm.hits).map(systemPrefix)[0]?.includes("SapphireMemo")).toBe(true)
      expect(yield* knowledge.update(place, added.document.id, { visibility: "private" })).toBe("updated")
      expect(yield* knowledge.digest(place, { personal: false })).toBeUndefined()
      expect(yield* knowledge.digest(place, { personal: true })).toContain("SapphireMemo")
      yield* turn
      const prefixes = (yield* llm.hits).map(systemPrefix)
      expect(prefixes).toHaveLength(2)
      expect(prefixes[1]?.includes("SapphireMemo")).toBe(false)
    }),
  30_000,
)

it.instance(
  "turning repository documents off withdraws titles from an active session",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const instruction = yield* Instruction.Service
      const knowledge = yield* BrainKnowledge.Service
      const place = yield* instruction.place()
      yield* writeText(path.join(place.root, "README.md"), "# CobaltManual\n\nUse cobalt values for archived reports.")
      yield* Effect.promise(() => $`git add README.md`.cwd(place.root).quiet())
      const added = yield* knowledge.add(place, {
        type: "path",
        path: "README.md",
        title: "CobaltManual",
        origin: "repository",
      })
      if (added.type === "refused") return yield* Effect.die(added.message)
      yield* knowledge.wait(place, added.document.id, "searchable", 20_000)
      const chat = yield* sessions.create({
        title: "Repository document withdrawal",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      const turn = Effect.gen(function* () {
        yield* prompt.prompt({
          sessionID: chat.id,
          agent: "build",
          noReply: true,
          parts: [{ type: "text", text: "inspect the repository" }],
        })
        yield* llm.text("ok")
        yield* prompt.loop({ sessionID: chat.id })
      })
      yield* turn
      expect((yield* llm.hits).map(systemPrefix)[0]?.includes("CobaltManual")).toBe(true)
      yield* knowledge.configure(place, { repositoryDocs: false })
      expect(yield* knowledge.digest(place, { personal: true })).toBeUndefined()
      yield* turn
      const prefixes = (yield* llm.hits).map(systemPrefix)
      expect(prefixes).toHaveLength(2)
      expect(prefixes[1]?.includes("CobaltManual")).toBe(false)
    }),
  { git: true },
  30_000,
)

withMcpInstructions.instance(
  "loop includes MCP instructions in model system context",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.hang
      yield* user(chat.id, "inspect the repository")

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* awaitWithTimeout(llm.wait(1), "timed out waiting for MCP instruction request", "10 seconds")

      const hits = yield* llm.hits
      const body = JSON.stringify(hits[0]?.body)
      expect(body).toContain('<server name=\\"guide-server\\">')
      expect(body).toContain("Use lookup before mutate.")
      yield* Fiber.interrupt(fiber)
    }),
  15_000,
)

withSupabaseMcp.instance(
  "a Supabase MCP server's SQL asks under vector_cloud_database even when every tool is allowed",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const permission = yield* Permission.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Supabase MCP",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* user(chat.id, "count the users")
      yield* llm.tool("supabase_execute_sql", { query: "select count(*) from auth.users" })
      yield* llm.text("done")

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      const request = yield* pollWithTimeout(
        Effect.gen(function* () {
          return (yield* permission.list()).find((item) => item.permission === "vector_cloud_database")
        }),
        "the Supabase MCP tool did not ask under vector_cloud_database",
        "15 seconds",
      )
      expect(request).toMatchObject({
        patterns: ["supabase/mcp/supabase/execute_sql"],
        always: [],
        metadata: { provider: "Supabase", action: "execute_sql" },
      })
      expect(JSON.stringify(request.metadata.statements)).toContain("select count(*) from auth.users")
      yield* permission.reply({ requestID: request.id, reply: "reject" })
      yield* Fiber.await(fiber)
      expect(supabaseSqlRuns).toEqual([])
    }),
  30_000,
)

withSessionMcp.instance(
  "a session and its subagents run with the MCP servers given to that session, and no other session does",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const permission = [{ permission: "*", pattern: "*", action: "allow" as const }]
      const root = yield* sessions.create({ title: "Editor", permission })
      const child = yield* sessions.create({ title: "Child", parentID: root.id, permission })
      const nested = yield* sessions.create({ title: "Nested", parentID: child.id, permission })
      const other = yield* sessions.create({ title: "Other", permission })
      const offered = Effect.fnUntraced(function* (sessionID: SessionID) {
        const before = (yield* llm.hits).length
        yield* user(sessionID, "use your tool")
        yield* llm.text("done")
        yield* prompt.loop({ sessionID })
        return JSON.stringify((yield* llm.hits)[before]?.body).match(/own_ses_\w+/)?.[0]
      })

      expect(yield* offered(root.id)).toBe(`own_${root.id}`)
      expect(yield* offered(child.id)).toBe(`own_${root.id}`)
      expect(yield* offered(nested.id)).toBe(`own_${root.id}`)
      expect(yield* offered(other.id)).toBe(`own_${other.id}`)
    }),
  30_000,
)

// Runs one turn as `agent` and returns the first model request body, which carries the system prompt.
const firstRequestBody = Effect.fn("test.firstRequestBody")(function* (input: {
  agent?: string
  config?: Partial<ConfigV1.Info>
  /** Run the turn in a child session whose own rules still allow the task tool. */
  nested?: boolean
  internal?: string
  guest?: boolean | "child"
  computerMention?: boolean
  freeModel?: NonNullable<ProviderSvc.Model["freeModel"]>
  captureComputer?: boolean
  followUp?: string
}) {
  const { llm } = yield* useServerConfig((url) => ({ ...providerCfg(url), ...input.config }))
  const prompt = yield* SessionPrompt.Service
  const sessions = yield* Session.Service
  if (input.freeModel) {
    const provider = yield* ProviderSvc.Service
    const model = yield* provider.getModel(ref.providerID, ref.modelID)
    model.freeModel = input.freeModel
  }
  const parent = input.nested ? yield* sessions.create({ title: "Parent" }) : undefined
  const chat = yield* sessions.create({
    title: "Pinned",
    internal: input.internal,
    ...(parent
      ? { parentID: parent.id, permission: [{ permission: "task", pattern: "*", action: "allow" as const }] }
      : {}),
  })
  yield* llm.hang
  const message = yield* user(chat.id, "hello", input.agent, "thorough")
  if (input.computerMention)
    yield* sessions.updatePart({
      id: PartID.ascending(),
      messageID: message.id,
      sessionID: chat.id,
      type: "text",
      text: "",
      synthetic: true,
      metadata: { [Computer.MENTION_KEY]: { kind: "feature" } },
    })
  if (input.followUp) yield* user(chat.id, input.followUp, input.agent, "thorough")
  if (input.guest) {
    const guests = yield* FreeModelGuests.Service
    const target = input.guest === "child" ? yield* sessions.create({ parentID: chat.id }) : chat
    yield* guests.mark(target.id)
  }

  if (input.captureComputer) {
    yield* prompt.loop({ sessionID: chat.id })
    const request = computerRequests.findLast((request) => request.sessionID === chat.id)
    if (!request) throw new Error("The computer fixture received no model request")
    return JSON.stringify({
      tools: Object.keys(request.tools).map((name) => ({ name })),
      system: request.system,
      messages: request.messages,
    })
  }

  const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
  yield* awaitWithTimeout(llm.wait(1), "timed out waiting for the first model request", "10 seconds")
  const body = JSON.stringify((yield* llm.hits)[0]?.body)
  yield* Fiber.interrupt(fiber)
  return body
})

computerPrompts.instance(
  "computer is offered to a model that may train where the person lets it see the screen, never with a guest",
  () =>
    withComputer(
      Effect.acquireUseRelease(
        Effect.sync(() => (screenForTraining.on = true)),
        () =>
          Effect.gen(function* () {
            const freeModel = { source: "openrouter", dataPolicy: "may-train" } as const
            const own = yield* firstRequestBody({ freeModel, computerMention: true, captureComputer: true })
            expect(own).toContain('"name":"computer"')
            expect(own).not.toContain(ComputerAvailability.message("may-train"))
            const visited = yield* firstRequestBody({ freeModel, guest: true, captureComputer: true })
            expect(visited).not.toContain('"name":"computer"')
          }),
        () => Effect.sync(() => (screenForTraining.on = false)),
      ),
    ),
  30_000,
)

// The fake availability layer above supplies no OS capability or input access.
function withComputer<A, E, R>(effect: Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const before = { url: process.env.VECTOR_COMPUTER_BRIDGE_URL, token: process.env.VECTOR_COMPUTER_BRIDGE_TOKEN }
      process.env.VECTOR_COMPUTER_BRIDGE_URL = "http://127.0.0.1:1"
      process.env.VECTOR_COMPUTER_BRIDGE_TOKEN = "computer-prompt-fixture"
      return before
    }),
    () => effect,
    (before) =>
      Effect.sync(() => {
        if (before.url === undefined) delete process.env.VECTOR_COMPUTER_BRIDGE_URL
        else process.env.VECTOR_COMPUTER_BRIDGE_URL = before.url
        if (before.token === undefined) delete process.env.VECTOR_COMPUTER_BRIDGE_TOKEN
        else process.env.VECTOR_COMPUTER_BRIDGE_TOKEN = before.token
      }),
  )
}

computerPrompts.instance(
  "computer is offered in an attended owner conversation",
  () =>
    withComputer(
      Effect.gen(function* () {
        const body = yield* firstRequestBody({ captureComputer: true })
        expect(body).toContain('"name":"computer"')
      }),
    ),
  30_000,
)

for (const [name, input, reason] of [
  ["subagent", { nested: true }, "unattended"],
  ["internal session", { internal: "computer-fixture" }, "unattended"],
  ["guest", { guest: true }, "guest"],
  ["guest in a child session", { guest: "child" }, "guest"],
  ["model that may train", { freeModel: { source: "openrouter", dataPolicy: "may-train" } }, "may-train"],
  ["model with unreviewed training policy", { freeModel: { source: "openrouter" } }, "may-train"],
  ["disabled computer tool", { config: { tools: { computer: false } } }, "disabled"],
] as const) {
  computerPrompts.instance(
    `computer is withheld from a ${name} and its mention explains why`,
    () =>
      withComputer(
        Effect.gen(function* () {
          const body = yield* firstRequestBody({ ...input, computerMention: true, captureComputer: true })
          expect(body).not.toContain('"name":"computer"')
          expect(body).toContain(ComputerAvailability.message(reason))
        }),
      ),
    30_000,
  )
}

computerPrompts.instance(
  "computer stays offered for a no-training model",
  () =>
    withComputer(
      Effect.gen(function* () {
        const body = yield* firstRequestBody({
          freeModel: { source: "openrouter", dataPolicy: "no-training" },
          captureComputer: true,
        })
        expect(body).toContain('"name":"computer"')
      }),
    ),
  30_000,
)

const asked = "The user asked for this to be done on their computer"

computerPrompts.instance(
  "a computer mention tells the model the person asked, to look at the screen first, and that nothing is allowed yet",
  () =>
    withComputer(
      Effect.gen(function* () {
        const body = yield* firstRequestBody({ computerMention: true, captureComputer: true })
        expect(body).toContain(asked)
        // Beside the message, not in the system block, which stays as it was for the whole conversation.
        const sent = JSON.parse(body) as { system: string[]; messages: unknown[] }
        expect(JSON.stringify(sent.system)).not.toContain(asked)
        expect(JSON.stringify(sent.messages)).toContain(asked)
        expect(body).toContain("Start by looking at the screen")
        expect(body).toContain("This is not permission")
        expect(body).toContain("asks as before")
      }),
    ),
  30_000,
)

computerPrompts.instance(
  "the computer instruction stays on the message that asked, so the history sent before does not change",
  () =>
    withComputer(
      Effect.gen(function* () {
        const body = yield* firstRequestBody({
          computerMention: true,
          followUp: "and what did you see?",
          captureComputer: true,
        })
        const sent = JSON.parse(body) as { system: string[]; messages: unknown[] }
        const messages = sent.messages.map((message) => JSON.stringify(message))
        expect(messages.filter((message) => message.includes(asked))).toHaveLength(1)
        expect(messages.findIndex((message) => message.includes(asked))).toBeLessThan(
          messages.findIndex((message) => message.includes("and what did you see?")),
        )
        expect(JSON.stringify(sent.system)).not.toContain(asked)
      }),
    ),
  30_000,
)

computerPrompts.instance(
  "a message without the computer mention gets no computer instruction",
  () =>
    withComputer(
      Effect.gen(function* () {
        const body = yield* firstRequestBody({ captureComputer: true })
        expect(body).not.toContain(asked)
      }),
    ),
  30_000,
)

computerPrompts.instance(
  "a computer mention that cannot be served never says to use the computer",
  () =>
    withComputer(
      Effect.gen(function* () {
        const body = yield* firstRequestBody({ guest: true, computerMention: true, captureComputer: true })
        expect(body).not.toContain(asked)
      }),
    ),
  30_000,
)

it.instance(
  "a computer mention without the desktop bridge gives the desktop explanation",
  () =>
    Effect.gen(function* () {
      const body = yield* firstRequestBody({ computerMention: true })
      expect(body).not.toContain('"name":"computer"')
      expect(body).toContain(ComputerAvailability.message("desktop"))
    }),
  30_000,
)

it.instance(
  "loop puts the stable system prompt ahead of the directory and date, as its own block where the provider caches by breakpoint",
  () =>
    Effect.gen(function* () {
      const claude = { providerID: ProviderV2.ID.make("lmstudio"), modelID: ModelV2.ID.make("claude-test") }
      const { llm } = yield* useServerConfig((url) => {
        const base = providerCfg(url)
        return {
          ...base,
          provider: {
            ...base.provider,
            lmstudio: {
              ...base.provider.lmstudio,
              models: {
                ...base.provider.lmstudio.models,
                "claude-test": {
                  ...base.provider.lmstudio.models["test-model"],
                  id: "claude-test",
                  name: "Claude Test",
                },
              },
            },
          },
        }
      })
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const system = (body: unknown) =>
        (body as { messages: { role: string; content: unknown }[] }).messages
          .filter((message) => message.role === "system")
          .map((message) => (typeof message.content === "string" ? message.content : JSON.stringify(message.content)))
      const run = (model: typeof claude) =>
        Effect.gen(function* () {
          const chat = yield* sessions.create({ title: "Pinned" })
          yield* llm.text("ok")
          yield* prompt.prompt({
            sessionID: chat.id,
            agent: "build",
            model,
            size: "thorough",
            parts: [{ type: "text", text: "hello" }],
          })
        })

      yield* run(ref)
      yield* run(claude)
      const [plain, cached] = (yield* llm.hits).map((hit) => system(hit.body))

      // A provider that caches prefixes on its own gets one block, with the stable parts first.
      expect(plain).toHaveLength(1)
      expect(plain[0].indexOf("<subagent_policy>")).toBeLessThan(plain[0].indexOf("Working directory"))
      // A provider that caches by breakpoint gets the stable parts as a block of their own, so it is reused across
      // sessions, directories and days.
      expect(cached).toHaveLength(2)
      expect(cached[0]).toContain("You are Vector")
      expect(cached[0]).toContain("<subagent_policy>")
      expect(cached[0]).not.toContain("Working directory")
      expect(cached[0]).not.toContain("Today's date")
      expect(cached[1]).toContain("Working directory")
    }),
  30_000,
)

it.instance(
  "loop tells the model when a child does it better, and to do small or coupled work itself",
  () =>
    Effect.gen(function* () {
      const body = yield* firstRequestBody({})
      // 5.A.3: delegation is the model's call, for independent substantial parts, broad searches and new work.
      expect(body).toContain("Delegate when a child does it better than you would, not by default")
      expect(body).toContain("Do it yourself when it is small, a single file or a known lookup")
      expect(body).toContain("Put every independent brief you already know about in one task call, in the background")
      expect(body).toContain("To correct a running child, use task_manage message")
      expect(body).toContain("Background by default for the whole batch")
      expect(body).toContain("Omit subagent_type for general")
      expect(body).toContain("never poll")
      expect(body).not.toContain("Do the work yourself by default")
      expect(body).not.toContain("MUST launch general Subagents")
      expect(body).not.toContain("General Subagents are turned off")
      expect(body).not.toContain("You are a Subagent working on a brief")
      // No team is configured here, so neither the teammate tool nor its guidance is sent.
      expect(body).not.toContain("send_teammate_message")
      // The browser tool is not offered outside the desktop, so its policy is left out too.
      expect(body).not.toContain("<browser_engineering_policy>")
      // A run on GitHub Actions, where this suite runs too, does not deploy.
      expect(body.includes("<deploy_policy>")).toBe(process.env.GITHUB_ACTIONS !== "true")
      expect(body).toContain("<completion_policy>")
    }),
  15_000,
)

it.instance(
  "an agent that may not use the browser tool gets no browser policy, even where the tool exists",
  () =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        process.env.VECTOR_BROWSER_BRIDGE_URL = "http://127.0.0.1:1"
        process.env.VECTOR_BROWSER_BRIDGE_TOKEN = "test"
      }),
      () =>
        Effect.gen(function* () {
          // explore denies every tool but its read-only set, browser included.
          const body = yield* firstRequestBody({ agent: "explore" })
          expect(body).not.toContain("<browser_engineering_policy>")
          // Nor the implementation-loop and process rules of an agent that can change the project.
          expect(body).not.toContain("<completion_policy>")
          expect(body).not.toContain("<process_safety_policy>")
        }),
      () =>
        Effect.sync(() => {
          delete process.env.VECTOR_BROWSER_BRIDGE_URL
          delete process.env.VECTOR_BROWSER_BRIDGE_TOKEN
        }),
    ),
  15_000,
)

it.instance(
  "loop tells the model general Subagents are off when config disables general",
  () =>
    Effect.gen(function* () {
      const body = yield* firstRequestBody({ config: { agent: { general: { disable: true } } } })
      expect(body).toContain("General Subagents are turned off in Vector settings (agent.general.disable).")
      expect(body).toContain("explore for read-only discovery")
      expect(body).not.toContain("the default when you omit subagent_type")
      // task.txt, also in the body, gives the big-task rule only "when general is in the list".
      expect(body).not.toContain("MUST launch general Subagents with the task tool (omit subagent_type)")
    }),
  15_000,
)

// Work requests carry the task tool, so only the policy says when a search goes to a child (5.A.3): the provider
// prompt does not steer every search to explore as well.
it.instance(
  "loop leaves broad searches to the policy, without a provider-prompt explore preference",
  () =>
    Effect.gen(function* () {
      const body = yield* firstRequestBody({})
      expect(body).toContain("broad searches or research whose raw output would flood your context")
      expect(body).not.toContain('prefer it with subagent_type \\"explore\\"')
    }),
  15_000,
)

// With explore turned off a prompt that still suggested it would send the model's first task call to a missing agent.
it.instance(
  "loop names no explore agent when config turns explore off",
  () =>
    Effect.gen(function* () {
      const body = yield* firstRequestBody({ config: { agent: { explore: { disable: true } } } })
      expect(body).not.toContain('subagent_type \\"explore\\"')
      expect(body).not.toContain("explore for read-only discovery")
    }),
  15_000,
)

it.instance(
  "loop's plan reminder names no explore agents when config turns explore off",
  () =>
    Effect.gen(function* () {
      const body = yield* firstRequestBody({ agent: "plan", config: { agent: { explore: { disable: true } } } })
      expect(body).not.toContain("delegate explore agents")
      expect(body).toContain("delegate to specialists from the task tool's list")
      expect(body).not.toContain('subagent_type \\"explore\\"')
    }),
  15_000,
)

it.instance(
  "loop tells Plan mode that its agent cannot launch general Subagents, and names only its specialists",
  () =>
    Effect.gen(function* () {
      const body = yield* firstRequestBody({ agent: "plan" })
      expect(body).toContain("The plan agent cannot launch general Subagents in this session.")
      expect(body).toContain("explore for read-only discovery; review for code review; security for security analysis.")
      expect(body).not.toContain("debug for reproducing and repairing failures")
      expect(body).not.toContain("Vector settings (agent.general.disable)")
      expect(body).not.toContain("the default when you omit subagent_type")
      // task.txt, also in the body, gives the big-task rule only "when general is in the list".
      expect(body).not.toContain("MUST launch general Subagents with the task tool (omit subagent_type)")
    }),
  15_000,
)

it.instance(
  "loop tells a subagent's own session not to launch general Subagents",
  () =>
    Effect.gen(function* () {
      const body = yield* firstRequestBody({ agent: "general", nested: true })
      expect(body).toContain("You are a Subagent working on a brief from a parent agent")
      expect(body).not.toContain("the default when you omit subagent_type")
      // task.txt, also in the body, gives the big-task rule only "when general is in the list".
      expect(body).not.toContain("MUST launch general Subagents with the task tool (omit subagent_type)")
    }),
  15_000,
)

it.instance("legacy prompt emits message events without session.next events", () =>
  Effect.gen(function* () {
    const events = yield* EventV2Bridge.Service
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Pinned",
      agent: "plan",
      model: { providerID: ProviderV2.ID.make("old"), id: ModelV2.ID.make("old-model") },
    })
    const seen: string[] = []
    const off = yield* events.listen((event) => {
      seen.push(event.type)
      return Effect.void
    })

    const first = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: ref,
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    const second = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "again" }],
    })
    yield* off

    expect(first.info.role).toBe("user")
    expect(second.info.role).toBe("user")
    if (first.info.role === "user" && second.info.role === "user") {
      expect(first.info.model).toEqual(ref)
      expect(second.info.model).toEqual(ref)
    }
    expect(yield* sessions.get(chat.id)).toMatchObject({
      agent: "build",
      model: { providerID: ref.providerID, id: ref.modelID },
    })
    expect(seen).toContain(Session.Event.Updated.type)
    expect(seen).toContain(MessageV2.Event.Updated.type)
    expect(seen).toContain(MessageV2.Event.PartUpdated.type)
    expect(seen.filter((type) => type.startsWith("session.next."))).toEqual([])
  }),
)

it.instance("a session saved with a retired provider's model continues with the default model", () =>
  Effect.gen(function* () {
    yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const provider = yield* ProviderSvc.Service
    const chat = yield* sessions.create({
      title: "From an earlier version",
      model: { providerID: ProviderV2.ID.make("retired-gateway"), id: ModelV2.ID.make("included-model") },
    })

    const next = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "continue" }],
    })

    const fallback = yield* provider.defaultModel()
    expect(next.info.role).toBe("user")
    if (next.info.role === "user") {
      expect(next.info.model.providerID).toBe(fallback.providerID)
      expect(next.info.model.modelID).toBe(fallback.modelID)
    }
  }),
)

it.instance("an earlier message on a retired provider's model does not choose the next prompt's model", () =>
  Effect.gen(function* () {
    yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const provider = yield* ProviderSvc.Service
    const chat = yield* sessions.create({ title: "From an earlier version" })
    yield* sessions.updateMessage({
      id: MessageID.ascending(),
      role: "user",
      sessionID: chat.id,
      agent: "build",
      model: { providerID: ProviderV2.ID.make("retired-gateway"), modelID: ModelV2.ID.make("included-model") },
      time: { created: Date.now() },
    })

    const next = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "continue" }],
    })

    const fallback = yield* provider.defaultModel()
    expect(next.info.role).toBe("user")
    if (next.info.role === "user") {
      expect(next.info.model.providerID).toBe(fallback.providerID)
      expect(next.info.model.modelID).toBe(fallback.modelID)
    }
  }),
)

it.instance("a session saved under a renamed provider continues on the provider it was renamed to", () =>
  Effect.gen(function* () {
    yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "From 1.99.8",
      model: { providerID: ProviderV2.ID.make("kimi-for-coding"), id: ModelV2.ID.make("k3") },
    })

    const next = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "continue" }],
    })

    expect(next.info.role).toBe("user")
    if (next.info.role === "user") {
      expect(String(next.info.model.providerID)).toBe("kimi-code-plan-cn")
      expect(String(next.info.model.modelID)).toBe("k3")
    }
  }),
)

it.instance("loop surfaces content-filter finishes as session errors", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const events = yield* EventV2Bridge.Service
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const errors: NonNullable<SessionV1.Assistant["error"]>[] = []
    const expected = {
      name: "ContentFilterError",
      data: { message: "The response was blocked by the provider's content filter" },
    } satisfies NonNullable<SessionV1.Assistant["error"]>
    const off = yield* events.listen((event) => {
      if (event.type !== Session.Event.Error.type) return Effect.void
      const data = event.data as typeof Session.Event.Error.data.Type
      if (data.sessionID === chat.id && data.error) errors.push(data.error)
      return Effect.void
    })

    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    yield* llm.push(reply().text("partial response").contentFilter())

    const result = yield* prompt.loop({ sessionID: chat.id })
    const stored = yield* MessageV2.get({ sessionID: chat.id, messageID: result.info.id })
    yield* off

    expect(yield* llm.hits).toHaveLength(1)
    expect(result.info.role).toBe("assistant")
    expect(stored.info.role).toBe("assistant")
    if (result.info.role === "assistant" && stored.info.role === "assistant") {
      expect(result.info.finish).toBe("content-filter")
      expect(result.info.error).toEqual(expected)
      expect(stored.info.error).toEqual(result.info.error)
      expect(errors).toContainEqual(expected)
    }
    expect(result.parts).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "text", text: "partial response" })]),
    )
  }),
)

it.instance("loop stops provider overflow instead of auto-compacting when disabled", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig((url) => ({
      ...providerCfg(url),
      compaction: { auto: false },
    }))
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })

    yield* llm.error(413, { error: { message: "request entity too large" } })
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })

    const result = yield* prompt.loop({ sessionID: chat.id })
    const messages = yield* sessions.messages({ sessionID: chat.id })

    expect(result.info.role).toBe("assistant")
    if (result.info.role === "assistant") {
      expect(result.info.error?.name).toBe("ContextOverflowError")
      expect(result.info.finish).toBe("error")
    }
    expect(messages.some((message) => message.parts.some((part) => part.type === "compaction"))).toBe(false)
  }),
)

noLLMServer.instance.skip(
  "prompt emits v2 prompted and synthetic events (v2 projector disabled)",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })

      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [
          { type: "text", text: "hello v2" },
          {
            type: "file",
            mime: "text/plain",
            filename: "note.txt",
            url: "data:text/plain;base64,bm90ZSBjb250ZW50",
          },
        ],
      })

      const messages = yield* SessionV2.Service.use((session) => session.messages({ sessionID: chat.id })).pipe(
        Effect.provide(
          LayerNode.compile(SessionV2.node, [
            [SessionExecution.node, SessionExecution.noopLayer],
            [LocationServiceMap.node, locationServiceMapLayer],
          ]),
        ),
      )
      const { db } = yield* Database.Service
      const row = yield* db
        .select()
        .from(SessionMessageTable)
        .where(eq(SessionMessageTable.session_id, chat.id))
        .get()
        .pipe(Effect.orDie)
      expect(messages.find((message) => message.type === "user")).toMatchObject({ type: "user", text: "hello v2" })
      expect(typeof row?.data.time.created).toBe("number")
      expect(messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: "synthetic", text: expect.stringContaining("Called the Read tool") }),
          expect.objectContaining({ type: "synthetic", text: "note content" }),
        ]),
      )
    }),
  { trusted: true, config: cfg },
)

it.instance("static loop returns assistant text through local provider", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Prompt provider",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })

    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })

    yield* llm.text("world")

    const result = yield* prompt.loop({ sessionID: session.id })
    expect(result.info.role).toBe("assistant")
    expect(result.parts.some((part) => part.type === "text" && part.text === "world")).toBe(true)
    expect(yield* llm.hits).toHaveLength(1)
    expect(yield* llm.pending).toBe(0)
  }),
)

it.instance("static loop consumes queued replies across turns", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Prompt provider turns",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })

    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello one" }],
    })

    yield* llm.text("world one")

    const first = yield* prompt.loop({ sessionID: session.id })
    expect(first.info.role).toBe("assistant")
    expect(first.parts.some((part) => part.type === "text" && part.text === "world one")).toBe(true)

    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello two" }],
    })

    yield* llm.text("world two")

    const second = yield* prompt.loop({ sessionID: session.id })
    expect(second.info.role).toBe("assistant")
    expect(second.parts.some((part) => part.type === "text" && part.text === "world two")).toBe(true)

    expect(yield* llm.hits).toHaveLength(2)
    expect(yield* llm.pending).toBe(0)
  }),
)

it.instance("loop continues when finish is tool-calls", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    yield* llm.tool("first", { value: "first" })
    yield* llm.text("second")

    const result = yield* prompt.loop({ sessionID: session.id })
    expect(yield* llm.calls).toBe(2)
    expect(result.info.role).toBe("assistant")
    if (result.info.role === "assistant") {
      expect(result.parts.some((part) => part.type === "text" && part.text === "second")).toBe(true)
      expect(result.info.finish).toBe("stop")
    }
  }),
)

it.instance("loop continues after a missing-file read with a valid read and final response", () =>
  Effect.gen(function* () {
    const setup = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Read recovery",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    const missing = path.join(setup.dir, "does-not-exist.txt")
    const valid = path.join(setup.dir, "available.txt")
    yield* writeText(valid, "native read recovery content\n")
    expect(yield* Effect.promise(() => Bun.file(missing).exists())).toBe(false)

    yield* setup.llm.tool("read", { filePath: missing })
    yield* setup.llm.tool("read", { filePath: valid })
    yield* setup.llm.text("Recovered from the missing file.")
    const result = yield* prompt.prompt({
      sessionID: session.id,
      model: ref,
      agent: "build",
      parts: [{ type: "text", text: "Read the requested file and recover if it is missing." }],
    })

    const reads = (yield* MessageV2.filterCompactedEffect(session.id))
      .flatMap((message) => message.parts)
      .filter((part): part is SessionV1.ToolPart => part.type === "tool" && part.tool === "read")
    expect(reads).toHaveLength(2)
    expect(reads[0]).toMatchObject({
      state: {
        status: "error",
        input: { filePath: missing },
        error: expect.stringContaining(`File not found: ${missing}`),
      },
    })
    expect(reads[1]).toMatchObject({
      state: {
        status: "completed",
        input: { filePath: valid },
        output: expect.stringContaining("native read recovery content"),
      },
    })
    const inputs = yield* setup.llm.inputs
    expect(inputs).toHaveLength(3)
    expect(inputs[1].messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "tool",
          tool_call_id: reads[0].callID,
          content: expect.stringContaining(`File not found: ${missing}`),
        }),
      ]),
    )
    expect(inputs[2].messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: "tool",
          tool_call_id: reads[1].callID,
          content: expect.stringContaining("native read recovery content"),
        }),
      ]),
    )
    expect(result.info).toMatchObject({ role: "assistant", finish: "stop" })
    expect(result.parts).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "text", text: "Recovered from the missing file." })]),
    )
    expect(yield* setup.llm.pending).toBe(0)
    expect(yield* setup.llm.misses).toEqual([])
  }),
)

it.instance("one prompt task signal spans provider requests and ends before the run returns", () =>
  Effect.gen(function* () {
    const setup = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const registry = yield* ToolRegistry.Service
    const { read } = yield* registry.named()
    const original = read.execute
    const seen: { abort: AbortSignal; taskAbort?: AbortSignal }[] = []
    read.execute = (args, context) =>
      Effect.gen(function* () {
        expect(context.taskAbort).toBeDefined()
        expect(context.taskAbort?.aborted).toBe(false)
        if (seen.length) {
          expect(seen[0]!.abort.aborted).toBe(true)
          expect(context.taskAbort).toBe(seen[0]!.taskAbort)
          expect(context.abort).not.toBe(seen[0]!.abort)
        }
        seen.push({ abort: context.abort, taskAbort: context.taskAbort })
        return yield* original(args, context)
      })
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        read.execute = original
      }),
    )
    const session = yield* sessions.create({
      title: "Task signal",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    const file = path.join(setup.dir, "task-signal.txt")
    yield* writeText(file, "owned task signal fixture")
    yield* setup.llm.tool("read", { filePath: file })
    yield* setup.llm.tool("read", { filePath: file })
    yield* setup.llm.text("Read twice.")
    yield* prompt.prompt({
      sessionID: session.id,
      model: ref,
      agent: "build",
      parts: [{ type: "text", text: "Read the requested file and recover if it is missing." }],
    })
    expect(seen).toHaveLength(2)
    expect(seen[0]!.taskAbort).toBe(seen[1]!.taskAbort)
    expect(seen.every((value) => value.abort.aborted && value.taskAbort?.aborted)).toBe(true)
    expect(yield* setup.llm.pending).toBe(0)
  }),
)

it.instance("Stop is remembered for the computer, the end of a run is not", () =>
  Effect.gen(function* () {
    const setup = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const computer = yield* ComputerSession.Service
    const session = yield* sessions.create({ title: "Stop", permission: [] })
    yield* setup.llm.text("Done.")
    const answer = yield* prompt.prompt({
      sessionID: session.id,
      model: ref,
      agent: "build",
      parts: [{ type: "text", text: "Say when you are done." }],
    })
    expect(yield* computer.haltedAt(session.id)).toBeUndefined()
    // Between two answers, so no message carries a mark of it.
    yield* prompt.cancel(session.id)
    expect(yield* computer.haltedAt(session.id)).toBeGreaterThanOrEqual(answer.info.time.created)
  }),
)

it.instance("glob tool keeps instance context during prompt runs", () =>
  Effect.gen(function* () {
    const { dir, llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Glob context",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    const file = path.join(dir, "probe.txt")
    yield* writeText(file, "probe")

    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "find text files" }],
    })
    yield* llm.tool("glob", { pattern: "**/*.txt" })
    yield* llm.text("done")

    const result = yield* prompt.loop({ sessionID: session.id })
    expect(result.info.role).toBe("assistant")

    const msgs = yield* MessageV2.filterCompactedEffect(session.id)
    const tool = msgs
      .flatMap((msg) => msg.parts)
      .find(
        (part): part is CompletedToolPart =>
          part.type === "tool" && part.tool === "glob" && part.state.status === "completed",
      )
    if (!tool) return

    // Glob lists paths relative to the session's directory, so the bare name shows it searched there.
    expect(tool.state.output).toContain(path.relative(dir, file))
    expect(tool.state.output).not.toContain("No context found for instance")
    expect(result.parts.some((part) => part.type === "text" && part.text === "done")).toBe(true)
  }),
)

// Vector lets the model send an edit and the check that verifies it in one response. The check must still run, and run
// on the edited file, whichever order the model wrote the two calls in.
for (const order of [
  ["edit", "bash"],
  ["bash", "edit"],
] as const)
  unix(
    `an edit and its check in one response: the check runs after the edit (${order.join(", ")})`,
    () =>
      Effect.gen(function* () {
        const { llm, dir } = yield* useServerConfig(providerCfg)
        const prompt = yield* SessionPrompt.Service
        const sessions = yield* Session.Service
        const file = path.join(dir, "value.txt")
        yield* writeText(file, "before\n")
        const session = yield* sessions.create({
          title: "Pinned",
          permission: [{ permission: "*", pattern: "*", action: "allow" }],
        })
        yield* seen(session.id, file)
        const calls = {
          edit: { filePath: file, oldString: "before", newString: "after" },
          bash: { command: "cat value.txt", description: "Show the value" },
        }
        yield* llm.push(reply().tool(order[0], calls[order[0]]).tool(order[1], calls[order[1]]))
        yield* llm.text("done")

        yield* prompt.prompt({
          sessionID: session.id,
          agent: "build",
          model: ref,
          parts: [{ type: "text", text: "Change the value to after and check it" }],
        })

        const parts = (yield* MessageV2.filterCompactedEffect(session.id)).flatMap((msg) => msg.parts)
        const completed = (name: string) =>
          parts.find(
            (part): part is CompletedToolPart =>
              part.type === "tool" && part.tool === name && part.state.status === "completed",
          )
        expect(completed("edit")).toBeDefined()
        expect(completed("bash")?.state.output).toContain("after")
        expect(completed("bash")?.state.output).not.toContain("before")
        // One response for the edit and its check, one for the reply.
        expect(yield* llm.hits).toHaveLength(2)
      }),
    30_000,
  )

it.instance("loop continues when finish is stop but assistant has tool parts", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    yield* llm.push(reply().tool("first", { value: "first" }).stop())
    yield* llm.text("second")

    const result = yield* prompt.loop({ sessionID: session.id })
    expect(yield* llm.calls).toBe(2)
    expect(result.info.role).toBe("assistant")
    if (result.info.role === "assistant") {
      expect(result.parts.some((part) => part.type === "text" && part.text === "second")).toBe(true)
      expect(result.info.finish).toBe("stop")
    }
  }),
)

it.instance("failed subtask preserves metadata on error tool state", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig((url) => ({
      ...providerCfg(url),
      agent: {
        general: {
          model: "lmstudio/missing-model",
        },
      },
    }))
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    yield* llm.tool("task", {
      description: "inspect bug",
      prompt: "look into the cache key path",
      subagent_type: "general",
    })
    yield* llm.text("done")
    const msg = yield* user(chat.id, "hello")
    yield* addSubtask(chat.id, msg.id)

    const result = yield* prompt.loop({ sessionID: chat.id })
    expect(result.info.role).toBe("assistant")
    expect(yield* llm.calls).toBe(2)

    const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
    const taskMsg = msgs.find((item) => item.info.role === "assistant" && item.info.agent === "general")
    expect(taskMsg?.info.role).toBe("assistant")
    if (!taskMsg || taskMsg.info.role !== "assistant") return

    const tool = errorTool(taskMsg.parts)
    if (!tool) return

    expect(tool.state.error).toContain("Tool execution failed")
    expect(tool.state.metadata).toBeDefined()
    expect(tool.state.metadata?.sessionId).toBeDefined()
    expect(tool.state.metadata?.model).toEqual({
      providerID: ProviderV2.ID.make("lmstudio"),
      modelID: ModelV2.ID.make("missing-model"),
    })
  }),
)

it.instance("subtask child inherits parent session external_directory allow", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Parent",
      permission: [{ permission: "external_directory", pattern: "/tmp/allowed/*", action: "allow" }],
    })
    yield* llm.text("done")
    const msg = yield* user(chat.id, "hello")
    yield* addSubtask(chat.id, msg.id)

    yield* prompt.loop({ sessionID: chat.id })

    const kids = yield* sessions.children(chat.id)
    expect(kids).toHaveLength(1)
    const child = kids[0]!
    const rules = child.permission ?? []
    expect(rules).toEqual(
      expect.arrayContaining([{ permission: "external_directory", pattern: "/tmp/allowed/*", action: "allow" }]),
    )
    expect(Permission.evaluate("external_directory", "/tmp/allowed/file", rules).action).toBe("allow")
    expect(Permission.evaluate("task", "anything", rules).action).toBe("deny")
  }),
)

noLLMServer.instance("prompt tools replace previous prompt tool rules", () =>
  Effect.gen(function* () {
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({ title: "Prompt tools" })

    yield* prompt.prompt({
      sessionID: session.id,
      model: ref,
      agent: "build",
      noReply: true,
      tools: { bash: false },
      parts: [{ type: "text", text: "first" }],
    })
    yield* prompt.prompt({
      sessionID: session.id,
      model: ref,
      agent: "build",
      noReply: true,
      tools: { read: true },
      parts: [{ type: "text", text: "second" }],
    })

    const reloaded = yield* sessions.get(session.id)
    expect(reloaded.permission).toEqual([{ permission: "read", pattern: "*", action: "allow" }])
    expect(Permission.evaluate("bash", "anything", reloaded.permission ?? []).action).toBe("ask")
  }),
)

it.instance(
  "running subtask preserves metadata after tool-call transition",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* llm.hang
      const msg = yield* user(chat.id, "hello")
      yield* addSubtask(chat.id, msg.id)

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)

      const tool = yield* pollWithTimeout(
        Effect.gen(function* () {
          const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
          const taskMsg = msgs.find((item) => item.info.role === "assistant" && item.info.agent === "general")
          const tool = taskMsg?.parts.find((part): part is SessionV1.ToolPart => part.type === "tool")
          if (tool?.state.status === "running" && tool.state.metadata?.sessionId) return tool
        }),
        "timed out waiting for running subtask metadata",
      )

      if (tool.state.status !== "running") return
      expect(typeof tool.state.metadata?.sessionId).toBe("string")
      expect(tool.state.title).toBeDefined()
      expect(tool.state.metadata?.model).toBeDefined()

      yield* prompt.cancel(chat.id)
      yield* Fiber.await(fiber)
    }),
  5_000,
)

it.instance(
  "running task tool preserves metadata after tool-call transition",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.tool("task", {
        background: false,
        description: "inspect bug",
        prompt: "look into the cache key path",
        subagent_type: "general",
      })
      yield* llm.hang
      yield* user(chat.id, "hello", "build", "thorough")

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)

      const tool = yield* pollWithTimeout(
        Effect.gen(function* () {
          const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
          const assistant = msgs.findLast((item) => item.info.role === "assistant" && item.info.agent === "build")
          const tool = assistant?.parts.find(
            (part): part is SessionV1.ToolPart => part.type === "tool" && part.tool === "task",
          )
          if (tool?.state.status === "running" && tool.state.metadata?.sessionId) return tool
        }),
        "timed out waiting for running task metadata",
      )

      if (tool.state.status !== "running") return
      expect(typeof tool.state.metadata?.sessionId).toBe("string")
      expect(tool.state.title).toBe("inspect bug")
      expect(tool.state.metadata?.model).toBeDefined()

      yield* prompt.cancel(chat.id)
      yield* Fiber.await(fiber)
    }),
  10_000,
)

it.instance("loop sets status to busy then idle", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const status = yield* SessionStatus.Service

    yield* llm.hang

    const chat = yield* sessions.create({})
    yield* user(chat.id, "hi")

    const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    yield* llm.wait(1)
    expect((yield* status.get(chat.id)).type).toBe("busy")
    yield* prompt.cancel(chat.id)
    yield* Fiber.await(fiber)
    expect((yield* status.get(chat.id)).type).toBe("idle")
  }),
)

// Cancel semantics

finishingSnapshots.instance(
  "cancel waits for a completed step's closing snapshot and patch",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* llm.text("done")
      const run = yield* prompt
        .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "hello" }] })
        .pipe(Effect.forkChild)
      yield* Effect.promise(() => closingSnapshot.entered.promise)
      const stopping = yield* prompt.cancel(chat.id).pipe(Effect.forkChild)
      // Let cancellation reach the run while its closing snapshot is held.
      yield* Effect.sleep("20 millis")
      expect(stopping.pollUnsafe()).toBeUndefined()
      closingSnapshot.release.resolve()
      yield* Fiber.join(stopping)
      yield* Fiber.join(run)
      const parts = (yield* sessions.messages({ sessionID: chat.id })).flatMap((message) => message.parts)
      expect(parts.find((part) => part.type === "step-finish")).toMatchObject({ snapshot: "closing" })
      expect(parts.find((part) => part.type === "patch")).toMatchObject({ hash: "opening", files: ["/changed.txt"] })
    }).pipe(Effect.ensuring(Effect.sync(() => closingSnapshot.release.resolve()))),
  30_000,
)

finishingSnapshots.instance(
  "a message sent right after a stop is answered by its own run, not ended with the one that still closes",
  () =>
    Effect.gen(function* () {
      Object.assign(closingSnapshot, { entered: defer<void>(), release: defer<void>(), tracks: 0 })
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* llm.text("done")
      yield* llm.text("answered")
      const run = yield* prompt
        .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "hello" }] })
        .pipe(Effect.forkChild)
      yield* Effect.promise(() => closingSnapshot.entered.promise)
      const stopping = yield* prompt.cancel(chat.id).pipe(Effect.forkChild)
      yield* Effect.sleep("20 millis")
      const next = yield* joinRun(chat.id, "and now this")
      expect(stopping.pollUnsafe()).toBeUndefined()
      closingSnapshot.release.resolve()
      yield* Fiber.join(stopping)
      yield* Fiber.await(run)
      yield* Fiber.join(next)
      const stored = yield* sessions.messages({ sessionID: chat.id })
      const asked = stored.filter((message) => message.info.role === "user").at(-1)
      expect(asked?.parts).toMatchObject([{ type: "text", text: "and now this" }])
      const replies = stored.filter(
        (message) => message.info.role === "assistant" && message.info.parentID === asked?.info.id,
      )
      expect(replies).toHaveLength(1)
      expect(replies[0]?.info).not.toHaveProperty("error")
      expect(replies[0]?.parts).toContainEqual(expect.objectContaining({ type: "text", text: "answered" }))
    }).pipe(Effect.ensuring(Effect.sync(() => closingSnapshot.release.resolve()))),
  30_000,
)

finishingSnapshots.instance(
  "a budget sent with a message right after a stop holds for the run that answers it",
  () =>
    Effect.gen(function* () {
      Object.assign(closingSnapshot, { entered: defer<void>(), release: defer<void>(), tracks: 0 })
      const { llm } = yield* useServerConfig(pricedCfg({ input: 0, output: 100 }))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const guard = yield* SpendGuard.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.text("done")
      // Each step costs $0.10.
      yield* llm.push(reply().tool("glob", { pattern: "*" }).usage({ input: 100, output: 1000 }))
      yield* llm.text("never requested")
      const run = yield* prompt
        .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "hello" }] })
        .pipe(Effect.forkChild)
      yield* Effect.promise(() => closingSnapshot.entered.promise)
      const stopping = yield* prompt.cancel(chat.id).pipe(Effect.forkChild)
      yield* Effect.sleep("20 millis")
      const next = yield* joinRun(chat.id, "and now this", { usd: 0.05 })
      expect(stopping.pollUnsafe()).toBeUndefined()
      closingSnapshot.release.resolve()
      yield* Fiber.join(stopping)
      yield* Fiber.await(run)
      const answer = yield* Fiber.join(next)
      expect(budgetStop(answer.info)).toMatchObject({ reason: "cap", capUsd: 0.05 })
      expect(yield* guard.snapshot(chat.id)).toMatchObject({ budget: { usd: 0.05 }, steps: 1 })
      expect(yield* llm.pending).toBe(1)
    }).pipe(Effect.ensuring(Effect.sync(() => closingSnapshot.release.resolve()))),
  60_000,
)

// Over a slow connection its ID can be older than the reply that ends the stopped run.
for (const slow of [false, true])
  it.instance(
    `a message sent after a stop is answered, also when it meets the run that ends what was stopped${slow ? ", which began while it was on its way" : ""}`,
    () =>
      Effect.gen(function* () {
        const { llm } = yield* useServerConfig(providerCfg)
        const prompt = yield* SessionPrompt.Service
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Pinned" })
        const send = (text: string, messageID?: MessageID) =>
          prompt
            .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }], messageID })
            .pipe(Effect.forkChild)
        yield* llm.hang
        yield* llm.text("answered")
        const running = yield* send("count")
        yield* llm.wait(1)
        const joined = yield* joinRun(chat.id, "and this")
        const ids = slow ? [MessageID.ascending(), MessageID.ascending()] : []
        const first = yield* prompt.cancel(chat.id).pipe(Effect.forkChild)
        // The second stop comes while this one is still taken in.
        const stopped = yield* send("no, that", ids[0])
        const second = yield* prompt.cancel(chat.id).pipe(Effect.forkChild)
        const last = yield* send("and now this", ids[1])
        yield* Effect.all([first, second].map(Fiber.await))
        yield* Effect.all([running, joined, stopped, last].map(Fiber.await))
        const stored = yield* sessions.messages({ sessionID: chat.id })
        const replies = (text: string) => {
          const sent = stored.find((message) =>
            message.parts.some((part) => part.type === "text" && part.text === text),
          )
          return stored.filter(
            (message) => message.info.role === "assistant" && message.info.parentID === sent?.info.id,
          )
        }
        expect(replies("no, that")).toMatchObject([{ info: { error: { name: "MessageAbortedError" } } }])
        expect(replies("and now this")).toHaveLength(1)
        expect(replies("and now this")[0]?.parts).toContainEqual(
          expect.objectContaining({ type: "text", text: "answered" }),
        )
      }),
  )

it.instance("cancel interrupts loop and resolves with an assistant message", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    yield* seed(chat.id)

    yield* llm.hang

    yield* user(chat.id, "more")

    const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    yield* llm.wait(1)
    yield* waitForBusy(chat.id)
    yield* prompt.cancel(chat.id)
    const exit = yield* Fiber.await(fiber)
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      expect(exit.value.info.role).toBe("assistant")
    }
  }),
)

it.instance(
  "a stop while a message is taken in keeps it and sends nothing, and the next message is answered",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const status = yield* SessionStatus.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const send = (text: string, options?: SessionPrompt.PromptOptions) =>
        prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] }, options)
      const stop = { accepted: prompt.cancel(chat.id) }

      const held = yield* send("hold this back", stop)
      expect(yield* llm.hits).toHaveLength(0)
      expect(held.info).toMatchObject({ role: "assistant", error: { name: "MessageAbortedError" } })
      const stored = yield* sessions.messages({ sessionID: chat.id })
      expect(stored.map((message) => message.info.role)).toEqual(["user", "assistant"])
      expect(stored[0].parts).toMatchObject([{ type: "text", text: "hold this back" }])
      expect((yield* status.get(chat.id)).type).toBe("idle")

      // One sent while a run is going is not answered either when the stop ends that run.
      yield* llm.hang
      const running = yield* send("go on").pipe(Effect.forkChild)
      yield* llm.wait(1)
      yield* send("and this", stop)
      yield* Fiber.join(running)
      expect(yield* llm.hits).toHaveLength(1)

      yield* llm.text("answered")
      const next = yield* send("now")
      expect(next.parts).toContainEqual(expect.objectContaining({ type: "text", text: "answered" }))
      expect(JSON.stringify((yield* llm.hits).at(-1)?.body)).toContain("hold this back")
    }),
  30_000,
)

unix(
  "a stop while a command's snippet runs keeps its message and sends nothing",
  () =>
    Effect.gen(function* () {
      const { dir, llm } = yield* useServerConfig((url) => ({
        ...providerCfg(url),
        command: { wait: { template: "Look at !`: > started; until [ -e go ]; do sleep 0.05; done; printf this`" } },
      }))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const run = yield* prompt
        .command({ sessionID: chat.id, command: "wait", arguments: "", model: "lmstudio/test-model" })
        .pipe(Effect.forkChild)
      yield* pollWithTimeout(
        Effect.promise(async () => ((await Bun.file(path.join(dir, "started")).exists()) ? true : undefined)),
        "the snippet never started",
        "20 seconds",
      )
      yield* prompt.cancel(chat.id)
      yield* writeText(path.join(dir, "go"), "")
      const held = yield* Fiber.join(run)
      expect(yield* llm.hits).toHaveLength(0)
      expect(held.info).toMatchObject({ role: "assistant", error: { name: "MessageAbortedError" } })
      const stored = yield* sessions.messages({ sessionID: chat.id })
      expect(stored[0].parts).toMatchObject([{ type: "text", text: "Look at this" }])
    }),
  { git: true },
  30_000,
)

it.instance("a stop ends each message its run had not read yet, so none is left without an answer", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const run = yield* SessionRunState.Service
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    yield* llm.hang
    const running = yield* prompt
      .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "count" }] })
      .pipe(Effect.forkChild)
    yield* llm.wait(1)
    yield* waitForBusy(chat.id)
    const joined = [yield* joinRun(chat.id, "and then this"), yield* joinRun(chat.id, "and that")]

    // Once the stop has returned, the conversation says how each of them ended.
    yield* prompt.cancel(chat.id)
    // The app takes what was not read back into its queue now, which a conversation that works would refuse.
    yield* run.assertNotBusy(chat.id)
    const stored = yield* sessions.messages({ sessionID: chat.id })
    const asked = stored.filter((message) => message.info.role === "user")
    expect(asked).toHaveLength(3)
    asked.forEach((message) =>
      expect(
        stored.filter((item) => item.info.role === "assistant" && item.info.parentID === message.info.id),
      ).toMatchObject([{ info: { error: { name: "MessageAbortedError" } } }]),
    )
    yield* Effect.all([Fiber.await(running), ...joined.map(Fiber.await)])
    expect((yield* sessions.messages({ sessionID: chat.id })).length).toBe(6)
    expect(yield* llm.calls).toBe(1)

    // The next message is answered, and the agent sees what it had not read.
    yield* llm.text("answered")
    const next = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: ref,
      parts: [{ type: "text", text: "now" }],
    })
    expect(next.parts).toContainEqual(expect.objectContaining({ type: "text", text: "answered" }))
    expect(JSON.stringify((yield* llm.hits).at(-1)?.body)).toContain("and then this")
  }),
)

it.instance("a stop during a compaction also ends a message that was sent just before it", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const compaction = yield* SessionCompaction.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    let go = () => {}
    yield* llm.push(
      raw({
        head: [{ choices: [{ delta: { content: "one, two" } }] }],
        wait: new Promise<void>((resolve) => (go = resolve)),
        tail: [{ choices: [{ delta: {}, finish_reason: "stop" }] }],
      }),
    )
    yield* llm.hang
    const running = yield* prompt
      .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "count" }] })
      .pipe(Effect.forkChild)
    yield* llm.wait(1)
    const joined = yield* joinRun(chat.id, "and this")
    yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
    go()
    // The summary is being written: it is stored behind the message, and answers nothing.
    yield* llm.wait(2)
    yield* prompt.cancel(chat.id)
    yield* Effect.all([Fiber.await(running), Fiber.await(joined)])
    const stored = yield* sessions.messages({ sessionID: chat.id })
    const sent = stored.find((message) =>
      message.parts.some((part) => part.type === "text" && part.text === "and this"),
    )!.info.id
    expect(stored.some((message) => message.info.role === "assistant" && message.info.summary)).toBe(true)
    expect(
      stored.filter((message) => message.info.role === "assistant" && message.info.parentID === sent),
    ).toMatchObject([{ info: { error: { name: "MessageAbortedError" } } }])
  }),
)

for (const when of ["while its summary is written", "during the reply it waits for"] as const)
  it.instance(`a compaction stopped ${when} is over, and the next message is answered from the whole conversation`, () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const compaction = yield* SessionCompaction.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const send = (text: string) =>
        prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
      for (const text of ["zero", "one", "two"]) {
        yield* llm.text(`reply ${text}`)
        yield* send(text)
      }
      yield* llm.push(reply().text("cut off").hang())
      const compact = compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
      const running =
        when === "while its summary is written"
          ? yield* compact.pipe(Effect.andThen(prompt.loop({ sessionID: chat.id })), Effect.forkChild)
          : yield* send("count").pipe(Effect.forkChild)
      yield* llm.wait(4)
      if (when === "during the reply it waits for") yield* compact
      yield* prompt.cancel(chat.id)
      yield* Fiber.await(running)
      // Once the stop has returned, the conversation says how it ended.
      const stopped = yield* sessions.messages({ sessionID: chat.id })
      const asked = stopped.find((message) => message.parts.some((part) => part.type === "compaction"))!.info.id
      expect(
        stopped.filter((message) => message.info.role === "assistant" && message.info.parentID === asked),
      ).toMatchObject([{ info: { summary: true, error: { name: "MessageAbortedError" } } }])

      yield* llm.text("answered")
      expect((yield* send("now")).parts).toContainEqual(expect.objectContaining({ type: "text", text: "answered" }))
      const inputs = yield* llm.inputs
      expect(inputs).toHaveLength(5)
      const wire = JSON.stringify(inputs[4]!.messages)
      expect(wire).toContain("reply zero")
      expect(wire).not.toContain("What did we do so far?")
    }),
  )

finishingSnapshots.instance(
  "a compaction asked for right after a stop is not ended with the run that still closes",
  () =>
    Effect.gen(function* () {
      Object.assign(closingSnapshot, { entered: defer<void>(), release: defer<void>(), tracks: 0 })
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const compaction = yield* SessionCompaction.Service
      const state = yield* SessionRunState.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* llm.text("done")
      yield* llm.text("the summary")
      const run = yield* prompt
        .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "hello" }] })
        .pipe(Effect.forkChild)
      yield* Effect.promise(() => closingSnapshot.entered.promise)
      const stopping = yield* prompt.cancel(chat.id).pipe(Effect.forkChild)
      yield* pollWithTimeout(
        state.assertNotBusy(chat.id).pipe(
          Effect.as(true),
          Effect.catch(() => Effect.succeed(undefined)),
        ),
        "the stop never reached the run",
      )
      yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
      expect(stopping.pollUnsafe()).toBeUndefined()
      closingSnapshot.release.resolve()
      yield* Fiber.join(stopping)
      yield* Fiber.await(run)
      const summary = yield* prompt.loop({ sessionID: chat.id })
      expect(summary.info).toMatchObject({ summary: true, finish: "stop" })
      expect(summary.info).not.toHaveProperty("error")
    }).pipe(Effect.ensuring(Effect.sync(() => closingSnapshot.release.resolve()))),
  30_000,
)

it.instance("a message stored while a reply was being prepared is asked behind that reply, as the model read it", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    let go = () => {}
    yield* llm.push(
      raw({
        head: [{ choices: [{ delta: { content: "one, two" } }] }],
        wait: new Promise<void>((resolve) => (go = resolve)),
        tail: [{ choices: [{ delta: {}, finish_reason: "stop" }] }],
      }),
    )
    const running = yield* prompt
      .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "count" }] })
      .pipe(Effect.forkChild)
    yield* llm.wait(1)
    // A helper's note, say, that was stored after the step read the conversation and before it began its reply.
    const asked = (yield* sessions.messages({ sessionID: chat.id })).find((message) => message.info.role === "user")!
    const note = yield* sessions.updateMessage({ ...asked.info, id: MessageID.make(`${asked.info.id}z`) })
    yield* sessions.updatePart({
      id: PartID.ascending(),
      messageID: note.id,
      sessionID: chat.id,
      type: "text",
      text: "and stop at two",
    })
    yield* llm.text("stopped")
    go()
    yield* Fiber.join(running)

    const inputs = yield* llm.inputs
    expect(inputs).toHaveLength(2)
    // Current models refuse a request that ends with a reply, and one that changes what stood before a reply.
    const wire = (inputs[1]!.messages as { role: string; content: unknown }[]).filter(
      (message) => message.role !== "system",
    )
    expect(wire.map((message) => message.role)).toEqual(["user", "assistant", "user"])
    expect(JSON.stringify(wire[1])).toContain("one, two")
    expect(JSON.stringify(wire[2])).toContain("and stop at two")
  }),
)

for (const first of ["message", "compaction"] as const)
  it.instance(`a message sent during a reply is answered when a compaction is asked for too, the ${first} first`, () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const compaction = yield* SessionCompaction.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      // Two turns before it, so the summary has something to cover and something to keep.
      for (const text of ["zero", "one"]) {
        yield* llm.text(`reply ${text}`)
        yield* prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
      }
      let go = () => {}
      yield* llm.push(
        raw({
          head: [{ choices: [{ delta: { content: "one, two" } }] }],
          wait: new Promise<void>((resolve) => (go = resolve)),
          tail: [{ choices: [{ delta: {}, finish_reason: "stop" }] }],
        }),
      )
      yield* llm.text("the summary")
      yield* llm.text("the answer")
      const running = yield* prompt
        .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "count" }] })
        .pipe(Effect.forkChild)
      yield* llm.wait(3)
      const compact = compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
      if (first === "compaction") yield* compact
      const joined = yield* joinRun(chat.id, "and this")
      if (first === "message") yield* compact
      go()
      yield* Effect.all([Fiber.await(running), Fiber.await(joined)])

      const inputs = yield* llm.inputs
      expect(inputs).toHaveLength(5)
      expect(JSON.stringify(inputs[4]!.messages)).toContain("the summary")
      const wire = inputs[4]!.messages as { role: string; content: unknown }[]
      expect(wire.at(-1)!.role).toBe("user")
      const stored = yield* sessions.messages({ sessionID: chat.id })
      const sent = stored.find((message) =>
        message.parts.some((part) => part.type === "text" && part.text === "and this"),
      )!.info.id
      expect(
        stored.filter(
          (message) =>
            message.info.role === "assistant" && !message.info.summary && message.info.parentID >= sent,
        ),
      ).toMatchObject([{ parts: expect.arrayContaining([expect.objectContaining({ text: "the answer" })]) }])
      // The summary took the place of what it covers, and does not cover what came after it was asked for.
      expect(JSON.stringify(wire)).not.toContain("reply zero")
      if (first === "compaction") {
        expect(JSON.stringify(inputs[3]!.messages)).not.toContain("and this")
        expect(JSON.stringify(wire.at(-1))).toContain("and this")
      }
    }),
  )

// The test model and one more, for a person who changes the model in the middle of a conversation.
const other = { providerID: ref.providerID, modelID: ModelV2.ID.make("other-model") }
const twoModels = (url: string) => {
  const base = providerCfg(url)
  const lmstudio = base.provider.lmstudio
  return {
    ...base,
    provider: {
      ...base.provider,
      lmstudio: {
        ...lmstudio,
        models: { ...lmstudio.models, "other-model": { ...lmstudio.models["test-model"], id: "other-model" } },
      },
    },
  }
}
const full = { input: 99_000, output: 900 }
// A conversation that a summary can shorten: under 4,096 tokens none is written, whatever the provider counts.
const zero = `zero ${"and more ".repeat(2_500)}`

for (const auto of [false, true])
  it.instance(
    `after ${auto ? "an automatic" : "a"} compaction failed the next message is answered on the model it was sent with`,
    () =>
      Effect.gen(function* () {
        const { llm } = yield* useServerConfig(twoModels)
        const prompt = yield* SessionPrompt.Service
        const sessions = yield* Session.Service
        const compaction = yield* SessionCompaction.Service
        const chat = yield* sessions.create({ title: "Pinned" })
        const send = (text: string, model = ref) =>
          prompt.prompt({ sessionID: chat.id, agent: "build", model, parts: [{ type: "text", text }] })
        // The summary would cover the first turn and keep the later ones.
        for (const text of [zero, "one"]) {
          yield* llm.text(`reply ${text.slice(0, 4)}`)
          yield* send(text)
        }
        if (auto) yield* llm.push(reply().text("reply two").tool("glob", { pattern: "*" }).usage(full))
        if (!auto) yield* llm.text("reply two")
        const refused = { error: { message: "no credit for this model" } }
        if (auto) yield* llm.error(402, refused)
        yield* send("two")
        if (!auto) {
          yield* llm.error(402, refused)
          yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
          yield* prompt.loop({ sessionID: chat.id })
        }
        expect(yield* llm.calls).toBe(4)

        // The conversation is still too long for the automatic one, so a summary is written first, on the new model.
        if (auto) yield* llm.text("the summary")
        yield* llm.text("answered")
        const answer = yield* send("three", other)
        expect(answer.parts).toContainEqual(expect.objectContaining({ type: "text", text: "answered" }))
        const inputs = yield* llm.inputs
        expect(inputs.slice(4).map((input) => input.model)).toEqual(
          auto ? ["other-model", "other-model"] : ["other-model"],
        )
        const wire = (inputs.at(-1)!.messages as { role: string; content: unknown }[]).filter(
          (message) => message.role !== "system",
        )
        // Nothing stands for the failed one, and nothing is lost to it.
        expect(JSON.stringify(wire).split("What did we do so far?")).toHaveLength(auto ? 2 : 1)
        expect(JSON.stringify(inputs[4]!.messages)).toContain("reply zero")
        expect(JSON.stringify(wire)).toContain("three")
      }),
  )

it.instance("a message ends with the reason when the conversation is too long and each summary of it fails", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const send = (text: string) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    yield* llm.text("reply zero")
    yield* send(zero)
    yield* llm.push(reply().text("reply one").tool("glob", { pattern: "*" }).usage(full))
    for (const _ of [0, 1, 2]) yield* llm.error(402, { error: { message: "no credit for this model" } })
    yield* llm.text("never requested")
    expect((yield* send("one")).info).toMatchObject({ summary: true, error: { name: "APIError" } })
    for (const text of ["two", "three"])
      expect((yield* send(text)).info).toMatchObject({
        summary: true,
        error: { name: "APIError", data: { message: expect.stringContaining("no credit for this model") } },
      })
    // One try for each message.
    expect(yield* llm.calls).toBe(5)
  }),
)

it.instance("a message sent just before a compaction that fails is answered all the same", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const compaction = yield* SessionCompaction.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    let go = () => {}
    yield* llm.push(
      raw({
        head: [{ choices: [{ delta: { content: "one, two" } }] }],
        wait: new Promise<void>((resolve) => (go = resolve)),
        tail: [{ choices: [{ delta: {}, finish_reason: "stop" }] }],
      }),
    )
    yield* llm.error(402, { error: { message: "no credit for this model" } })
    yield* llm.text("the answer")
    const running = yield* prompt
      .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "count" }] })
      .pipe(Effect.forkChild)
    yield* llm.wait(1)
    const joined = yield* joinRun(chat.id, "and this")
    yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
    go()
    yield* Fiber.await(running)
    expect((yield* Fiber.join(joined)).parts).toContainEqual(
      expect.objectContaining({ type: "text", text: "the answer" }),
    )
    expect(yield* llm.calls).toBe(3)
  }),
)

const tooLong = { type: "error", error: { code: "context_length_exceeded" } }
const texts = (message: SessionV1.WithParts) =>
  message.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))

it.instance("a message refused as too long goes out once behind the summary", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const chat = yield* (yield* Session.Service).create({ title: "Pinned" })
    const send = (text: string) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    // Enough turns for the summary to keep the newest ones word for word.
    for (const text of [zero, "one", "two"]) {
      yield* llm.text(`reply ${text.slice(0, 4)}`)
      yield* send(text)
    }
    yield* llm.error(400, tooLong)
    yield* llm.text("the summary")
    yield* llm.text("the answer")
    expect(texts(yield* send("count the tests"))).toEqual(["the answer"])
    const inputs = yield* llm.inputs
    expect(inputs).toHaveLength(6)
    expect(JSON.stringify(inputs[5]!.messages)).toContain("the summary")
    expect(JSON.stringify(inputs[5]!.messages).split("count the tests")).toHaveLength(2)
  }),
)

it.instance("a message that is too long for the model ends with what to do, and the next one is answered", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const chat = yield* (yield* Session.Service).create({ title: "Pinned" })
    const send = (text: string) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    yield* llm.respond((hit) =>
      Buffer.byteLength(hit.text) > 400_000
        ? httpError(400, tooLong)
        : reply()
            .text(hit.text.includes("anchored summary") ? "the summary" : "answered")
            .stop(),
    )
    const refused = yield* send(`a${"😀".repeat(110_000)}b`)
    expect(refused.info).toMatchObject({
      error: { name: "ContextOverflowError", data: { message: expect.stringContaining("Shorten your message") } },
    })
    // No summary is paid for, since there is nothing but the message. It goes out once more, for a short reply.
    expect((yield* llm.hits).map((hit) => hit.text.includes("anchored summary"))).toEqual([false, false])

    expect(texts(yield* send("one"))).toEqual(["answered"])
    const sent = (yield* llm.hits).slice(2).map((hit) => hit.text)
    expect(sent.map((text) => text.includes("anchored summary"))).toEqual([false, true, false])
    // Its middle is left out of the summary's request, and no emoji is cut in half.
    expect(sent[1]).toContain("[The middle of this message was left out here.]")
    expect(sent[1]).not.toMatch(/\\ud[89a-f]|\uFFFD/i)
    expect(sent[2]).not.toContain("😀")
  }),
)

it.instance("a conversation that the model keeps refusing as too long ends after two summaries", () =>
  Effect.gen(function* () {
    // The first summary keeps the end of the turn with the command, the second one what came after it.
    const { llm } = yield* useServerConfig((url) => ({
      ...providerCfg(url),
      compaction: { preserve_recent_tokens: 100 },
    }))
    const prompt = yield* SessionPrompt.Service
    const chat = yield* (yield* Session.Service).create({ title: "Pinned" })
    const send = (text: string) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    yield* llm.push(reply().text("at work ".repeat(100)).tool("glob", { pattern: "*" }))
    for (const text of [zero, "one"]) {
      yield* llm.text(`reply ${text.slice(0, 4)}`)
      yield* send(text)
    }
    yield* llm.respond((hit) =>
      hit.text.includes("anchored summary") ? reply().text("the summary").stop() : httpError(400, tooLong),
    )
    expect((yield* send("two")).info).toMatchObject({ error: { name: "ContextOverflowError" } })
    const sent = (yield* llm.hits).slice(3).map((hit) => hit.text.includes("anchored summary"))
    // Behind a summary nothing is counted yet, so each time it goes out once more for a short reply.
    expect(sent).toEqual([false, true, false, false, true, false, false])
  }),
)

it.instance("a finished answer over the limit is left at that, and the next message is asked word for word", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const chat = yield* (yield* Session.Service).create({ title: "Pinned" })
    const send = (text: string) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    yield* llm.push(reply().text("reply zero").usage(full).stop())
    expect(texts(yield* send(zero))).toEqual(["reply zero"])
    expect(yield* llm.calls).toBe(1)
    yield* llm.text("the summary")
    yield* llm.text("the answer")
    // More than the summary keeps of recent turns.
    const long = `${"count the tests ".repeat(3_000)}and stop there`
    expect(texts(yield* send(long))).toEqual(["the answer"])
    const inputs = yield* llm.inputs
    expect(inputs).toHaveLength(3)
    expect(JSON.stringify(inputs[1]!.messages)).not.toContain("and stop there")
    expect(JSON.stringify(inputs[2]!.messages)).toContain("the summary")
    expect(JSON.stringify(inputs[2]!.messages).split(long)).toHaveLength(2)
  }),
)

it.instance("an answer cut off over the limit goes on once behind a summary", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const chat = yield* (yield* Session.Service).create({ title: "Pinned" })
    yield* llm.push(reply().text("the first half").usage(full).finish("length"))
    yield* llm.text("the summary")
    yield* llm.push(reply().text("the second half").usage(full).finish("length"))
    const answer = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: ref,
      parts: [{ type: "text", text: "count" }],
    })
    expect(texts(answer)).toEqual(["the second half"])
    expect(yield* llm.calls).toBe(3)
  }),
)

for (const summary of ["empty", "blocked"] as const)
  it.instance(`a summary that is ${summary} takes nothing away`, () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const compaction = yield* SessionCompaction.Service
      const chat = yield* (yield* Session.Service).create({ title: "Pinned" })
      const send = (text: string) =>
        prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
      yield* llm.text("reply zero")
      yield* send("zero")
      yield* llm.push(summary === "empty" ? reply().stop() : reply().text("The person").contentFilter())
      yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
      expect((yield* prompt.loop({ sessionID: chat.id })).info).toMatchObject({
        summary: true,
        error: { name: summary === "empty" ? "APIError" : "ContentFilterError" },
      })
      yield* llm.text("the answer")
      expect(texts(yield* send("one"))).toEqual(["the answer"])
      expect(JSON.stringify((yield* llm.inputs)[2]!.messages)).toContain("reply zero")
    }),
  )

it.instance("a message behind a compaction that fails is answered on its own model, and one try is enough", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(twoModels)
    const prompt = yield* SessionPrompt.Service
    const compaction = yield* SessionCompaction.Service
    const chat = yield* (yield* Session.Service).create({ title: "Pinned" })
    const send = (text: string, model = ref) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model, parts: [{ type: "text", text }] })
    yield* llm.text("reply zero")
    yield* send("zero")
    const compact = compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
    yield* compact
    yield* llm.error(402, { error: { message: "no credit for this model" } })
    yield* llm.text("the answer")
    expect(texts(yield* send("one", other))).toEqual(["the answer"])
    expect((yield* llm.inputs).map((input) => input.model)).toEqual(["test-model", "test-model", "other-model"])

    // A run that may send nothing more leaves no error on the summary, and ends all the same.
    yield* compact
    yield* send("two").pipe(
      Effect.provideService(SessionAdmission.Current, { sessionID: chat.id, admit: () => undefined }),
    )
    expect(yield* llm.calls).toBe(3)
  }),
)

for (const own of ["gone/model", "acme/coder"])
  it.instance(
    `a summary is written on the conversation's model when the one set for it is ${own === "gone/model" ? "gone" : "kept off by zero data retention"}`,
    () =>
      Effect.gen(function* () {
        const { llm } = yield* useServerConfig((url) => ({ ...zdrConfig(url), agent: { compaction: { model: own } } }))
        const prompt = yield* SessionPrompt.Service
        const compaction = yield* SessionCompaction.Service
        const chat = yield* (yield* Session.Service).create({ title: "Pinned" })
        if (own === "acme/coder") yield* zdrOn
        yield* llm.text("reply zero")
        yield* llm.text("the summary")
        yield* prompt.prompt({
          sessionID: chat.id,
          agent: "build",
          model: ref,
          parts: [{ type: "text", text: "zero" }],
        })
        yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
        expect((yield* prompt.loop({ sessionID: chat.id })).info).toMatchObject({
          summary: true,
          finish: "stop",
          modelID: ref.modelID,
        })
        expect(yield* llm.calls).toBe(2)
      }),
    { trusted: true },
  )

it.instance(
  "a compaction asked for on a model that is not offered any more is written on the next message's",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(zdrConfig)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const compaction = yield* SessionCompaction.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const send = (text: string) =>
        prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
      yield* llm.text("reply zero")
      yield* send("zero")
      yield* compaction.create({ sessionID: chat.id, agent: "build", model: acme, auto: false })
      yield* zdrOn
      // Until a model that zero data retention allows is chosen, nothing is sent.
      yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.exit)
      expect(yield* llm.calls).toBe(1)
      expect(JSON.stringify(yield* sessions.messages({ sessionID: chat.id }))).not.toContain('"summary":true')

      yield* llm.text("the summary")
      yield* llm.text("the answer")
      expect(texts(yield* send("one"))).toEqual(["the answer"])
      expect((yield* llm.inputs).map((input) => input.model)).toEqual(["test-model", "test-model", "test-model"])
    }),
  { trusted: true },
)

const reader = { mode: "primary", prompt: "Read only.", permission: { edit: "deny", bash: "deny" } } as const
const usedTools = (input: Record<string, unknown>) =>
  (input.tools as { function: { name: string } }[]).map((tool) => tool.function.name)

for (const overflow of [false, true])
  it.instance(
    `a message sent while ${overflow ? "a request that was too long" : "a long conversation"} is summarised is answered by its own agent and model`,
    () =>
      Effect.gen(function* () {
        const { llm } = yield* useServerConfig((url) => ({ ...twoModels(url), agent: { reader } }))
        const prompt = yield* SessionPrompt.Service
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({ title: "Pinned" })
        const send = (text: string) =>
          prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
        for (const text of [zero, "one"]) {
          yield* llm.text(`reply ${text.slice(0, 4)}`)
          yield* send(text)
        }
        if (overflow) yield* llm.error(400, { type: "error", error: { code: "context_length_exceeded" } })
        if (!overflow) yield* llm.push(reply().text("at work").tool("glob", { pattern: "*" }).usage(full))
        let go = () => {}
        yield* llm.push(
          raw({
            head: [{ choices: [{ delta: { content: "the summary" } }] }],
            wait: new Promise<void>((resolve) => (go = resolve)),
            tail: [{ choices: [{ delta: {}, finish_reason: "stop" }] }],
          }),
        )
        yield* llm.text("the answer")
        const running = yield* send("two").pipe(Effect.forkChild)
        yield* llm.wait(4)
        const joined = yield* joinRun(chat.id, "and this", undefined, { agent: "reader", model: other })
        go()
        yield* Fiber.await(running)
        expect((yield* Fiber.join(joined)).parts).toContainEqual(
          expect.objectContaining({ type: "text", text: "the answer" }),
        )

        const inputs = yield* llm.inputs
        expect(inputs).toHaveLength(5)
        expect(inputs[4]!.model).toBe("other-model")
        expect(usedTools(inputs[4]!)).toContain("read")
        expect(usedTools(inputs[4]!)).not.toContain("edit")
        const wire = JSON.stringify(inputs[4]!.messages)
        expect(wire).toContain("the summary")
        expect(wire).toContain("and this")
        expect(wire).toContain("two")
        expect(wire).not.toContain("Continue if you have next steps")
      }),
  )

it.instance("a message sent before a compaction is answered by its own agent and model once the summary is written", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig((url) => ({ ...twoModels(url), agent: { reader } }))
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const compaction = yield* SessionCompaction.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const send = (text: string) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    yield* llm.text("reply zero")
    yield* send("zero")
    let go = () => {}
    yield* llm.push(
      raw({
        head: [{ choices: [{ delta: { content: "one, two" } }] }],
        wait: new Promise<void>((resolve) => (go = resolve)),
        tail: [{ choices: [{ delta: {}, finish_reason: "stop" }] }],
      }),
    )
    yield* llm.text("the summary")
    yield* llm.text("the answer")
    const running = yield* send("count").pipe(Effect.forkChild)
    yield* llm.wait(2)
    const joined = yield* joinRun(chat.id, "and this", undefined, { agent: "reader", model: other })
    yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
    go()
    yield* Effect.all([Fiber.await(running), Fiber.await(joined)])

    const inputs = yield* llm.inputs
    expect(inputs.map((input) => input.model)).toEqual(["test-model", "test-model", "test-model", "other-model"])
    expect(usedTools(inputs[3]!)).toContain("read")
    expect(usedTools(inputs[3]!)).not.toContain("edit")
    expect(JSON.stringify(inputs[3]!.messages)).toContain("and this")
  }),
)

it.instance("work goes on after a compaction asked for in the middle of it, and the results of its last step are read", () =>
  Effect.gen(function* () {
    const { llm, dir: directory } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const compaction = yield* SessionCompaction.Service
    const chat = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    const send = (text: string) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    for (const text of ["zero", "one"]) {
      yield* llm.text(`reply ${text}`)
      yield* send(text)
    }
    let go = () => {}
    // Every shell has this command, and what it prints does not stand in it.
    yield* Effect.promise(() => Bun.write(path.join(directory, "count.txt"), "42x"))
    const call = { name: "bash", arguments: JSON.stringify({ command: "cat count.txt", description: "count" }) }
    yield* llm.push(
      raw({
        head: [{ choices: [{ delta: { content: "at work" } }] }],
        wait: new Promise<void>((resolve) => (go = resolve)),
        tail: [
          { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: call }] } }] },
          { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
        ],
      }),
    )
    yield* llm.text("the summary")
    yield* llm.text("it is 42x")
    const running = yield* send("count").pipe(Effect.forkChild)
    yield* llm.wait(3)
    yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
    const looped = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    go()
    const answer = yield* Fiber.join(running)
    yield* Fiber.await(looped)
    expect(answer.parts).toContainEqual(expect.objectContaining({ type: "text", text: "it is 42x" }))
    const inputs = yield* llm.inputs
    expect(inputs).toHaveLength(5)
    const wire = inputs[4]!.messages as { role: string; content: unknown }[]
    expect(JSON.stringify(wire)).toContain("the summary")
    expect(JSON.stringify(wire.find((message) => message.role === "tool"))).toContain("42x")
    expect(wire.at(-1)!.role).toBe("user")
  }),
)

for (const work of ["finished", "left where it was"] as const)
  it.instance(`a compaction asked for while nothing runs starts no work, with the work before it ${work}`, () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const compaction = yield* SessionCompaction.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* llm.tool("glob", { pattern: "*" })
      yield* llm.text("done")
      yield* prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "count" }] })
      // As a stop leaves it that comes between two steps.
      const last = (yield* sessions.messages({ sessionID: chat.id })).at(-1)!.info.id
      if (work === "left where it was") yield* sessions.removeMessage({ sessionID: chat.id, messageID: last })
      yield* llm.text("the summary")
      yield* llm.text("never requested")
      yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
      expect((yield* prompt.loop({ sessionID: chat.id })).info).toMatchObject({ summary: true, finish: "stop" })
      expect(yield* llm.calls).toBe(3)
    }),
  )

for (const order of [
  ["command", "compaction"],
  ["compaction", "command"],
  ["compaction", "command", "compaction"],
])
  it.instance(`a command for a subagent runs beside a compaction asked for during the same reply: ${order.join(", ")}`, () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig((url) => ({
        ...providerCfg(url),
        command: { look: { template: "LOOK AT IT", subtask: true, agent: "general" } },
      }))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const compaction = yield* SessionCompaction.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      for (const text of ["zero", "one"]) {
        yield* llm.text(`reply ${text}`)
        yield* prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
      }
      let go = () => {}
      yield* llm.push(
        raw({
          head: [{ choices: [{ delta: { content: "at work" } }] }],
          wait: new Promise<void>((resolve) => (go = resolve)),
          tail: [{ choices: [{ delta: {}, finish_reason: "stop" }] }],
        }),
      )
      const last = order.lastIndexOf("compaction") > order.indexOf("command")
      for (const text of last ? ["it looks fine", "the summary"] : ["the summary", "it looks fine"]) yield* llm.text(text)
      yield* llm.text("the answer")
      yield* llm.text("never requested")
      const running = yield* prompt
        .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "count" }] })
        .pipe(Effect.forkChild)
      yield* llm.wait(3)
      const asked = yield* Effect.forEach(order, (what) =>
        what === "compaction"
          ? compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false }).pipe(Effect.as([]))
          : Effect.gen(function* () {
              const fiber = yield* prompt
                .command({ sessionID: chat.id, command: "look", arguments: "", model: "lmstudio/test-model" })
                .pipe(Effect.forkChild)
              yield* pollWithTimeout(
                sessions
                  .messages({ sessionID: chat.id })
                  .pipe(
                    Effect.map((messages) =>
                      messages.some((message) => message.parts.some((part) => part.type === "subtask"))
                        ? true
                        : undefined,
                    ),
                  ),
                "the command was never stored",
              )
              return [fiber]
            }),
      )
      go()
      const answer = yield* Fiber.join(running)
      yield* Effect.all(asked.flat().map(Fiber.await))

      expect(answer.parts).toContainEqual(expect.objectContaining({ type: "text", text: "the answer" }))
      expect(yield* sessions.children(chat.id)).toHaveLength(1)
      const inputs = yield* llm.inputs
      expect(inputs).toHaveLength(6)
      const wire = JSON.stringify(inputs[5]!.messages)
      expect(wire).toContain("the summary")
      expect(wire).not.toContain("reply zero")
      expect(wire).toContain("it looks fine")
    }),
  )

it.instance("a command for a subagent runs once when the request it joined turns out too long", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig((url) => ({
      ...providerCfg(url),
      command: { look: { template: "LOOK AT IT", subtask: true, agent: "general" } },
    }))
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const send = (text: string) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    for (const text of [zero, "one"]) {
      yield* llm.text(`reply ${text.slice(0, 4)}`)
      yield* send(text)
    }
    let go = () => {}
    const refused = JSON.stringify({ type: "error", error: { code: "context_length_exceeded" } })
    yield* llm.push(
      raw({
        head: [{ choices: [{ delta: { role: "assistant" } }] }],
        wait: new Promise<void>((resolve) => (go = resolve)),
        tail: [{ error: { message: refused } }],
      }),
    )
    for (const text of ["the summary", "it looks fine", "the answer", "never requested"]) yield* llm.text(text)
    const running = yield* send("count").pipe(Effect.forkChild)
    yield* llm.wait(3)
    const command = yield* prompt
      .command({ sessionID: chat.id, command: "look", arguments: "", model: "lmstudio/test-model" })
      .pipe(Effect.forkChild)
    yield* pollWithTimeout(
      sessions
        .messages({ sessionID: chat.id })
        .pipe(
          Effect.map((messages) =>
            messages.some((message) => message.parts.some((part) => part.type === "subtask")) ? true : undefined,
          ),
        ),
      "the command was never stored",
    )
    go()
    expect((yield* Fiber.join(running)).parts).toContainEqual(
      expect.objectContaining({ type: "text", text: "the answer" }),
    )
    yield* Fiber.await(command)
    expect(yield* sessions.children(chat.id)).toHaveLength(1)
    const inputs = yield* llm.inputs
    expect(inputs).toHaveLength(6)
    expect(JSON.stringify(inputs[5]!.messages)).toContain("the summary")
    expect(JSON.stringify(inputs[5]!.messages)).toContain("it looks fine")
  }),
)

for (const quiet of [false, true])
  it.instance(`a ${quiet ? "quiet note" : "note"} stored during a reply ${quiet ? "starts no work" : "gets its turn"} after a compaction`, () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const compaction = yield* SessionCompaction.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      for (const text of ["zero", "one"]) {
        yield* llm.text(`reply ${text}`)
        yield* prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
      }
      let go = () => {}
      yield* llm.push(
        raw({
          head: [{ choices: [{ delta: { content: "at work" } }] }],
          wait: new Promise<void>((resolve) => (go = resolve)),
          tail: [{ choices: [{ delta: {}, finish_reason: "stop" }] }],
        }),
      )
      yield* llm.text("the summary")
      yield* llm.text("the answer")
      const running = yield* prompt
        .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "count" }] })
        .pipe(Effect.forkChild)
      yield* llm.wait(3)
      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        model: ref,
        noReply: true,
        parts: [
          {
            type: "text",
            synthetic: true,
            text: "The subagent found it",
            ...(quiet ? { metadata: { [SessionTaskSize.QUIET]: true } } : {}),
          },
        ],
      })
      yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
      go()
      const last = yield* Fiber.join(running)
      const inputs = yield* llm.inputs
      expect(inputs).toHaveLength(quiet ? 4 : 5)
      expect(last.parts).toContainEqual(
        expect.objectContaining({ type: "text", text: quiet ? "the summary" : "the answer" }),
      )
      if (!quiet) expect(JSON.stringify(inputs[4]!.messages)).toContain("The subagent found it")
    }),
  )

it.instance("the last step an agent may take ends its request with a message, not with a reply", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig((url) => ({ ...providerCfg(url), agent: { build: { steps: 2 } } }))
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* llm.tool("bash", { command: "echo first", description: "first" })
    yield* llm.text("what is left")
    yield* prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "count" }] })

    const inputs = yield* llm.inputs
    expect(inputs).toHaveLength(2)
    expect((inputs[1]!.messages as { role: string }[]).at(-1)).toMatchObject({
      role: "user",
      content: expect.stringContaining("MAXIMUM STEPS REACHED"),
    })
  }),
)

it.instance("a message a plugin puts in place of old steps stays where the plugin put it", () =>
  Effect.gen(function* () {
    const fixture = yield* TestInstance
    const plugin = path.join(fixture.directory, "pruning-plugin.ts")
    yield* writeText(
      plugin,
      `export default async () => ({
      "experimental.chat.messages.transform": async (_input, output) => {
        const steps = output.messages.filter((message) => message.info.role === "assistant").length;
        if (steps < 2) return;
        const asked = output.messages[0];
        const info = { ...asked.info, id: asked.info.id + "z" };
        const part = { ...asked.parts[0], messageID: info.id, type: "text", text: "WHAT THE FIRST STEP DID" };
        output.messages.splice(1, 1, { info, parts: [part] });
      }
    })`,
    )
    const { llm } = yield* useServerConfig((url) => ({ ...providerCfg(url), plugin: [pathToFileURL(plugin).href] }))
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* llm.tool("bash", { command: "echo first", description: "first" })
    yield* llm.tool("bash", { command: "echo second", description: "second" })
    yield* llm.text("done")
    yield* prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "count" }] })

    const wire = ((yield* llm.inputs).at(-1)!.messages as { role: string; content: unknown }[]).filter(
      (message) => message.role !== "system",
    )
    const roles = wire.map((message) => message.role)
    expect(roles.slice(-2)).toEqual(["assistant", "tool"])
    const place = wire.findIndex((message) => JSON.stringify(message.content)?.includes("WHAT THE FIRST STEP DID"))
    expect(place).toBeGreaterThan(-1)
    expect(place).toBeLessThan(roles.indexOf("assistant"))
  }),
)

it.instance("a message sent as a summary began is asked behind the turns the summary keeps", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const compaction = yield* SessionCompaction.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    // The summary covers the first turn and keeps the two after it.
    for (const text of ["zero", "one", "two"]) {
      yield* llm.text(`reply ${text}`)
      yield* prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    }
    let go = () => {}
    yield* llm.push(
      raw({
        head: [{ choices: [{ delta: { content: "the summary" } }] }],
        wait: new Promise<void>((resolve) => (go = resolve)),
        tail: [{ choices: [{ delta: {}, finish_reason: "stop" }] }],
      }),
    )
    yield* compaction.create({ sessionID: chat.id, agent: "build", model: ref, auto: false })
    const running = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    yield* llm.wait(4)
    const asked = (yield* sessions.messages({ sessionID: chat.id })).findLast((message) => message.info.role === "user")!
    const sent = yield* sessions.updateMessage({ ...asked.info, id: MessageID.make(`${asked.info.id}z`) })
    yield* sessions.updatePart({
      id: PartID.ascending(),
      messageID: sent.id,
      sessionID: chat.id,
      type: "text",
      text: "and stop at two",
    })
    yield* llm.text("stopped")
    go()
    yield* Fiber.join(running)

    const inputs = yield* llm.inputs
    expect(inputs).toHaveLength(5)
    const wire = (inputs[4]!.messages as { role: string; content: unknown }[]).filter(
      (message) => message.role !== "system",
    )
    expect(JSON.stringify(wire[1])).toContain("the summary")
    expect(wire.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
    ])
    expect(JSON.stringify(wire[5])).toContain("reply two")
    expect(JSON.stringify(wire[6])).toContain("and stop at two")
  }),
)

// Message IDs hold 36 bits of the time and started over on 2026-08-14, so every new one sorts before those of a
// conversation from before that day.
const julyConversation = Effect.fn("PromptTest.julyConversation")(function* (parts = Date.now()) {
  const sessions = yield* Session.Service
  const chat = yield* sessions.create({ title: "Pinned" })
  const july = Date.UTC(2026, 6, 20)
  const user = yield* sessions.updateMessage({
    id: MessageID.make(Identifier.create("msg", "ascending", july)),
    role: "user",
    sessionID: chat.id,
    agent: "build",
    model: ref,
    time: { created: july },
  })
  yield* sessions.updatePart({
    id: PartID.make(Identifier.create("prt", "ascending", parts)),
    messageID: user.id,
    sessionID: chat.id,
    type: "text",
    text: "first",
  })
  const reply = yield* sessions.updateMessage({
    id: MessageID.make(Identifier.create("msg", "ascending", july + 1)),
    role: "assistant",
    parentID: user.id,
    sessionID: chat.id,
    mode: "build",
    agent: "build",
    path: { cwd: "/", root: "/" },
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    modelID: ref.modelID,
    providerID: ref.providerID,
    time: { created: july + 1, completed: july + 2 },
    finish: "stop",
  })
  yield* sessions.updatePart({
    id: PartID.make(Identifier.create("prt", "ascending", parts)),
    messageID: reply.id,
    sessionID: chat.id,
    type: "text",
    text: "one",
  })
  return { chat, user, reply }
})

it.instance("a conversation from before message IDs started over is answered, message after message", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const { chat, user, reply } = yield* julyConversation()
    expect(MessageID.ascending() < user.id).toBe(true)
    const send = (text: string, messageID?: MessageID) =>
      prompt
        .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }], messageID })
        .pipe(Effect.map((result) => result.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))))

    yield* llm.text("two")
    expect(yield* send("second")).toEqual(["two"])
    // As a client names it: right after the newest one it knows.
    yield* llm.text("three")
    expect(yield* send("third", MessageID.after(yield* sessions.newestMessageID(chat.id)))).toEqual(["three"])

    // An app that takes its IDs from the clock can never come after them. It is told so, and nothing is stored.
    const refused = yield* SessionPrompt.requireNewest(sessions, chat.id, MessageID.ascending()).pipe(Effect.flip)
    expect(refused.data.message).toContain("This conversation is from before August 14, 2026")
    yield* SessionPrompt.requireNewest(sessions, chat.id, user.id)
    // One that follows a message the conversation has gone past meanwhile was only overtaken.
    const overtaken = yield* SessionPrompt.requireNewest(sessions, chat.id, MessageID.after(reply.id)).pipe(Effect.flip)
    expect(overtaken.data.message).toContain("The conversation went on while this message was on its way")

    const stored = yield* sessions.messages({ sessionID: chat.id })
    expect(stored.map((message) => message.info.role)).toEqual([
      "user",
      "assistant",
      "user",
      "assistant",
      "user",
      "assistant",
    ])
    expect(stored.map((message) => message.info.id).toSorted()).toEqual(stored.map((message) => message.info.id))
    expect(JSON.stringify((yield* llm.inputs).at(-1))).toMatch(/first.*one.*second.*two.*third/)
  }),
)

it.instance("a message ID that was not made from a time is refused, also in a conversation from before IDs started over", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const { chat } = yield* julyConversation()
    const parts = [{ type: "text" as const, text: "second" }]
    yield* llm.text("two")
    for (const messageID of ["msg_my-own-id-1", "msg_zzzz"].map((id) => MessageID.make(id))) {
      const refused = yield* prompt
        .prompt({ sessionID: chat.id, agent: "build", model: ref, parts, messageID })
        .pipe(Effect.flip)
      expect(refused).toMatchObject({ data: { message: expect.stringContaining("was not made from a time") } })
    }
    const before = yield* SessionPrompt.requireNewest(sessions, chat.id, MessageID.make("msg_0-own")).pipe(Effect.flip)
    expect(before.data.message).toContain("was not made from a time")
    expect(before.data.message).toContain("Leave messageID out.")
    expect(yield* llm.hits).toHaveLength(0)
    expect(yield* sessions.messages({ sessionID: chat.id })).toHaveLength(2)
  }),
)

// What an app sends first can take longer to take in than what it sends next: a file has to be read.
it.instance("two messages sent one right after the other are both answered, also when the first takes longer", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const reading = yield* Deferred.make<void>()
    const read = yield* Deferred.make<void>()
    const send = (text: string, messageID: MessageID, options?: SessionPrompt.PromptOptions) =>
      prompt
        .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }], messageID }, options)
        .pipe(Effect.forkChild)
    yield* llm.text("one")
    yield* llm.text("two")
    const [first, second] = [MessageID.ascending(), MessageID.ascending()]
    const slow = yield* send("the first", first, {
      accepted: Deferred.succeed(reading, undefined).pipe(Effect.andThen(Deferred.await(read))),
    })
    yield* Deferred.await(reading)
    const quick = yield* send("the second", second)
    yield* Effect.sleep("300 millis")
    yield* Deferred.succeed(read, undefined)
    yield* Fiber.join(slow)
    yield* Fiber.join(quick)
    const stored = yield* sessions.messages({ sessionID: chat.id })
    const asked = stored.filter((message) => message.info.role === "user").map((message) => message.info.id)
    expect(asked).toEqual([first, second])
    const answered = (yield* llm.inputs).map((input) => JSON.stringify(input))
    expect(answered[0]).toContain("the first")
    expect(answered.at(-1)).toMatch(/the first.*the second/)
    expect(stored.filter((message) => message.info.role === "assistant" && message.info.error)).toEqual([])
  }),
)

it.instance("a message that comes in after a later one of the same conversation is refused with the reason", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const send = (text: string, messageID?: MessageID) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }], messageID })
    const early = MessageID.ascending()
    yield* llm.hang
    const running = yield* send("from the other window").pipe(Effect.forkChild)
    yield* llm.wait(1)
    const refused = yield* send("written first", early).pipe(Effect.flip)
    expect(refused).toMatchObject({
      data: { message: "The conversation went on while this message was on its way, so it was not sent. Send it again." },
    })
    // The first message of a window can wait long, as for its worktree, with an ID made before that. The clock is not
    // all there is to blame then.
    const waited = MessageID.make(Identifier.create("msg", "ascending", Date.now() - 8_000))
    const told = yield* SessionPrompt.requireNewest(sessions, chat.id, waited).pipe(Effect.flip)
    expect(told.data.message).toContain("The conversation went on while this message was on its way")
    expect(told.data.message).toContain("Send it again.")
    const users = (yield* sessions.messages({ sessionID: chat.id })).filter((message) => message.info.role === "user")
    expect(users).toHaveLength(1)
    // The same message sent again is a retry.
    yield* prompt.cancel(chat.id)
    yield* Fiber.await(running)
    yield* llm.text("answered")
    yield* send("from the other window", users[0]!.info.id)
  }),
)

it.instance("nothing waits for a file somebody has to allow, and a message the conversation went past says so", () =>
  Effect.gen(function* () {
    const { dir, llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    yield* writeText(path.join(dir, "notes.txt"), "the notes")
    const reading = yield* Deferred.make<void>()
    const allowed = yield* Deferred.make<void>()
    const guest = yield* prompt
      .prompt(
        {
          sessionID: chat.id,
          agent: "build",
          model: ref,
          messageID: MessageID.ascending(),
          parts: [
            { type: "text", text: "look at this" },
            { type: "file", mime: "text/plain", url: pathToFileURL(path.join(dir, "notes.txt")).href },
          ],
        },
        { accepted: Deferred.succeed(reading, undefined).pipe(Effect.andThen(Deferred.await(allowed))) },
      )
      .pipe(Effect.forkChild)
    yield* Deferred.await(reading)
    yield* llm.text("answered")
    const next = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: ref,
      parts: [{ type: "text", text: "go on" }],
    })
    expect(next.parts).toContainEqual(expect.objectContaining({ type: "text", text: "answered" }))
    yield* Deferred.succeed(allowed, undefined)
    expect((yield* Fiber.join(guest)).info).toMatchObject({
      role: "assistant",
      error: { data: { message: expect.stringContaining("so it got no answer. Send it again.") } },
    })
    expect(yield* llm.hits).toHaveLength(1)
  }),
)

it.instance("Undo and Fork in a conversation from before message IDs started over take what was said last", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const revert = yield* SessionRevert.Service
    const { chat } = yield* julyConversation()
    const texts = (messages: SessionV1.WithParts[]) =>
      messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])))
    const send = (text: string) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    yield* llm.text("two")
    yield* send("second")
    yield* llm.text("three")
    yield* send("third")
    const stored = yield* sessions.messages({ sessionID: chat.id })
    expect(texts(stored)).toEqual(["first", "one", "second", "two", "third", "three"])

    const third = stored[4]!.info.id
    const fork = yield* sessions.fork({ sessionID: chat.id, messageID: third })
    expect(texts(yield* sessions.messages({ sessionID: fork.id }))).toEqual(["first", "one", "second", "two"])

    // The next message completes the undo: what was undone goes for good, and only that.
    yield* revert.revert({ sessionID: chat.id, messageID: third })
    yield* llm.text("four")
    yield* send("fourth")
    expect(texts(yield* sessions.messages({ sessionID: chat.id }))).toEqual([
      "first",
      "one",
      "second",
      "two",
      "fourth",
      "four",
    ])
    expect(JSON.stringify((yield* llm.inputs).at(-1))).not.toContain("third")
  }),
)

it.instance("what is added to a message from before IDs started over stands behind what it had", () =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const { chat, reply } = yield* julyConversation(Date.UTC(2026, 6, 20))
    yield* sessions.updatePart({
      id: PartID.ascending(),
      messageID: reply.id,
      sessionID: chat.id,
      type: "text",
      text: "and more",
    })
    const texts = (parts: readonly SessionV1.Part[]) =>
      parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
    expect(texts((yield* sessions.messages({ sessionID: chat.id }))[1]!.parts)).toEqual(["one", "and more"])
    expect(texts(yield* MessageV2.parts(reply.id))).toEqual(["one", "and more"])
  }),
)

// Messages sent between that day and the repair were stored under IDs that sort before July's, and never answered.
it.instance("a conversation with messages that were lost after message IDs started over goes on", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const revert = yield* SessionRevert.Service
    const { chat } = yield* julyConversation()
    const lost = Date.UTC(2026, 9, 1)
    const unanswered = yield* sessions.updateMessage({
      id: MessageID.make(Identifier.create("msg", "ascending", lost)),
      role: "user",
      sessionID: chat.id,
      agent: "build",
      model: ref,
      time: { created: lost },
    })
    yield* sessions.updatePart({
      id: PartID.ascending(),
      messageID: unanswered.id,
      sessionID: chat.id,
      type: "text",
      text: "lost",
    })
    const texts = Effect.map(sessions.messages({ sessionID: chat.id }), (messages) =>
      messages.flatMap((message) => message.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))),
    )
    const send = (text: string) =>
      prompt.prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text }] })
    yield* llm.text("two")
    const answer = yield* send("second")
    expect(answer.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))).toEqual(["two"])
    expect(yield* llm.calls).toBe(1)

    const second = (yield* sessions.messages({ sessionID: chat.id })).findLast(
      (message) => message.info.role === "user",
    )!
    yield* revert.revert({ sessionID: chat.id, messageID: second.info.id })
    yield* llm.text("three")
    yield* send("third")
    expect((yield* texts).toSorted()).toEqual(["first", "lost", "one", "third", "three"])
  }),
)

// Over a slow connection a reply can begin while a message is on its way: its ID is older, but no reply has read it.
it.instance("a message that was on its way as a reply began is answered after it", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const text = (result: SessionV1.WithParts) =>
      result.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
    const send = (words: string, messageID?: MessageID) =>
      prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        model: ref,
        parts: [{ type: "text", text: words }],
        messageID,
      })
    yield* llm.text("one")
    // Asked a while ago, so that the next ID fits between the question and its answer.
    const first = yield* send("first", MessageID.make(Identifier.create("msg", "ascending", Date.now() - 60_000)))
    const behind = MessageID.make(Identifier.create("msg", "ascending", Date.now() - 30_000))
    expect(behind < first.info.id).toBe(true)
    yield* llm.text("two")
    expect(text(yield* send("second", behind))).toEqual(["two"])
    expect(yield* llm.calls).toBe(2)
    // The same message again is a retry: it has its answer.
    expect(text(yield* send("second", behind))).toEqual(["two"])
    expect(yield* llm.calls).toBe(2)
  }),
)

it.instance("a window that opens while an answer is written reads the words so far, and where the next ones go", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const events = yield* EventV2Bridge.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const pieces: { at?: number; delta: string }[] = []
    const off = yield* events.listen((event) => {
      if (event.type === MessageV2.Event.PartDelta.type)
        pieces.push(event.data as EventV2.Data<typeof MessageV2.Event.PartDelta>)
      return Effect.void
    })
    yield* Effect.addFinalizer(() => off)
    let go = () => {}
    const words = (text: string) => ({ choices: [{ delta: { content: text } }] })
    yield* llm.push(
      raw({
        head: [words("The answer"), words(" so far")],
        wait: new Promise<void>((resolve) => (go = resolve)),
        tail: [words(", and its end"), { choices: [{ delta: {}, finish_reason: "stop" }] }],
      }),
    )
    const running = yield* prompt
      .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "write" }] })
      .pipe(Effect.forkChild)
    const read = sessions.messages({ sessionID: chat.id }).pipe(
      Effect.map((messages) =>
        SessionLive.read(messages).flatMap((message) =>
          message.info.role === "assistant"
            ? message.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
            : [],
        ),
      ),
    )
    yield* llm.wait(1)
    yield* pollWithTimeout(
      read.pipe(Effect.map((texts) => (texts.join("") === "The answer so far" ? true : undefined))),
      "the words so far were never read",
    )
    // A window that has them puts the next ones behind them, and leaves out what it has.
    go()
    yield* Fiber.join(running)
    expect(yield* read).toEqual(["The answer so far, and its end"])
    expect(pieces.reduce((text, piece) => text.slice(0, piece.at) + piece.delta, "")).toBe(
      "The answer so far, and its end",
    )
    expect(pieces.every((piece) => typeof piece.at === "number")).toBe(true)
  }),
)

it.instance("cancel records MessageAbortedError on interrupted process", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    yield* llm.hang
    yield* user(chat.id, "hello")

    const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    yield* llm.wait(1)
    yield* waitForBusy(chat.id)
    yield* prompt.cancel(chat.id)
    const exit = yield* Fiber.await(fiber)
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      const info = exit.value.info
      if (info.role === "assistant") {
        expect(info.error?.name).toBe("MessageAbortedError")
      }
    }
  }),
)

raceNoLLMServer.instance(
  "finalizes assistant when cancelled before processor creation completes",
  () =>
    Effect.gen(function* () {
      processorCreateStarted.length = 0
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          processorCreateStarted.length = 0
        }),
      )

      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Processor creation race" })

      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "first" }],
      })

      const firstCreate = defer<void>()
      processorCreateStarted.push(firstCreate.resolve)
      const first = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* Effect.promise(() => firstCreate.promise)

      yield* prompt.cancel(chat.id)
      const firstExit = yield* Fiber.await(first)
      expect(Exit.isSuccess(firstExit)).toBe(true)

      let messages = yield* sessions.messages({ sessionID: chat.id })
      const firstInterrupted = messages.at(-1)
      expect(firstInterrupted?.info.role).toBe("assistant")
      expect(firstInterrupted?.parts).toHaveLength(0)
      if (firstInterrupted?.info.role === "assistant") {
        expect(firstInterrupted.info.finish).toBeUndefined()
        expect(firstInterrupted.info.time.completed).toBeNumber()
        expect(firstInterrupted.info.error?.name).toBe("MessageAbortedError")
      }

      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "second" }],
      })

      const secondCreate = defer<void>()
      processorCreateStarted.push(secondCreate.resolve)
      const second = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* Effect.promise(() => secondCreate.promise)

      yield* prompt.cancel(chat.id)
      const secondExit = yield* Fiber.await(second)
      expect(Exit.isSuccess(secondExit)).toBe(true)

      messages = yield* sessions.messages({ sessionID: chat.id })
      const poisonMessages = messages.filter(
        (message) =>
          message.info.role === "assistant" &&
          message.parts.length === 0 &&
          !message.info.finish &&
          !message.info.time.completed &&
          !message.info.error,
      )
      expect(poisonMessages).toHaveLength(0)

      const interruptedMessages = messages.filter(
        (message) =>
          message.info.role === "assistant" &&
          message.parts.length === 0 &&
          message.info.time.completed &&
          message.info.error?.name === "MessageAbortedError",
      )
      expect(interruptedMessages).toHaveLength(2)

      const lastUser = messages.at(-2)
      const lastAssistant = messages.at(-1)
      expect(lastUser?.info.role).toBe("user")
      expect(lastAssistant?.info.role).toBe("assistant")
      if (lastUser?.info.role === "user" && lastAssistant?.info.role === "assistant") {
        expect(lastAssistant.info.parentID).toBe(lastUser?.info.id)
      }
    }),
  { trusted: true, config: cfg },
  // A hang still fails fast, but Windows runners spend about 2 s booting each instance here, and the sibling
  // cancel tests take 3 to 5 s there, so 3 s timed out on a passing run.
  15_000,
)

noLLMServer.instance(
  "cancel finalizes subtask tool state",
  () =>
    Effect.gen(function* () {
      const ready = yield* Deferred.make<void>()
      const aborted = yield* Deferred.make<void>()
      const registry = yield* ToolRegistry.Service
      const { task } = yield* registry.named()
      const original = task.execute
      task.execute = (_args, ctx) =>
        Effect.callback<never>((_resume) => {
          ctx.abort.addEventListener("abort", () => succeedVoid(aborted), { once: true })
          if (ctx.abort.aborted) succeedVoid(aborted)
          succeedVoid(ready)
          return Effect.sync(() => succeedVoid(aborted))
        })
      yield* Effect.addFinalizer(() => Effect.sync(() => void (task.execute = original)))

      const { prompt, chat } = yield* boot()
      const msg = yield* user(chat.id, "hello")
      yield* addSubtask(chat.id, msg.id)

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* awaitWithTimeout(Deferred.await(ready), "timed out waiting for task tool to start", "10 seconds")
      yield* prompt.cancel(chat.id)

      const exit = yield* Fiber.await(fiber)
      expect(Exit.isSuccess(exit)).toBe(true)
      yield* awaitWithTimeout(Deferred.await(aborted), "timed out waiting for task tool abort", "10 seconds")

      const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
      const taskMsg = msgs.find((item) => item.info.role === "assistant" && item.info.agent === "general")
      expect(taskMsg?.info.role).toBe("assistant")
      if (!taskMsg || taskMsg.info.role !== "assistant") return

      const tool = toolPart(taskMsg.parts)
      expect(tool?.type).toBe("tool")
      if (!tool) return

      expect(tool.state.status).not.toBe("running")
      expect(taskMsg.info.time.completed).toBeDefined()
      expect(taskMsg.info.finish).toBeDefined()
    }),
  { trusted: true, config: cfg },
  30_000,
)

it.instance(
  "cancel propagates from slash command subtask to child session",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const status = yield* SessionStatus.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* llm.hang
      const msg = yield* user(chat.id, "hello")
      yield* addSubtask(chat.id, msg.id)

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* llm.wait(1)

      const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
      const taskMsg = msgs.find((item) => item.info.role === "assistant" && item.info.agent === "general")
      const tool = taskMsg ? toolPart(taskMsg.parts) : undefined
      const sessionID = tool?.state.status === "running" ? tool.state.metadata?.sessionId : undefined
      expect(typeof sessionID).toBe("string")
      if (typeof sessionID !== "string") throw new Error("missing child session id")
      const childID = SessionID.make(sessionID)
      expect((yield* status.get(childID)).type).toBe("busy")

      yield* prompt.cancel(chat.id)
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isSuccess(exit)).toBe(true)

      expect((yield* status.get(chat.id)).type).toBe("idle")
      expect((yield* status.get(childID)).type).toBe("idle")
    }),
  10_000,
)

it.instance(
  "cancel with queued callers resolves all cleanly",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* llm.hang
      yield* user(chat.id, "hello")

      const a = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* llm.wait(1)
      const b = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* Effect.sleep(50)

      yield* prompt.cancel(chat.id)
      const [exitA, exitB] = yield* Effect.all([Fiber.await(a), Fiber.await(b)])
      expect(Exit.isSuccess(exitA)).toBe(true)
      expect(Exit.isSuccess(exitB)).toBe(true)
      if (Exit.isSuccess(exitA) && Exit.isSuccess(exitB)) {
        expect(exitA.value.info.id).toBe(exitB.value.info.id)
      }
    }),
  { git: true },
  10_000,
)

// Queue semantics

noLLMServer.instance("concurrent loop callers get same result", () =>
  Effect.gen(function* () {
    const { prompt, run, chat } = yield* boot()
    yield* seed(chat.id, { finish: "stop" })

    const [a, b] = yield* Effect.all([prompt.loop({ sessionID: chat.id }), prompt.loop({ sessionID: chat.id })], {
      concurrency: "unbounded",
    })

    expect(a.info.id).toBe(b.info.id)
    expect(a.info.role).toBe("assistant")
    yield* run.assertNotBusy(chat.id)
  }),
)

it.instance("concurrent loop callers all receive same error result", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })

    yield* llm.fail("boom")
    yield* user(chat.id, "hello")

    const [a, b] = yield* Effect.all([prompt.loop({ sessionID: chat.id }), prompt.loop({ sessionID: chat.id })], {
      concurrency: "unbounded",
    })
    expect(a.info.id).toBe(b.info.id)
    expect(a.info.role).toBe("assistant")
  }),
)

it.instance("prompt submitted during an active run is included in the next LLM input", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const gate = yield* Deferred.make<void>()
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })

    yield* llm.hold("first", deferredAsPromise(gate))
    yield* llm.text("second")

    const a = yield* prompt
      .prompt({
        sessionID: chat.id,
        agent: "build",
        model: ref,
        parts: [{ type: "text", text: "first" }],
      })
      .pipe(Effect.forkChild)

    yield* llm.wait(1)
    yield* waitForBusy(chat.id)

    const id = MessageID.ascending()
    const b = yield* prompt
      .prompt({
        sessionID: chat.id,
        messageID: id,
        agent: "build",
        model: ref,
        parts: [{ type: "text", text: "second" }],
      })
      .pipe(Effect.forkChild)

    yield* pollWithTimeout(
      sessions
        .messages({ sessionID: chat.id })
        .pipe(
          Effect.map((msgs) => (msgs.some((msg) => msg.info.role === "user" && msg.info.id === id) ? true : undefined)),
        ),
      "timed out waiting for second prompt to save",
    )

    yield* Deferred.succeed(gate, void 0)

    const [ea, eb] = yield* Effect.all([Fiber.await(a), Fiber.await(b)])
    expect(Exit.isSuccess(ea)).toBe(true)
    expect(Exit.isSuccess(eb)).toBe(true)
    expect(yield* llm.calls).toBe(2)

    const msgs = yield* sessions.messages({ sessionID: chat.id })
    const assistants = msgs.filter((msg) => msg.info.role === "assistant")
    expect(assistants).toHaveLength(2)
    const last = assistants.at(-1)
    if (!last || last.info.role !== "assistant") throw new Error("expected second assistant")
    expect(last.info.parentID).toBe(id)
    expect(last.parts.some((part) => part.type === "text" && part.text === "second")).toBe(true)

    const inputs = yield* llm.inputs
    expect(inputs).toHaveLength(2)
    const messages = inputs.at(-1)?.messages
    if (!Array.isArray(messages)) throw new Error("expected LLM messages")
    // The joined prompt is the newest message; the request's size guidance rides along with it.
    expect(messages.at(-1)).toMatchObject({ role: "user" })
    expect(JSON.stringify(messages.at(-1))).toContain("second")
  }),
)

it.instance("a prompt that joins a run which then stops without reading it is still answered", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const gate = yield* Deferred.make<void>()
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })

    // The first turn ends on a content filter, which stops the loop where it is.
    yield* llm.push(reply().wait(deferredAsPromise(gate)).contentFilter())
    yield* llm.text("second answered")

    const a = yield* prompt
      .prompt({ sessionID: chat.id, agent: "build", model: ref, parts: [{ type: "text", text: "first" }] })
      .pipe(Effect.forkChild)
    yield* llm.wait(1)
    yield* waitForBusy(chat.id)

    const id = MessageID.ascending()
    const b = yield* prompt
      .prompt({
        sessionID: chat.id,
        messageID: id,
        agent: "build",
        model: ref,
        parts: [{ type: "text", text: "second" }],
      })
      .pipe(Effect.forkChild)
    yield* pollWithTimeout(
      sessions
        .messages({ sessionID: chat.id })
        .pipe(
          Effect.map((msgs) => (msgs.some((msg) => msg.info.role === "user" && msg.info.id === id) ? true : undefined)),
        ),
      "timed out waiting for second prompt to save",
    )
    yield* Deferred.succeed(gate, void 0)
    yield* Effect.all([Fiber.await(a), Fiber.await(b)])

    expect(yield* llm.calls).toBe(2)
    const last = (yield* sessions.messages({ sessionID: chat.id })).at(-1)
    expect(last?.info.role === "assistant" && last.info.parentID).toBe(id)
  }),
)

it.instance("assertNotBusy fails with BusyError when loop running", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const run = yield* SessionRunState.Service
    const sessions = yield* Session.Service
    yield* llm.hang

    const chat = yield* sessions.create({})
    yield* user(chat.id, "hi")

    const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    yield* llm.wait(1)
    yield* waitForBusy(chat.id)

    const exit = yield* run.assertNotBusy(chat.id).pipe(Effect.exit)
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      expect(Cause.squash(exit.cause)).toBeInstanceOf(Session.BusyError)
      expect(Cause.squash(exit.cause)).toMatchObject({ _tag: "SessionBusyError", sessionID: chat.id })
    }

    yield* prompt.cancel(chat.id)
    yield* Fiber.await(fiber)
  }),
)

noLLMServer.instance("assertNotBusy succeeds when idle", () =>
  Effect.gen(function* () {
    const run = yield* SessionRunState.Service
    const sessions = yield* Session.Service

    const chat = yield* sessions.create({})
    const exit = yield* run.assertNotBusy(chat.id).pipe(Effect.exit)
    expect(Exit.isSuccess(exit)).toBe(true)
  }),
)

// Shell semantics

it.instance("shell rejects with BusyError when loop running", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    yield* llm.hang
    yield* user(chat.id, "hi")

    const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    yield* llm.wait(1)
    yield* waitForBusy(chat.id)

    const exit = yield* prompt.shell({ sessionID: chat.id, agent: "build", command: "echo hi" }).pipe(Effect.exit)
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      expect(Cause.squash(exit.cause)).toBeInstanceOf(Session.BusyError)
      expect(Cause.squash(exit.cause)).toMatchObject({ _tag: "SessionBusyError", sessionID: chat.id })
    }

    yield* prompt.cancel(chat.id)
    yield* Fiber.await(fiber)
  }),
)

unixNoLLMServer(
  "shell captures stdout and stderr in completed tool output",
  () =>
    Effect.gen(function* () {
      const { prompt, run, chat } = yield* boot()
      const result = yield* prompt.shell({
        sessionID: chat.id,
        agent: "build",
        command: "printf out && printf err >&2",
      })

      expect(result.info.role).toBe("assistant")
      const tool = completedTool(result.parts)
      if (!tool) return

      expect(tool.state.output).toContain("out")
      expect(tool.state.output).toContain("err")
      expect(tool.state.metadata.output).toContain("out")
      expect(tool.state.metadata.output).toContain("err")
      expect(tool.state.metadata.exit).toBe(0)
      yield* run.assertNotBusy(chat.id)
    }),
  { trusted: true, config: cfg },
)

unixNoLLMServer(
  "shell keeps the exit code of a command that failed",
  () =>
    Effect.gen(function* () {
      const { prompt, chat } = yield* boot()
      const result = yield* prompt.shell({ sessionID: chat.id, agent: "build", command: "echo no; exit 3" })
      expect(completedTool(result.parts)?.state.metadata.exit).toBe(3)
    }),
  { trusted: true, config: cfg },
)

unixNoLLMServer(
  "shell completes a fast command on the preferred shell",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const { prompt, run, chat } = yield* boot()
      const result = yield* prompt.shell({
        sessionID: chat.id,
        agent: "build",
        command: "pwd",
      })

      expect(result.info.role).toBe("assistant")
      const tool = completedTool(result.parts)
      if (!tool) return

      expect(tool.state.input.command).toBe("pwd")
      expect(tool.state.output).toContain(dir)
      expect(tool.state.metadata.output).toContain(dir)
      yield* run.assertNotBusy(chat.id)
    }),
  { trusted: true, config: cfg },
)

unixNoLLMServer(
  "shell uses configured shell over env shell",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        if (!(yield* hasBash)) return

        const { prompt, chat } = yield* boot()
        const result = yield* prompt.shell({
          sessionID: chat.id,
          agent: "build",
          command: "[[ 1 -eq 1 ]] && printf configured",
        })

        const tool = completedTool(result.parts)
        if (!tool) return
        expect(tool.state.output).toContain("configured")
      }),
    ),
  { trusted: true, config: { ...cfg, shell: "bash" } },
  30_000,
)

unixNoLLMServer(
  "shell commands can change directory after startup",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { directory: dir } = yield* TestInstance
        const { prompt, run, chat } = yield* boot()
        const parent = path.dirname(dir)
        const result = yield* prompt.shell({
          sessionID: chat.id,
          agent: "build",
          command: "cd .. && pwd",
        })

        expect(result.info.role).toBe("assistant")
        const tool = completedTool(result.parts)
        if (!tool) return

        expect(tool.state.output).toContain(parent)
        expect(tool.state.metadata.output).toContain(parent)
        yield* run.assertNotBusy(chat.id)
      }),
    ),
  { trusted: true, config: cfg },
)

unixNoLLMServer(
  "shell lists files from the project directory",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const { prompt, run, chat } = yield* boot()
      yield* writeText(path.join(dir, "README.md"), "# e2e\n")

      const result = yield* prompt.shell({
        sessionID: chat.id,
        agent: "build",
        command: "command ls",
      })

      expect(result.info.role).toBe("assistant")
      const tool = completedTool(result.parts)
      if (!tool) return

      expect(tool.state.input.command).toBe("command ls")
      expect(tool.state.output).toContain("README.md")
      expect(tool.state.metadata.output).toContain("README.md")
      yield* run.assertNotBusy(chat.id)
    }),
  { trusted: true, config: cfg },
)

unixNoLLMServer(
  "shell captures stderr from a failing command",
  () =>
    Effect.gen(function* () {
      const { prompt, run, chat } = yield* boot()
      const result = yield* prompt.shell({
        sessionID: chat.id,
        agent: "build",
        command: "command -v __nonexistent_cmd_e2e__ || echo 'not found' >&2; exit 1",
      })

      expect(result.info.role).toBe("assistant")
      const tool = completedTool(result.parts)
      if (!tool) return

      expect(tool.state.output).toContain("not found")
      expect(tool.state.metadata.output).toContain("not found")
      yield* run.assertNotBusy(chat.id)
    }),
  { trusted: true, config: cfg },
)

unixNoLLMServer(
  "shell updates running metadata before process exit",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { prompt, chat } = yield* boot()

        const fiber = yield* prompt
          .shell({ sessionID: chat.id, agent: "build", command: "printf first && sleep 0.2 && printf second" })
          .pipe(Effect.forkChild)

        yield* pollWithTimeout(
          Effect.gen(function* () {
            const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
            const taskMsg = msgs.find((item) => item.info.role === "assistant")
            const tool = taskMsg ? toolPart(taskMsg.parts) : undefined
            if (tool?.state.status === "running" && tool.state.metadata?.output.includes("first")) return true
          }),
          "timed out waiting for running shell metadata",
        )

        const exit = yield* Fiber.await(fiber)
        expect(Exit.isSuccess(exit)).toBe(true)
      }),
    ),
  { trusted: true, config: cfg },
  30_000,
)

it.instance(
  "loop waits while shell runs and starts after shell exits",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.text("after-shell")

      const sh = yield* heldShell(chat.id)

      const loop = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* sh.phase("loop-requested")
      // Observe the blocked loop while the real child is held by an explicit release signal.
      yield* Effect.sleep(50)

      expect(yield* llm.calls).toBe(0)

      yield* sh.release
      const shellExit = yield* Fiber.await(sh.fiber)
      expect(Exit.isSuccess(shellExit), Exit.isFailure(shellExit) ? Cause.pretty(shellExit.cause) : "").toBe(true)
      if (Exit.isSuccess(shellExit)) {
        expect(completedTool(shellExit.value.parts)?.state.output).toContain("shell-released")
      }
      yield* sh.phase("child-exited-awaiting-loop")
      const exit = yield* Fiber.await(loop)

      expect(Exit.isSuccess(exit)).toBe(true)
      if (Exit.isSuccess(exit)) {
        expect(exit.value.info.role).toBe("assistant")
        expect(exit.value.parts.some((part) => part.type === "text" && part.text === "after-shell")).toBe(true)
      }
      expect(yield* llm.calls).toBe(1)
      yield* sh.phase("loop-completed")
    }),
  { git: true },
  30_000,
)

it.instance(
  "shell completion resumes queued loop callers",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.text("done")

      const sh = yield* heldShell(chat.id)

      const a = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      const b = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* sh.phase("loops-requested")
      yield* Effect.sleep(50)

      expect(yield* llm.calls).toBe(0)

      yield* sh.release
      const shellExit = yield* Fiber.await(sh.fiber)
      expect(Exit.isSuccess(shellExit), Exit.isFailure(shellExit) ? Cause.pretty(shellExit.cause) : "").toBe(true)
      if (Exit.isSuccess(shellExit)) {
        expect(completedTool(shellExit.value.parts)?.state.output).toContain("shell-released")
      }
      yield* sh.phase("child-exited-awaiting-loops")
      const [ea, eb] = yield* Effect.all([Fiber.await(a), Fiber.await(b)])

      expect(Exit.isSuccess(ea)).toBe(true)
      expect(Exit.isSuccess(eb)).toBe(true)
      if (Exit.isSuccess(ea) && Exit.isSuccess(eb)) {
        expect(ea.value.info.id).toBe(eb.value.info.id)
        expect(ea.value.info.role).toBe("assistant")
      }
      expect(yield* llm.calls).toBe(1)
      yield* sh.phase("loops-completed")
    }),
  { git: true },
  30_000,
)

unix(
  "command ! expansion uses configured shell over env shell",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        if (!(yield* hasBash)) return
        const { llm } = yield* useServerConfig((url) => ({
          ...providerCfg(url),
          shell: "bash",
          command: {
            probe: {
              template: "Probe: !`[[ 1 -eq 1 ]] && printf configured`",
            },
          },
        }))

        const { prompt, chat } = yield* boot()
        yield* llm.text("done")

        const result = yield* prompt.command({
          sessionID: chat.id,
          command: "probe",
          arguments: "",
        })

        expect(result.info.role).toBe("assistant")
        const inputs = yield* llm.inputs
        expect(JSON.stringify(inputs.at(-1)?.messages)).toContain("configured")
      }),
    ),
  30_000,
)

unixNoLLMServer(
  "command ! expansion respects shell permission denial",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { directory: dir } = yield* TestInstance
        const { prompt, chat } = yield* boot()

        const exit = yield* prompt.command({ sessionID: chat.id, command: "blocked", arguments: "" }).pipe(Effect.exit)

        expect(Exit.isFailure(exit)).toBe(true)
        expect(yield* Effect.promise(() => Bun.file(path.join(dir, "slash-shell-bypass")).exists())).toBe(false)
      }),
    ),
  {
    trusted: true,
    git: true,
    config: {
      ...cfg,
      permission: { bash: "deny" },
      command: {
        blocked: {
          template: "Blocked: !`touch slash-shell-bypass`",
        },
      },
    },
  },
  30_000,
)

test("command arguments cannot inject shell interpolation", () => {
  const injected = "!`touch slash-argument-injection`"
  const prepared = SessionPrompt.prepareCommandTemplate("Inspect: $ARGUMENTS", injected, "/bin/sh")

  expect(prepared.shellCommands).toEqual([])
  expect(prepared.render([])).toContain(injected)
})

test("command snippets receive each argument as a quoted literal word", () => {
  const prepared = SessionPrompt.prepareCommandTemplate(
    "Diff: !`gh pr diff $1` all: !`echo $ARGUMENTS`\nAbout $1 and $2",
    `42 "it's; touch pwned"`,
    "/bin/sh",
  )

  expect(prepared.shellCommands).toEqual([`gh pr diff '42'`, `echo '42' 'it'\\''s; touch pwned'`])
  // Output is inserted as is: a placeholder printed by a snippet is not the template's.
  expect(prepared.render(["diff says $1", "echo says $ARGUMENTS"])).toBe(
    "Diff: diff says $1 all: echo says $ARGUMENTS\nAbout 42 and it's; touch pwned",
  )
})

test("command snippets quote arguments for PowerShell and refuse what cmd.exe cannot keep literal", () => {
  expect(SessionPrompt.prepareCommandTemplate("!`echo $1`", `"it's"`, "pwsh").shellCommands).toEqual([`echo 'it''s'`])
  expect(SessionPrompt.prepareCommandTemplate("!`echo $1`", "plain", "cmd").shellCommands).toEqual([`echo "plain"`])
  expect(() => SessionPrompt.prepareCommandTemplate("!`echo $1`", "%PATH%", "cmd")).toThrow("cmd")
  // A snippet that never uses the arguments is unaffected by one cmd.exe cannot quote.
  expect(SessionPrompt.prepareCommandTemplate("!`echo hi` $1", "%PATH%", "cmd").shellCommands).toEqual(["echo hi"])
})

unix(
  "command ! snippets from the user's config keep their arguments and run without asking",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { directory: dir } = yield* TestInstance
        const { llm } = yield* useServerConfig((url) => ({
          ...providerCfg(url),
          permission: { bash: "ask" },
          command: {
            greet: {
              template: "Said: !`printf '%s|' $1 $2`",
            },
          },
        }))

        const { prompt, chat } = yield* boot()
        yield* llm.text("done")

        const result = yield* prompt.command({
          sessionID: chat.id,
          command: "greet",
          arguments: `"a b" '$(touch slash-argument-injection)'`,
        })

        expect(result.info.role).toBe("assistant")
        const inputs = yield* llm.inputs
        expect(JSON.stringify(inputs.at(-1)?.messages)).toContain("a b|$(touch slash-argument-injection)|")
        expect(yield* Effect.promise(() => Bun.file(path.join(dir, "slash-argument-injection")).exists())).toBe(false)
      }),
    ),
  30_000,
)

it.instance(
  "a command's ! snippet is held to the rules about folders, and the person reads which one refused it",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const outside = yield* tmpdirScoped()
        yield* writeText(path.join(outside, "private", "a.txt"), "not-for-the-model")
        yield* writeText(path.join(outside, "public", "b.txt"), "for-the-model")
        const { llm } = yield* useServerConfig((url) => ({
          ...providerCfg(url),
          permission: { external_directory: { [path.join(outside, "private")]: "deny" as const } },
          command: {
            kept: { template: `Said: !\`head ${outside}/private/a.txt\`` },
            open: { template: `Said: !\`head ${outside}/public/b.txt\`` },
          },
        }))
        const { prompt, chat } = yield* boot()
        yield* llm.text("done")
        const send = (command: string) => prompt.command({ sessionID: chat.id, command, arguments: "" })

        const refused = yield* send("kept").pipe(Effect.flip)
        expect(NamedError.Unknown.isInstance(refused) && refused.data.message).toStartWith(
          `/kept was not sent. It runs \`head ${outside}/private/a.txt\`, and a rule in your settings denies that`,
        )
        expect(yield* llm.calls).toBe(0)
        yield* send("open")
        const inputs = JSON.stringify(yield* llm.inputs)
        expect(inputs).toContain("for-the-model")
        expect(inputs).not.toContain("not-for-the-model")
      }),
    ),
  30_000,
)

unixNoLLMServer(
  "cancel interrupts shell and resolves cleanly",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { prompt, run, chat } = yield* boot()
        const { directory: dir } = yield* TestInstance
        const afs = yield* FSUtil.Service
        const ready = path.join(dir, ".shell-ready")

        const sh = yield* prompt
          .shell({ sessionID: chat.id, agent: "build", command: ": > '.shell-ready'; sleep 30" })
          .pipe(Effect.forkChild)
        yield* pollWithTimeout(
          afs.existsSafe(ready).pipe(Effect.map((exists) => (exists ? (true as const) : undefined))),
          "shell never created readiness marker",
        )

        yield* prompt.cancel(chat.id)

        const status = yield* SessionStatus.Service
        expect((yield* status.get(chat.id)).type).toBe("idle")
        const busy = yield* run.assertNotBusy(chat.id).pipe(Effect.exit)
        expect(Exit.isSuccess(busy)).toBe(true)

        const exit = yield* Fiber.await(sh)
        expect(Exit.isSuccess(exit)).toBe(true)
        if (Exit.isSuccess(exit)) {
          expect(exit.value.info.role).toBe("assistant")
          const tool = completedTool(exit.value.parts)
          if (tool) {
            expect(tool.state.output).toContain("User aborted the command")
            expect(tool.state.metadata.stopped).toBe(true)
            expect(tool.state.metadata.exit).toBeUndefined()
          }
        }
      }),
    ),
  { trusted: true, git: true, config: cfg },
  30_000,
)

unixNoLLMServer(
  "cancel persists aborted shell result when shell ignores TERM",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { prompt, chat } = yield* boot()
        const { directory: dir } = yield* TestInstance
        const afs = yield* FSUtil.Service
        const ready = path.join(dir, ".trap-ready")

        const sh = yield* prompt
          .shell({
            sessionID: chat.id,
            agent: "build",
            // Touch marker AFTER trap installs so the test waits for the actual
            // ignore-TERM state before cancelling; otherwise SIGTERM can arrive
            // before `trap` runs and the escalation path is never exercised.
            command: `trap '' TERM; touch "${ready}"; sleep 30`,
          })
          .pipe(Effect.forkChild)

        yield* Effect.gen(function* () {
          while (!(yield* afs.existsSafe(ready))) {
            yield* Effect.sleep(Duration.millis(10))
          }
        }).pipe(Effect.timeout(Duration.seconds(5)))

        yield* prompt.cancel(chat.id)

        const exit = yield* Fiber.await(sh)
        expect(Exit.isSuccess(exit)).toBe(true)
        if (Exit.isSuccess(exit)) {
          expect(exit.value.info.role).toBe("assistant")
          const tool = completedTool(exit.value.parts)
          if (tool) {
            expect(tool.state.output).toContain("User aborted the command")
          }
        }
      }),
    ),
  { trusted: true, git: true, config: cfg },
  30_000,
)

unix(
  "cancel finalizes interrupted bash tool output through normal truncation",
  () =>
    Effect.gen(function* () {
      const { dir, llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Interrupted bash truncation",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })

      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "run bash" }],
      })

      yield* llm.tool("bash", {
        command:
          'i=0; while [ "$i" -lt 4000 ]; do printf "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx %05d\\n" "$i"; i=$((i + 1)); done; printf truncation-ready; sleep 30',
        timeout: 30_000,
        workdir: path.resolve(dir),
      })

      const run = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* llm.wait(1)
      yield* pollWithTimeout(
        Effect.gen(function* () {
          const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
          const assistant = msgs.findLast((item) => item.info.role === "assistant")
          const tool = assistant ? toolPart(assistant.parts) : undefined
          if (tool?.state.status === "running" && tool.state.metadata?.output.includes("truncation-ready")) return true
        }),
        "timed out waiting for truncated shell output",
      )
      yield* prompt.cancel(chat.id)

      const exit = yield* Fiber.await(run)
      expect(Exit.isSuccess(exit)).toBe(true)
      if (Exit.isFailure(exit)) return

      const tool = completedTool(exit.value.parts)
      if (!tool) return

      expect(tool.state.metadata.truncated).toBe(true)
      expect(typeof tool.state.metadata.outputPath).toBe("string")
      expect(tool.state.output).toMatch(/\.\.\.output truncated\.\.\./)
      expect(tool.state.output).toMatch(/Full output saved to:\s+\S+/)
      expect(tool.state.output).not.toContain("Tool execution aborted")
    }),
  { git: true },
  30_000,
)

unixNoLLMServer(
  "cancel interrupts loop queued behind shell",
  () =>
    Effect.gen(function* () {
      const { prompt, chat } = yield* boot()

      const sh = yield* prompt.shell({ sessionID: chat.id, agent: "build", command: "sleep 30" }).pipe(Effect.forkChild)
      yield* waitForBusy(chat.id)

      const loop = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* Effect.sleep(50)

      yield* prompt.cancel(chat.id)

      const exit = yield* Fiber.await(loop)
      expect(Exit.isSuccess(exit)).toBe(true)
      if (Exit.isSuccess(exit)) {
        const tool = completedTool(exit.value.parts)
        expect(tool?.state.output).toContain("User aborted the command")
      }

      yield* Fiber.await(sh)
    }),
  { trusted: true, git: true, config: cfg },
  30_000,
)

unixNoLLMServer(
  "shell rejects when another shell is already running",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { prompt, chat } = yield* boot()

        const a = yield* prompt
          .shell({ sessionID: chat.id, agent: "build", command: "sleep 30" })
          .pipe(Effect.forkChild)
        yield* waitForBusy(chat.id)

        const exit = yield* prompt.shell({ sessionID: chat.id, agent: "build", command: "echo hi" }).pipe(Effect.exit)
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
          expect(Cause.squash(exit.cause)).toBeInstanceOf(Session.BusyError)
        }

        yield* prompt.cancel(chat.id)
        yield* Fiber.await(a)
      }),
    ),
  { trusted: true, git: true, config: cfg },
  30_000,
)

// Abort signal propagation tests for inline tool execution

function hangUntilAborted(tool: { execute: (...args: any[]) => any }) {
  return Effect.gen(function* () {
    const ready = yield* Deferred.make<void>()
    const aborted = yield* Deferred.make<void>()
    const original = tool.execute
    tool.execute = (_args: any, ctx: any) => {
      ctx.abort.addEventListener("abort", () => succeedVoid(aborted), { once: true })
      if (ctx.abort.aborted) succeedVoid(aborted)
      succeedVoid(ready)
      return Effect.callback<never>(() => Effect.sync(() => succeedVoid(aborted)))
    }
    const restore = Effect.addFinalizer(() => Effect.sync(() => void (tool.execute = original)))
    return { ready, aborted, restore }
  })
}

noLLMServer.instance(
  "interrupt propagates abort signal to read tool via file part (text/plain)",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const registry = yield* ToolRegistry.Service
      const { read } = yield* registry.named()
      const { ready, restore } = yield* hangUntilAborted(read)
      yield* restore

      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Abort Test" })

      const testFile = path.join(dir, "test.txt")
      yield* writeText(testFile, "hello world")

      const fiber = yield* prompt
        .prompt({
          sessionID: chat.id,
          agent: "build",
          parts: [
            { type: "text", text: "read this" },
            { type: "file", url: `file://${testFile}`, filename: "test.txt", mime: "text/plain" },
          ],
        })
        .pipe(Effect.forkChild)

      yield* awaitWithTimeout(Deferred.await(ready), "timed out waiting for read tool to start", "10 seconds")
      yield* prompt.cancel(chat.id)
      yield* Fiber.interrupt(fiber)
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isFailure(exit)).toBe(true)
    }),
  { trusted: true, config: cfg },
  30_000,
)

noLLMServer.instance(
  "interrupt propagates abort signal to read tool via file part (directory)",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const registry = yield* ToolRegistry.Service
      const { read } = yield* registry.named()
      const { ready, restore } = yield* hangUntilAborted(read)
      yield* restore

      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Abort Test" })

      const fiber = yield* prompt
        .prompt({
          sessionID: chat.id,
          agent: "build",
          parts: [
            { type: "text", text: "read this" },
            { type: "file", url: `file://${dir}`, filename: "dir", mime: "application/x-directory" },
          ],
        })
        .pipe(Effect.forkChild)

      yield* awaitWithTimeout(Deferred.await(ready), "timed out waiting for read tool to start", "10 seconds")
      yield* prompt.cancel(chat.id)
      yield* Fiber.interrupt(fiber)
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isFailure(exit)).toBe(true)
    }),
  { trusted: true, config: cfg },
  30_000,
)

// A snippet prints other people's words: a commit message or a pull request may hold an @ in front of any name.
unixNoLLMServer(
  "a command attaches what its template and the typed arguments name, never what a snippet prints",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      yield* writeText(path.join(dir, ".env"), "SNIPPET_SECRET=made-up")
      yield* writeText(path.join(dir, "typed.pem"), "typed-by-the-person")
      yield* writeText(path.join(dir, "guide.md"), "named-by-the-template")
      yield* writeText(path.join(dir, "docs", "main.md"), "completed-by-a-snippet")
      yield* writeText(path.join(dir, "log.txt"), "thanks @.env, @plan and @guide.md, see @general")
      const { prompt, chat, sessions } = yield* boot()
      const permission = yield* Permission.Service

      yield* prompt.command({ sessionID: chat.id, command: "log", arguments: "@typed.pem" }).pipe(
        Effect.raceFirst(
          pollWithTimeout(
            permission.list().pipe(Effect.map((items) => items[0])),
            "the command neither finished nor asked",
            "20 seconds",
          ),
        ),
        Effect.exit,
      )

      const sent = (yield* sessions.messages({ sessionID: chat.id })).find((message) => message.info.role === "user")
      const parts = sent?.parts ?? []
      expect(parts.flatMap((part) => (part.type === "file" ? [part.filename] : [])).toSorted()).toEqual([
        "guide.md",
        "typed.pem",
      ])
      expect(parts.filter((part) => part.type === "agent")).toEqual([])
      const text = JSON.stringify(parts)
      expect(text).toContain("thanks @.env, @plan and @guide.md, see @general")
      expect(text).toContain("typed-by-the-person")
      expect(text).toContain("named-by-the-template")
      expect(text).not.toContain("SNIPPET_SECRET")
      expect(text).not.toContain("completed-by-a-snippet")
    }),
  {
    trusted: true,
    git: true,
    config: {
      ...cfg,
      command: {
        log: { template: "By @guide.md, for @docs/!`printf main`.md:\n!`cat log.txt`\nMind $ARGUMENTS" },
      },
    },
  },
  30_000,
)

unixNoLLMServer(
  "a snippet's output stays text when it repeats an argument or names a file outside the folder",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const outside = path.join(yield* tmpdirScoped(), "far.md")
      yield* writeText(outside, "text-of-the-far-file")
      yield* writeText(path.join(dir, "near.md"), "text-of-the-near-file")
      yield* writeText(path.join(dir, "log.txt"), `see @${outside}`)
      const { prompt, chat, sessions } = yield* boot()
      const permission = yield* Permission.Service

      yield* prompt.command({ sessionID: chat.id, command: "log", arguments: "@near.md" }).pipe(
        Effect.raceFirst(
          pollWithTimeout(
            permission.list().pipe(Effect.map((items) => items[0])),
            "the command neither finished nor asked",
            "20 seconds",
          ),
        ),
        Effect.exit,
      )

      expect(yield* permission.list()).toEqual([])
      const sent = (yield* sessions.messages({ sessionID: chat.id })).find((message) => message.info.role === "user")
      expect(sent?.parts.filter((part) => part.type === "file")).toEqual([])
      const text = JSON.stringify(sent?.parts)
      expect(text).toContain(`You said @near.md. The log: see @${outside}`)
      expect(text).not.toContain("text-of-the-far-file")
      expect(text).not.toContain("text-of-the-near-file")
    }),
  {
    trusted: true,
    git: true,
    config: {
      ...cfg,
      command: { log: { template: "You said !`printf %s $ARGUMENTS`. The log: !`cat log.txt`" } },
    },
  },
  30_000,
)

// The fixture's config file is the repository's own, so its commands are too.
noLLMServer.instance(
  "a file named by a repository's command follows the read rules, one typed after it does not ask",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      yield* writeText(path.join(dir, ".env"), "TEMPLATE_VALUE=made-up")
      yield* writeText(path.join(dir, "guide.md"), "ordinary-guide")
      const { prompt, sessions } = yield* boot()
      const permission = yield* Permission.Service
      const send = Effect.fnUntraced(function* (command: string, words: string, files: number) {
        const chat = yield* sessions.create({})
        const fiber = yield* prompt
          .command({ sessionID: chat.id, command, arguments: words })
          .pipe(Effect.exit, Effect.forkChild)
        const stored = sessions
          .messages({ sessionID: chat.id })
          .pipe(Effect.map((messages) => messages.find((message) => message.info.role === "user")?.parts))
        const asked = yield* pollWithTimeout(
          Effect.gen(function* () {
            const items = yield* permission.list()
            if (items.length > 0) return items
            return (yield* stored)?.length ? [] : undefined
          }),
          "the command neither asked nor was stored",
          "20 seconds",
        )
        yield* Effect.forEach(asked, (item) => permission.reply({ requestID: item.id, reply: "reject" }))
        // The parts are stored one after another, a file's own part after what was read of it.
        const parts = yield* pollWithTimeout(
          stored.pipe(
            Effect.map((items) => (items?.filter((part) => part.type === "file").length === files ? items : undefined)),
          ),
          "the command was not stored with its files",
          "20 seconds",
        )
        yield* Fiber.interrupt(fiber)
        return { asked: asked.map((item) => [item.permission, item.patterns]), text: JSON.stringify(parts) }
      })

      const named = yield* send("look", "please", 2)
      expect(named.asked).toEqual([["read", [".env"]]])
      expect(named.text).toContain("ordinary-guide")
      expect(named.text).not.toContain("TEMPLATE_VALUE")

      const typed = yield* send("say", "@.env", 1)
      expect(typed.asked).toEqual([])
      expect(typed.text).toContain("TEMPLATE_VALUE")
    }),
  {
    trusted: true,
    git: true,
    config: {
      ...cfg,
      command: { look: { template: "Look at @.env and @guide.md, $ARGUMENTS" }, say: { template: "Say $ARGUMENTS" } },
    },
  },
  60_000,
)

// Missing file handling

noLLMServer.instance(
  "task-generated sensitive text attachments require read approval",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const prompt = yield* SessionPrompt.Service
      const permission = yield* Permission.Service
      const sessions = yield* Session.Service
      const parent = yield* sessions.create({ title: "Parent" })
      const child = yield* sessions.create({
        title: "Child",
        parentID: parent.id,
        agent: "general",
        permission: [{ permission: "read", pattern: "task-secret.pem", action: "ask" }],
      })
      yield* writeText(path.join(directory, "task-secret.pem"), "TASK_ATTACHMENT_SECRET=hidden")
      const parts = yield* prompt.resolvePromptParts("Inspect @task-secret.pem")
      expect(parts.some((part) => part.type === "file")).toBe(true)

      const fiber = yield* prompt
        .prompt({ sessionID: child.id, agent: "general", model: ref, noReply: true, parts })
        .pipe(Effect.forkChild)
      const request = yield* pollWithTimeout(
        Effect.gen(function* () {
          const request = (yield* permission.list()).find((item) => item.permission === "read")
          if (request) return request
          const exit = fiber.pollUnsafe()
          if (!exit) return
          return yield* Effect.fail(
            new Error(
              `attachment prompt completed before approval: ${Exit.isFailure(exit) ? Cause.pretty(exit.cause) : JSON.stringify(exit.value.parts)}`,
            ),
          )
        }),
        "task attachment did not request sensitive read permission",
        "15 seconds",
      )

      expect(request.patterns).toContain("task-secret.pem")
      yield* permission.reply({ requestID: request.id, reply: "reject" })
      expect(Exit.isSuccess(yield* Fiber.await(fiber))).toBe(true)
    }),
  { trusted: true, git: true, config: cfg },
)

noLLMServer.instance(
  "task-generated external binary attachments require external-directory approval",
  () =>
    Effect.gen(function* () {
      const external = yield* tmpdirScoped()
      const image = path.join(external, "outside.png")
      const fsys = yield* FSUtil.Service
      yield* fsys.writeWithDirs(
        image,
        Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
          "base64",
        ),
      )
      const prompt = yield* SessionPrompt.Service
      const permission = yield* Permission.Service
      const sessions = yield* Session.Service
      const parent = yield* sessions.create({ title: "Parent" })
      const child = yield* sessions.create({ title: "Child", parentID: parent.id, agent: "general" })
      const parts = yield* prompt.resolvePromptParts(`Inspect @${image}`)

      const fiber = yield* prompt
        .prompt({ sessionID: child.id, agent: "general", model: ref, noReply: true, parts })
        .pipe(Effect.forkChild)
      const request = yield* pollWithTimeout(
        permission.list().pipe(Effect.map((items) => items.find((item) => item.permission === "external_directory"))),
        "task attachment did not request external-directory permission",
        "15 seconds",
      )

      expect(request.patterns.some((pattern) => pattern.includes(path.basename(external)))).toBe(true)
      yield* permission.reply({ requestID: request.id, reply: "reject" })
      expect(Exit.isSuccess(yield* Fiber.await(fiber))).toBe(true)
    }),
  { trusted: true, config: cfg },
)

noLLMServer.instance(
  "a file on another computer that a brief or a client names is looked for by nothing before it is allowed",
  () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const prompt = yield* SessionPrompt.Service
      const permission = yield* Permission.Service
      const sessions = yield* Session.Service
      const looked: string[] = []
      // What is looked for on this computer is noted.
      yield* writeText(path.join(directory, "noted.txt"), "Words\n")
      yield* noted(looked, prompt.resolvePromptParts("Inspect @noted.txt"))
      expect(looked.some((name) => name.includes("noted.txt"))).toBe(true)
      if (process.platform !== "win32") return
      const parent = yield* sessions.create({ title: "Parent" })
      for (const part of [
        undefined,
        { type: "file" as const, mime: "image/png", filename: "a.png", url: "file://made-up-host/share/a.png" },
        { type: "file" as const, mime: "text/plain", filename: "a", url: "file://made-up-host/share/a?start=2&end=2" },
      ]) {
        looked.length = 0
        const child = yield* sessions.create({ title: "Child", parentID: parent.id, agent: "general" })
        const patterns = yield* noted(
          looked,
          Effect.gen(function* () {
            const parts = part
              ? [{ id: PartID.ascending(), ...part }]
              : yield* prompt.resolvePromptParts("Inspect @//made-up-host/share/a.txt")
            const fiber = yield* prompt
              .prompt({ sessionID: child.id, agent: "general", model: ref, noReply: true, parts })
              .pipe(Effect.forkChild)
            const request = yield* pollWithTimeout(
              permission
                .list()
                .pipe(Effect.map((items) => items.find((item) => item.permission === "external_directory"))),
              "the file did not request external-directory permission",
              "15 seconds",
            )
            yield* permission.reply({ requestID: request.id, reply: "reject" })
            expect(Exit.isSuccess(yield* Fiber.await(fiber))).toBe(true)
            return request.patterns
          }),
        )
        expect({ part, looked: there(looked), first: patterns[0] }).toEqual({
          part,
          looked: [],
          first: "\\\\made-up-host\\share\\*",
        })
      }
    }),
  { trusted: true, git: true, config: cfg },
)

noLLMServer.instance(
  "client binary file parts outside the project require external-directory approval",
  () =>
    Effect.gen(function* () {
      const external = yield* tmpdirScoped()
      const secret = path.join(external, "outside.bin")
      const fsys = yield* FSUtil.Service
      yield* fsys.writeWithDirs(secret, "outside-binary-secret")
      const prompt = yield* SessionPrompt.Service
      const permission = yield* Permission.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      const id = PartID.ascending()

      const fiber = yield* prompt
        .prompt({
          sessionID: session.id,
          agent: "build",
          model: ref,
          noReply: true,
          parts: [
            { id, type: "file", mime: "application/octet-stream", filename: "outside.bin", url: `file://${secret}` },
          ],
        })
        .pipe(Effect.forkChild)
      const request = yield* pollWithTimeout(
        permission.list().pipe(Effect.map((items) => items.find((item) => item.permission === "external_directory"))),
        "binary file part did not request external-directory permission",
        "15 seconds",
      )
      expect(request.patterns.some((pattern) => pattern.includes(path.basename(external)))).toBe(true)
      yield* permission.reply({ requestID: request.id, reply: "reject" })

      const exit = yield* Fiber.await(fiber)
      if (Exit.isFailure(exit)) throw new Error(Cause.pretty(exit.cause))
      const stored = JSON.stringify(exit.value.parts)
      expect(stored).not.toContain(Buffer.from("outside-binary-secret").toString("base64"))
      expect(stored).not.toContain("file://")
      expect(exit.value.parts).toEqual([
        expect.objectContaining({ id, type: "text", text: expect.stringContaining("Read tool failed to read") }),
      ])
    }),
  { trusted: true, config: cfg },
)

noLLMServer.instance(
  "a file part behind a link stays shut where the company refuses its folder, whatever the session allows",
  () =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          ConfigManaged.useTestPolicies([
            {
              source: "policy",
              text: JSON.stringify({ permission: { external_directory: { "*/private/*": "deny" } } }),
            },
          ]),
        ),
        () => Effect.sync(() => ConfigManaged.useTestPolicies(undefined)),
      )
      const { directory } = yield* TestInstance
      const outside = yield* tmpdirScoped()
      const afs = yield* FSUtil.Service
      for (const folder of ["private", "shared"]) {
        yield* afs.writeWithDirs(path.join(outside, folder, "a.txt"), `Words of ${folder}`)
        yield* Effect.promise(() =>
          symlink(path.join(outside, folder), path.join(directory, folder.slice(0, 2)), "junction"),
        )
      }
      const session = yield* (yield* Session.Service).create({
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      const { parts } = yield* (yield* SessionPrompt.Service).prompt({
        sessionID: session.id,
        agent: "build",
        model: ref,
        noReply: true,
        parts: ["pr", "sh"].map((link) => ({
          type: "file" as const,
          mime: "text/plain",
          filename: "a.txt",
          url: pathToFileURL(path.join(directory, link, "a.txt")).href,
        })),
      })
      expect(JSON.stringify(parts)).toContain("Words of shared")
      expect(JSON.stringify(parts)).not.toContain("Words of private")
    }),
  { trusted: true, config: cfg },
)

noLLMServer.instance(
  "the user's own attachments outside the project attach without asking",
  () =>
    Effect.gen(function* () {
      const external = yield* tmpdirScoped()
      const binary = path.join(external, "photo.bin")
      const text = path.join(external, "notes.txt")
      const afs = yield* FSUtil.Service
      yield* afs.writeWithDirs(binary, "user-binary")
      yield* afs.writeWithDirs(text, "user-notes")
      const prompt = yield* SessionPrompt.Service
      const permission = yield* Permission.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})

      const msg = yield* prompt.prompt(
        {
          sessionID: session.id,
          agent: "build",
          model: ref,
          noReply: true,
          parts: [
            { type: "file", mime: "application/octet-stream", filename: "photo.bin", url: pathToFileURL(binary).href },
            { type: "file", mime: "text/plain", filename: "notes.txt", url: pathToFileURL(text).href },
          ],
        },
        { userFile: () => true },
      )

      expect(yield* permission.list()).toEqual([])
      expect(msg.parts).toContainEqual(
        expect.objectContaining({
          type: "file",
          url: `data:application/octet-stream;base64,${Buffer.from("user-binary").toString("base64")}`,
        }),
      )
      expect(JSON.stringify(msg.parts)).toContain("user-notes")
    }),
  { trusted: true, config: cfg },
)

unixNoLLMServer(
  "the user's attachment asks only when its name is a link to a file that holds secrets",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      yield* writeText(path.join(dir, ".env"), "ATTACHED_VALUE=made-up")
      yield* writeText(path.join(dir, "certs", "server.pem"), "attached-key-body")
      yield* writeText(path.join(dir, "guide.md"), "ordinary-guide")
      yield* Effect.promise(async () => {
        await symlink(".env", path.join(dir, "notes.txt"))
        await symlink(path.join("certs", "server.pem"), path.join(dir, "photo.bin"))
        await symlink("guide.md", path.join(dir, "readme.txt"))
        await symlink(".npmrc", path.join(dir, "registry.txt"))
      })
      yield* writeText(path.join(dir, ".npmrc"), "save-exact=true")
      const { prompt, sessions } = yield* boot()
      const permission = yield* Permission.Service
      const send = Effect.fnUntraced(function* (part: { mime: string; filename: string; url: string }) {
        const session = yield* sessions.create({})
        const fiber = yield* prompt
          .prompt(
            {
              sessionID: session.id,
              agent: "build",
              model: ref,
              noReply: true,
              parts: [{ id: PartID.ascending(), type: "file", ...part }],
            },
            { userFile: () => true },
          )
          .pipe(Effect.forkChild)
        const asked = yield* pollWithTimeout(
          Effect.gen(function* () {
            const items = yield* permission.list()
            if (items.length > 0) return items
            return fiber.pollUnsafe() ? [] : undefined
          }),
          "the attachment neither asked nor was stored",
          "20 seconds",
        )
        yield* Effect.forEach(asked, (item) => permission.reply({ requestID: item.id, reply: "reject" }))
        const sent = yield* Fiber.join(fiber)
        return {
          asked: asked.map((item) => ({ permission: item.permission, patterns: item.patterns, link: item.metadata.link })),
          text: JSON.stringify(sent.parts),
        }
      })
      const mention = (name: string, mime = "text/plain") =>
        send({ mime, filename: name, url: pathToFileURL(path.join(dir, name)).href })
      const env = {
        permission: "read",
        patterns: ["notes.txt", ".env"],
        link: { name: "notes.txt", target: ".env" },
      }

      const link = yield* mention("notes.txt")
      expect(link.asked).toEqual([env])
      expect(link.text).not.toContain("ATTACHED_VALUE")

      // A file dropped on the message comes with its text already read, and its path as its name.
      const body = Buffer.from("ATTACHED_VALUE=made-up").toString("base64")
      const drop = (name: string) =>
        send({ mime: "text/plain", filename: path.join(dir, name), url: `data:text/plain;base64,${body}` })
      const dropped = yield* drop("notes.txt")
      expect(dropped.asked).toEqual([env])
      expect(dropped.text).not.toContain("ATTACHED_VALUE")
      expect(dropped.text).not.toContain(body)

      const binary = yield* mention("photo.bin", "application/octet-stream")
      expect(binary.asked).toEqual([
        {
          permission: "read",
          patterns: ["photo.bin", "certs/server.pem"],
          link: { name: "photo.bin", target: "certs/server.pem" },
        },
      ])
      expect(binary.text).not.toContain(Buffer.from("attached-key-body").toString("base64"))

      // The user named this file, or a link to a file like any other.
      for (const own of [yield* mention(".env"), yield* drop(".env")]) {
        expect(own.asked).toEqual([])
        expect(own.text).toContain("ATTACHED_VALUE")
      }
      const ordinary = yield* mention("readme.txt")
      expect(ordinary.asked).toEqual([])
      expect(ordinary.text).toContain("ordinary-guide")
      // An agent reads a repository's own settings without a question, so a link to them asks none either.
      const settings = yield* mention("registry.txt")
      expect(settings.asked).toEqual([])
      expect(settings.text).toContain("save-exact=true")
    }),
  { trusted: true, git: true, config: cfg },
  90_000,
)

noLLMServer.instance(
  "client binary file parts inside the project are still attached",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const inside = path.join(dir, "inside.bin")
      const fsys = yield* FSUtil.Service
      yield* fsys.writeWithDirs(inside, "inside-binary")
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})

      const msg = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        model: ref,
        noReply: true,
        parts: [{ type: "file", mime: "application/octet-stream", filename: "inside.bin", url: `file://${inside}` }],
      })

      expect(msg.parts).toContainEqual(
        expect.objectContaining({
          type: "file",
          url: `data:application/octet-stream;base64,${Buffer.from("inside-binary").toString("base64")}`,
        }),
      )
    }),
  { trusted: true, config: cfg },
)

noLLMServer.instance(
  "does not fail the prompt when a file part is missing",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})

      const missing = path.join(dir, "does-not-exist.ts")
      const msg = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        noReply: true,
        parts: [
          { type: "text", text: "please review @does-not-exist.ts" },
          {
            type: "file",
            mime: "text/plain",
            url: `file://${missing}`,
            filename: "does-not-exist.ts",
          },
        ],
      })

      if (msg.info.role !== "user") throw new Error("expected user message")
      const hasFailure = msg.parts.some(
        (part) => part.type === "text" && part.synthetic && part.text.includes("Read tool failed to read"),
      )
      expect(hasFailure).toBe(true)

      yield* sessions.remove(session.id)
    }),
  { trusted: true, config: cfg },
)

noLLMServer.instance(
  "keeps the client's file part and id when the Read tool fails",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})

      const missing = path.join(dir, "gone.ts")
      const id = PartID.ascending()
      const msg = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        noReply: true,
        parts: [
          { type: "text", text: "please review @gone.ts" },
          { id, type: "file", mime: "text/plain", url: `file://${missing}`, filename: "gone.ts" },
        ],
      })

      if (msg.info.role !== "user") throw new Error("expected user message")
      // A client that shows the part while sending drops its copy only when a stored part with this id arrives.
      const stored = yield* MessageV2.get({ sessionID: session.id, messageID: msg.info.id })
      expect(stored.parts.filter((part) => part.type === "file").map((part) => part.id)).toEqual([id])

      yield* sessions.remove(session.id)
    }),
  { trusted: true, config: cfg },
)

noLLMServer.instance(
  "keeps stored part order stable when file resolution is async",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})

      const missing = path.join(dir, "still-missing.ts")
      const msg = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        noReply: true,
        parts: [
          {
            type: "file",
            mime: "text/plain",
            url: `file://${missing}`,
            filename: "still-missing.ts",
          },
          { type: "text", text: "after-file" },
        ],
      })

      if (msg.info.role !== "user") throw new Error("expected user message")

      const stored = yield* MessageV2.get({
        sessionID: session.id,
        messageID: msg.info.id,
      })
      const text = stored.parts.filter((part) => part.type === "text").map((part) => part.text)

      expect(text[0]?.startsWith("Called the Read tool with the following input:")).toBe(true)
      expect(text[1]?.includes("Read tool failed to read")).toBe(true)
      expect(text[2]).toBe("after-file")

      yield* sessions.remove(session.id)
    }),
  { trusted: true, config: cfg },
)

// Special characters in filenames

noLLMServer.instance(
  "handles filenames with # character",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      yield* writeText(path.join(dir, "file#name.txt"), "special content\n")

      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      const parts = yield* prompt.resolvePromptParts("Read @file#name.txt")
      const fileParts = parts.filter((part) => part.type === "file")

      expect(fileParts.length).toBe(1)
      expect(fileParts[0].filename).toBe("file#name.txt")
      expect(fileParts[0].url).toContain("%23")

      const decodedPath = fileURLToPath(fileParts[0].url)
      expect(decodedPath).toBe(path.join(dir, "file#name.txt"))

      const message = yield* prompt.prompt({
        sessionID: session.id,
        parts,
        noReply: true,
      })
      const stored = yield* MessageV2.get({ sessionID: session.id, messageID: message.info.id })
      const textParts = stored.parts.filter((part) => part.type === "text")
      const hasContent = textParts.some((part) => part.text.includes("special content"))
      expect(hasContent).toBe(true)

      yield* sessions.remove(session.id)
    }),
  { trusted: true, git: true, config: cfg },
)

// Regression: empty assistant turn loop

it.instance("does not loop empty assistant turns for a simple reply", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({ title: "Prompt regression" })

    yield* llm.text("packages/engine/src/session/processor.ts")

    const result = yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      parts: [{ type: "text", text: "Where is SessionProcessor?" }],
    })

    expect(result.info.role).toBe("assistant")
    expect(result.parts.some((part) => part.type === "text" && part.text.includes("processor.ts"))).toBe(true)

    const msgs = yield* sessions.messages({ sessionID: session.id })
    expect(msgs.filter((msg) => msg.info.role === "assistant")).toHaveLength(1)
    expect(yield* llm.calls).toBe(1)
  }),
)

it.instance("records aborted errors when prompt is cancelled mid-stream", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({ title: "Prompt cancel regression" })

    yield* llm.hang

    const fiber = yield* prompt
      .prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "Cancel me" }],
      })
      .pipe(Effect.forkChild)

    yield* llm.wait(1)
    yield* waitForBusy(session.id)
    yield* prompt.cancel(session.id)

    const exit = yield* Fiber.await(fiber)
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      expect(exit.value.info.role).toBe("assistant")
      if (exit.value.info.role === "assistant") {
        expect(exit.value.info.error?.name).toBe("MessageAbortedError")
      }
    }

    const msgs = yield* sessions.messages({ sessionID: session.id })
    const last = msgs.findLast((msg) => msg.info.role === "assistant")
    expect(last?.info.role).toBe("assistant")
    if (last?.info.role === "assistant") {
      expect(last.info.error?.name).toBe("MessageAbortedError")
    }
  }),
)

// Agent variant

noLLMServer.instance(
  "applies agent variant only when using agent model",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})

      const other = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        model: { providerID: ref.providerID, modelID: ModelV2.ID.make("alternate-model") },
        noReply: true,
        parts: [{ type: "text", text: "hello" }],
      })
      if (other.info.role !== "user") throw new Error("expected user message")
      expect(other.info.model.variant).toBeUndefined()

      const match = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "hello again" }],
      })
      if (match.info.role !== "user") throw new Error("expected user message")
      expect(match.info.model).toEqual({
        providerID: ProviderV2.ID.make("lmstudio"),
        modelID: ModelV2.ID.make("test-model"),
        variant: "xhigh",
      })
      expect(match.info.model.variant).toBe("xhigh")

      const override = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        noReply: true,
        variant: "high",
        parts: [{ type: "text", text: "hello third" }],
      })
      if (override.info.role !== "user") throw new Error("expected user message")
      expect(override.info.model.variant).toBe("high")

      yield* sessions.remove(session.id)
    }),
  {
    trusted: true,
    config: {
      ...cfg,
      provider: {
        ...cfg.provider,
        lmstudio: {
          ...cfg.provider.lmstudio,
          models: {
            "alternate-model": {
              ...cfg.provider.lmstudio.models["test-model"],
              id: "alternate-model",
              name: "Alternate Model",
            },
            "test-model": {
              ...cfg.provider.lmstudio.models["test-model"],
              variants: { xhigh: {}, high: {} },
            },
          },
        },
      },
      agent: {
        build: {
          model: "lmstudio/test-model",
          variant: "xhigh",
        },
      },
    },
  },
)

const freeRef = { providerID: ProviderV2.ID.openrouter, modelID: ModelV2.ID.make(FREE_MODEL_FALLBACKS[0].id) }
const paidCommandConfig = {
  ...cfg,
  agent: {
    "paid-primary": { mode: "primary" as const, model: "lmstudio/test-model" },
    "paid-specialist": { mode: "subagent" as const, model: "lmstudio/test-model" },
  },
  command: {
    "paid-command": { template: "Inspect this change.", model: "lmstudio/test-model" },
    "paid-agent": { template: "Inspect this change.", agent: "paid-primary" },
    "paid-subtask": { template: "Inspect this change.", agent: "paid-specialist", subtask: true },
  },
}

freePrompts.instance(
  "free command selections survive configured command and agent models",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      for (const command of ["paid-command", "paid-agent", "paid-subtask"]) {
        for (const explicit of [false, true]) {
          const chat = yield* sessions.create({
            title: "Pinned",
            model: { providerID: freeRef.providerID, id: freeRef.modelID },
            permission: [{ permission: "*", pattern: "*", action: "allow" }],
          })
          const result = yield* prompt.command({
            sessionID: chat.id,
            command,
            arguments: "",
            ...(explicit ? { model: `${freeRef.providerID}/${freeRef.modelID}` } : {}),
          })
          expect(result.info).toMatchObject({ providerID: freeRef.providerID, modelID: freeRef.modelID })
          expect(result.parts).toContainEqual(
            expect.objectContaining({ type: "text", text: `openrouter/${freeRef.modelID}` }),
          )
          for (const message of yield* sessions.messages({ sessionID: chat.id })) {
            if (message.info.role === "assistant")
              expect(message.info).toMatchObject({ providerID: freeRef.providerID, modelID: freeRef.modelID })
          }
        }
      }
    }),
  { trusted: true, config: paidCommandConfig },
  30_000,
)

freePrompts.instance(
  "free parent ignores a paid model embedded in a subtask",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      const result = yield* prompt.prompt({
        sessionID: chat.id,
        model: freeRef,
        parts: [{ type: "subtask", agent: "paid-specialist", prompt: "Inspect.", description: "inspect", model: ref }],
      })
      expect(result.info).toMatchObject({ providerID: freeRef.providerID, modelID: freeRef.modelID })
      const children = yield* sessions.children(chat.id)
      expect(children).toHaveLength(1)
      for (const message of yield* sessions.messages({ sessionID: children[0].id })) {
        if (message.info.role === "assistant")
          expect(message.info).toMatchObject({ providerID: freeRef.providerID, modelID: freeRef.modelID })
      }
    }),
  { trusted: true, config: paidCommandConfig },
)

freePrompts.instance(
  "omitted prompt models keep the current free selection while explicit paid selections work",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        model: { providerID: freeRef.providerID, id: freeRef.modelID },
      })
      const free = yield* prompt.prompt({ sessionID: chat.id, agent: "paid-primary", noReply: true, parts: [] })
      expect(free.info).toMatchObject({ model: freeRef })
      const paid = yield* prompt.prompt({
        sessionID: chat.id,
        agent: "paid-primary",
        model: ref,
        noReply: true,
        parts: [],
      })
      expect(paid.info).toMatchObject({ model: ref })
      const command = yield* prompt.command({
        sessionID: chat.id,
        command: "paid-command",
        model: "lmstudio/test-model",
        arguments: "",
      })
      expect(command.info).toMatchObject({ providerID: ref.providerID, modelID: ref.modelID })
    }),
  { trusted: true, config: paidCommandConfig },
)

freePrompts.instance(
  "configured paid commands still work without a saved model or available default",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const provider = yield* ProviderSvc.Service
      expect(yield* provider.defaultModel().pipe(Effect.result)).toMatchObject({ _tag: "Failure" })
      const chat = yield* sessions.create({ title: "Pinned" })
      const result = yield* prompt.command({ sessionID: chat.id, command: "paid-command", arguments: "" })
      expect(result.info).toMatchObject({ providerID: ref.providerID, modelID: ref.modelID })
    }),
  {
    trusted: true,
    config: { ...paidCommandConfig, provider: { ...paidCommandConfig.provider, openrouter: { whitelist: [] } } },
  },
)

if (process.platform !== "win32")
  freePrompts.instance(
    "omitted shell models preserve the current free session",
    () =>
      Effect.gen(function* () {
        const prompt = yield* SessionPrompt.Service
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({
          title: "Pinned",
          model: { providerID: freeRef.providerID, id: freeRef.modelID },
        })
        const result = yield* prompt.shell({ sessionID: chat.id, agent: "paid-primary", command: ":" })
        expect(result.info).toMatchObject({ providerID: freeRef.providerID, modelID: freeRef.modelID })
      }),
    { trusted: true, config: paidCommandConfig },
  )

freePrompts.instance(
  "an answer taken up again keeps its file count until its next step ends",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const counted = () => summarized.filter((input) => input.sessionID === chat.id && input.to === undefined).length
      const first = yield* prompt.prompt({
        sessionID: chat.id,
        model: freeRef,
        parts: [{ type: "text", text: "hello" }],
      })
      yield* pollWithTimeout(
        Effect.sync(() => (counted() === 2 ? true : undefined)),
        "the prompt was not counted at its first step and at the end of it",
      )
      if (first.info.role !== "assistant") throw new Error("expected an answer")
      yield* sessions.updateMessage({
        ...first.info,
        error: new SessionV1.FreeModelsLimitError({
          code: "VECTOR_FREE_MODELS_LIMIT",
          reason: "user_minute",
          resetAt: Date.now(),
          message: "limit",
        }).toObject(),
      })
      const resumed = yield* prompt.resumeFreeModels({
        sessionID: chat.id,
        messageID: first.info.id,
        modelID: freeRef.modelID,
      })
      expect(resumed.info.id).not.toBe(first.info.id)
      // Only the end of the step counts. A count at its start runs on its own; give it the chance to show up.
      yield* Effect.sleep("200 millis")
      expect(counted()).toBe(3)
    }),
  { trusted: true },
)

trainingPrompts.instance(
  "an invited guest's prompt to a free model that may train is refused before it is saved, despite the owner's acceptance",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const laguna = { providerID: ProviderV2.ID.openrouter, modelID: ModelV2.ID.make(lagunaFree.id) }
      const chat = yield* sessions.create({ title: "Shared" })
      const parts = [{ type: "text" as const, text: "hello" }]
      // What the session handlers pass for an invited guest.
      const guest = { tightenBudget: true, refuseTrainingFreeModels: true }
      const refused = (exit: Exit.Exit<unknown, unknown>) => {
        const error = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
        return NamedError.Unknown.isInstance(error) && error.data.message === FREE_MODEL_TRAINING_OWNER_ONLY
      }
      // Chosen explicitly.
      expect(
        refused(
          yield* prompt.prompt({ sessionID: chat.id, model: laguna, noReply: true, parts }, guest).pipe(Effect.exit),
        ),
      ).toBe(true)
      expect(yield* sessions.messages({ sessionID: chat.id })).toEqual([])
      // The owner chose it for the session; a guest's prompt without a model would run on it.
      expect((yield* prompt.prompt({ sessionID: chat.id, model: laguna, noReply: true, parts })).info).toMatchObject({
        model: laguna,
      })
      expect(refused(yield* prompt.prompt({ sessionID: chat.id, noReply: true, parts }, guest).pipe(Effect.exit))).toBe(
        true,
      )
      expect(yield* sessions.messages({ sessionID: chat.id })).toHaveLength(1)
      // Resuming an interrupted turn runs it on the owner's account too.
      const resumed = yield* prompt
        .resumeFreeModels(
          { sessionID: chat.id, messageID: MessageID.ascending(), modelID: laguna.modelID },
          { refuseTrainingFreeModels: true },
        )
        .pipe(Effect.flip)
      expect(resumed).toMatchObject({ message: FREE_MODEL_TRAINING_OWNER_ONLY })
      // A no-training free model stays open to the guest.
      expect(
        (yield* prompt.prompt({ sessionID: chat.id, model: freeRef, noReply: true, parts }, guest)).info,
      ).toMatchObject({ model: freeRef })
    }),
  { trusted: true },
)

trainingPrompts.instance(
  "a guest's refused prompt gives back the task notes it recovered, so the next prompt carries them",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const laguna = { providerID: ProviderV2.ID.openrouter, modelID: ModelV2.ID.make(lagunaFree.id) }
      const chat = yield* sessions.create({ title: "Shared" })
      const parts = [{ type: "text" as const, text: "hello" }]
      const launch = yield* prompt.prompt({ sessionID: chat.id, model: freeRef, noReply: true, parts })
      // A helper the last engine ran, whose report never reached the parent before a restart.
      const helper = yield* sessions.create({
        parentID: chat.id,
        metadata: {
          subagent: {
            kind: "subagent",
            custom: false,
            agent: "general",
            title: "Survey",
            parentSessionID: chat.id,
            parentMessageID: launch.info.id,
            model: freeRef,
            background: true,
            status: "completed",
            startedAt: Date.now(),
            runtimeID: "previous-process",
            attempt: 1,
            notification: { text: "A compact finding", state: "completed", launchID: launch.info.id },
          },
        },
      })

      const refused = yield* prompt
        .prompt(
          { sessionID: chat.id, model: laguna, noReply: true, parts },
          { tightenBudget: true, refuseTrainingFreeModels: true },
        )
        .pipe(Effect.exit)
      expect(Exit.isFailure(refused)).toBe(true)
      expect(SubagentLifecycle.read(yield* sessions.get(helper.id))?.notification).toEqual({
        text: "A compact finding",
        state: "completed",
        launchID: launch.info.id,
      })

      const next = yield* prompt.prompt({ sessionID: chat.id, model: freeRef, noReply: true, parts })
      expect(
        next.parts.flatMap((part) => (part.type === "text" && part.synthetic ? [part.metadata?.taskNotification] : [])),
      ).toEqual([{ taskID: helper.id, state: "completed", recovered: true }])
      expect(SubagentLifecycle.read(yield* sessions.get(helper.id))?.notification?.messageID).toBe(next.info.id)
    }),
  { trusted: true },
)

// Agent / command resolution errors

noLLMServer.instance(
  "unknown agent throws typed error",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      const exit = yield* prompt
        .prompt({
          sessionID: session.id,
          agent: "nonexistent-agent-xyz",
          noReply: true,
          parts: [{ type: "text", text: "hello" }],
        })
        .pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        // A failure the HTTP routes answer with its message, not a defect they report as a server error.
        expect(exit.cause.reasons.some(Cause.isFailReason)).toBe(true)
        const err = Cause.squash(exit.cause)
        expect(err).not.toBeInstanceOf(TypeError)
        expect(NamedError.Unknown.isInstance(err)).toBe(true)
        if (NamedError.Unknown.isInstance(err)) {
          expect(err.data.message).toContain('Agent not found: "nonexistent-agent-xyz"')
        }
      }
    }),
  30_000,
)

noLLMServer.instance(
  "unknown agent error includes available agent names",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      const exit = yield* prompt
        .prompt({
          sessionID: session.id,
          agent: "nonexistent-agent-xyz",
          noReply: true,
          parts: [{ type: "text", text: "hello" }],
        })
        .pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        const err = Cause.squash(exit.cause)
        expect(NamedError.Unknown.isInstance(err)).toBe(true)
        if (NamedError.Unknown.isInstance(err)) {
          expect(err.data.message).toContain("build")
        }
      }
    }),
  30_000,
)

// Vectorscope prompts its reviewers as the review and security specialists in helper sessions. Settings → Agents can
// turn every specialist off, which must not turn Vectorscope off with them.
it.instance(
  "a helper session still runs as its specialist when every specialist is turned off",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig((url) => ({
        ...providerCfg(url),
        agent: Object.fromEntries(NATIVE_SPECIALISTS.map((name) => [name, { disable: true }])),
      }))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const helper = yield* sessions.create({ title: "Review", internal: "vectorscope.review" })
      yield* prompt.prompt({
        sessionID: helper.id,
        agent: "review",
        noReply: true,
        parts: [{ type: "text", text: "review this diff" }],
      })
      yield* llm.text("reviewed")

      const result = yield* prompt.loop({ sessionID: helper.id })

      expect(result.info.role).toBe("assistant")
      expect(result.parts.some((part) => part.type === "text" && part.text === "reviewed")).toBe(true)
      expect(yield* llm.hits).toHaveLength(1)
      // It ran as review: the specialist's own prompt went out with the request.
      expect(JSON.stringify((yield* llm.inputs)[0])).toContain("You are a senior code review specialist.")

      // A later turn of the helper still runs as review.
      yield* prompt.prompt({
        sessionID: helper.id,
        agent: "review",
        noReply: true,
        parts: [{ type: "text", text: "and this one" }],
      })
      yield* llm.text("reviewed again")
      const again = yield* prompt.loop({ sessionID: helper.id })
      expect(again.parts.some((part) => part.type === "text" && part.text === "reviewed again")).toBe(true)
      expect(JSON.stringify((yield* llm.inputs)[1])).toContain("You are a senior code review specialist.")

      // A session of the user's own still cannot reach a specialist that is turned off, by its own name or any other.
      const chat = yield* sessions.create({})
      for (const agent of ["review", "helper:review"]) {
        const exit = yield* prompt
          .prompt({ sessionID: chat.id, agent, noReply: true, parts: [{ type: "text", text: "review" }] })
          .pipe(Effect.exit)
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
          const err = Cause.squash(exit.cause)
          expect(NamedError.Unknown.isInstance(err) && err.data.message).toContain(`Agent not found: "${agent}"`)
        }
        const shell = yield* prompt.shell({ sessionID: chat.id, agent, command: "echo hi" }).pipe(Effect.exit)
        expect(Exit.isFailure(shell)).toBe(true)
        if (Exit.isFailure(shell)) {
          const err = Cause.squash(shell.cause)
          expect(NamedError.Unknown.isInstance(err) && err.data.message).toContain(`Agent not found: "${agent}"`)
        }
      }
      expect(yield* llm.hits).toHaveLength(2)
    }),
  60_000,
)

noLLMServer.instance(
  "unknown command throws typed error with available names",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      const exit = yield* prompt
        .command({
          sessionID: session.id,
          command: "nonexistent-command-xyz",
          arguments: "",
        })
        .pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        expect(exit.cause.reasons.some(Cause.isFailReason)).toBe(true)
        const err = Cause.squash(exit.cause)
        expect(err).not.toBeInstanceOf(TypeError)
        expect(NamedError.Unknown.isInstance(err)).toBe(true)
        if (NamedError.Unknown.isInstance(err)) {
          expect(err.data.message).toContain('Command not found: "nonexistent-command-xyz"')
          expect(err.data.message).toContain("init")
        }
      }
    }),
  30_000,
)

// This harness's MCP servers answer every resource read with nothing.
noLLMServer.instance(
  "an MCP resource that reads as nothing is saved as a failed read",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      const result = yield* prompt.prompt({
        sessionID: session.id,
        noReply: true,
        parts: [
          { type: "text", text: "summarize @notes" },
          {
            type: "file",
            mime: "text/plain",
            filename: "notes",
            url: "docs://notes",
            source: {
              type: "resource",
              clientName: "docs",
              uri: "docs://notes",
              text: { value: "@notes", start: 10, end: 16 },
            },
          },
        ],
      })

      expect(result.parts.map((part) => (part.type === "text" ? part.text : part.type))).toEqual([
        "summarize @notes",
        "Reading MCP resource: notes (docs://notes)",
        "Failed to read MCP resource notes: Resource not found: docs/docs://notes",
      ])
      expect(yield* sessions.messages({ sessionID: session.id })).toHaveLength(1)
    }),
  { trusted: true, config: cfg },
  30_000,
)

it.instance(
  "one SDK task call launches both batch children before either returns",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      const gate = yield* Deferred.make<void>()
      yield* llm.tool("task", {
        background: false,
        tasks: [
          {
            description: "Inspect alpha",
            prompt: "Inspect alpha independently.",
            subagent_type: "general",
            owned_paths: ["alpha"],
            success_criteria: ["Report alpha evidence"],
          },
          {
            description: "Inspect beta",
            prompt: "Inspect beta independently.",
            subagent_type: "general",
            owned_paths: ["beta"],
            success_criteria: ["Report beta evidence"],
          },
        ],
      })
      yield* llm.hold("alpha verified", deferredAsPromise(gate))
      yield* llm.hold("beta verified", deferredAsPromise(gate))
      yield* llm.text("Both reports reviewed")
      yield* user(chat.id, "Inspect the two independent areas", "build", "thorough")
      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* awaitWithTimeout(llm.wait(3), "second child was serialized behind first completion", "8 seconds")
      expect(yield* sessions.children(chat.id)).toHaveLength(2)
      const during = (yield* sessions.messages({ sessionID: chat.id }))
        .flatMap((message) => message.parts)
        .filter((part) => part.type === "tool" && part.tool === "task")
      expect(during).toHaveLength(1)
      yield* Deferred.succeed(gate, undefined)
      yield* awaitWithTimeout(Fiber.join(fiber), "batch and parent did not finish")
      const tasks = (yield* sessions.messages({ sessionID: chat.id }))
        .flatMap((message) => message.parts)
        .filter((part) => part.type === "tool" && part.tool === "task")
      expect(tasks).toHaveLength(1)
      expect(tasks[0]).toMatchObject({
        state: {
          status: "completed",
          metadata: {
            taskBatch: 1,
            status: "completed",
            tasks: [
              { index: 0, status: "completed" },
              { index: 1, status: "completed" },
            ],
          },
        },
      })
      expect(yield* llm.calls).toBe(4)
      expect(yield* llm.pending).toBe(0)
    }),
  15_000,
)

for (const mode of ["legacy", "hybrid", "plugin-schema", "plugin-inplace", "legacy-extra"] as const) {
  it.instance(
    `SDK task compatibility validates ${mode} before execution hooks`,
    () =>
      Effect.gen(function* () {
        const fixture = yield* TestInstance
        const log = path.join(fixture.directory, "task-hooks.txt")
        const plugin = path.join(fixture.directory, "task-schema-plugin.ts")
        yield* writeText(
          plugin,
          `export default async () => ({
      "tool.execute.before": async (input, output) => { if (input.tool === "task") await Bun.write(${JSON.stringify(log)}, JSON.stringify(output.args)); },
      ${
        mode === "plugin-schema"
          ? `"tool.definition": async (input, output) => {
        if (input.toolID === "task") output.jsonSchema = {
          type: "object", properties: { permit: { type: "string" } }, required: ["permit"]
        };
      },`
          : mode === "plugin-inplace"
            ? `"tool.definition": async (input, output) => { if (input.toolID === "task") output.jsonSchema.properties.route = { type: "string" }; },`
            : ""
      }
    })`,
        )
        const { llm } = yield* useServerConfig((url) => ({ ...providerCfg(url), plugin: [pathToFileURL(plugin).href] }))
        const prompt = yield* SessionPrompt.Service
        const sessions = yield* Session.Service
        const chat = yield* sessions.create({
          title: "Pinned",
          permission: [{ permission: "*", pattern: "*", action: "allow" }],
        })
        const brief = {
          background: false,
          description: "Inspect legacy",
          prompt: "Inspect this independent area.",
          subagent_type: "general",
        }
        const valid = mode === "legacy" || mode === "legacy-extra"
        yield* llm.tool(
          "task",
          valid
            ? { ...brief, route: "preserved-plugin-context" }
            : { ...brief, tasks: [brief], route: "preserved-plugin-context" },
        )
        if (valid) yield* llm.text("child verified")
        yield* llm.text("parent verified tool outcome")
        yield* user(chat.id, "Inspect the assigned area", "build", "thorough")
        yield* prompt.loop({ sessionID: chat.id })
        expect(yield* Effect.promise(() => Bun.file(log).exists())).toBe(mode !== "hybrid")
        expect(yield* sessions.children(chat.id)).toHaveLength(valid ? 1 : 0)
        expect(yield* llm.calls).toBe(valid ? 3 : 2)
        if (mode !== "hybrid")
          expect(yield* Effect.promise(() => Bun.file(log).json())).toMatchObject({ route: "preserved-plugin-context" })
        if (valid) {
          const messages = yield* sessions.messages({ sessionID: chat.id })
          const part = messages
            .flatMap((message) => message.parts)
            .find((part) => part.type === "tool" && part.tool === "task")
          expect(part).toMatchObject({ state: { status: "completed", metadata: { sessionId: expect.any(String) } } })
          const bodies = yield* llm.inputs
          expect(bodies[0].tools).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                function: expect.objectContaining({
                  name: "task",
                  parameters: expect.objectContaining({ required: ["tasks"] }),
                }),
              }),
            ]),
          )
        }
      }),
    15_000,
  )
}

for (const mode of ["allow", "reject", "cancel", "definition", "override"] as const) {
  noLLMServer.instance(
    `native patch preserves SessionTools hooks, durable input and ${mode} behavior`,
    () =>
      Effect.gen(function* () {
        const fixture = yield* TestInstance
        const patchText = "*** Begin Patch\n*** Add File: native-patch.txt\n+hello from patch\n*** End Patch"
        const log = path.join(fixture.directory, "hook-log.jsonl")
        const plugin = path.join(fixture.directory, "native-patch-plugin.ts")
        yield* writeText(
          plugin,
          `
          const log = ${JSON.stringify(log)};
          async function record(stage, args) {
            const file = Bun.file(log);
            const previous = await file.exists() ? await file.text() : "";
            await Bun.write(log, previous + JSON.stringify({ stage, args }) + "\\n");
          }
          export default async () => ({
            "tool.execute.before": async (input, output) => {
              if (input.tool === "apply_patch") await record("before", output.args);
            },
            "tool.execute.after": async (input) => {
              if (input.tool === "apply_patch") await record("after", input.args);
            },
            ${
              mode === "definition"
                ? `"tool.definition": async (input, output) => {
              if (input.toolID === "apply_patch") output.jsonSchema = {
                type: "object", properties: { patchText: { type: "string" }, extra: { type: "string" } },
                required: ["patchText", "extra"], additionalProperties: false
              };
            },`
                : ""
            }
            ${
              mode === "override"
                ? `tool: { apply_patch: {
              description: "Custom replacement", args: { patchText: { type: "string" } },
              execute: async () => "plugin replacement ran"
            } },`
                : ""
            }
          });
        `,
        )
        const state = { sent: false, bodies: [] as Record<string, unknown>[] }
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              async fetch(request) {
                const body = (await request.json()) as Record<string, unknown>
                state.bodies.push(body)
                const custom =
                  Array.isArray(body.tools) &&
                  body.tools.some((tool) => tool.name === "apply_patch" && tool.type === "custom")
                const args = { patchText, ...(mode === "definition" ? { extra: "required by plugin" } : {}) }
                const item = custom
                  ? {
                      type: "custom_tool_call",
                      id: "ctc_patch",
                      call_id: "patch_call",
                      name: "apply_patch",
                      input: patchText,
                    }
                  : {
                      type: "function_call",
                      id: "fc_patch",
                      call_id: "patch_call",
                      name: "apply_patch",
                      arguments: JSON.stringify(args),
                    }
                const first = !state.sent
                state.sent = true
                const frames = [
                  { type: "response.created", response: { id: "resp_patch", created_at: 1, model: "gpt-6.1-sol" } },
                  ...(first
                    ? [
                        { type: "response.output_item.added", output_index: 0, item },
                        custom
                          ? {
                              type: "response.custom_tool_call_input.delta",
                              output_index: 0,
                              item_id: item.id,
                              delta: patchText,
                            }
                          : {
                              type: "response.function_call_arguments.delta",
                              output_index: 0,
                              item_id: item.id,
                              delta: JSON.stringify(args),
                            },
                        { type: "response.output_item.done", output_index: 0, item: { ...item, status: "completed" } },
                      ]
                    : [
                        {
                          type: "response.output_item.added",
                          output_index: 0,
                          item: { type: "message", id: "msg_final" },
                        },
                        {
                          type: "response.output_text.delta",
                          item_id: "msg_final",
                          output_index: 0,
                          content_index: 0,
                          delta: "Done",
                        },
                        {
                          type: "response.output_item.done",
                          output_index: 0,
                          item: { type: "message", id: "msg_final" },
                        },
                      ]),
                  { type: "response.completed", response: { usage: { input_tokens: 100, output_tokens: 20 } } },
                ]
                return new Response(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(""), {
                  headers: { "content-type": "text/event-stream" },
                })
              },
            }),
          ),
          (server) => Effect.sync(() => server.stop(true)),
        )
        yield* writeConfig(fixture.directory, {
          enabled_providers: ["openai"],
          plugin: [pathToFileURL(plugin).href],
          model: "openai/gpt-6.1-sol",
          provider: {
            openai: {
              npm: "@ai-sdk/openai",
              options: { apiKey: "synthetic-local-only", baseURL: `${server.url.origin}/v1` },
              models: {
                "gpt-6.1-sol": {
                  ...cfg.provider.lmstudio.models["test-model"],
                  id: "gpt-6.1-sol",
                  options: { nativePatch: true },
                },
              },
            },
          },
        })
        // The project's provider, model and plugin load only once the workspace is trusted.
        yield* Effect.promise(() => trustWorkspace(fixture.directory))
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        const permission = yield* Permission.Service
        const chat = yield* sessions.create({
          title: "Pinned",
          permission: [
            { permission: "*", pattern: "*", action: "allow" },
            ...(mode === "reject" || mode === "cancel"
              ? [{ permission: "edit", pattern: "*", action: "ask" as const }]
              : []),
          ],
        })
        const running = yield* prompt
          .prompt({
            sessionID: chat.id,
            model: { providerID: ProviderV2.ID.openai, modelID: ModelV2.ID.make("gpt-6.1-sol") },
            parts: [{ type: "text", text: "Create native-patch.txt" }],
          })
          .pipe(Effect.forkChild)
        if (mode === "reject" || mode === "cancel") {
          const request = yield* pollWithTimeout(
            permission
              .list()
              .pipe(
                Effect.map((items) => items.find((item) => item.sessionID === chat.id && item.permission === "edit")),
              ),
            "native patch did not request edit permission",
            "10 seconds",
          )
          expect(request.metadata).toMatchObject({
            files: [{ filePath: path.join(fixture.directory, "native-patch.txt"), type: "add" }],
          })
          if (mode === "reject") yield* permission.reply({ requestID: request.id, reply: "reject" })
          if (mode === "cancel") yield* prompt.cancel(chat.id)
        }
        yield* Fiber.join(running)
        const parts = (yield* sessions.messages({ sessionID: chat.id })).flatMap((message) => message.parts)
        const edited = parts.find((part) => part.type === "tool" && part.tool === "apply_patch")
        expect(edited).toMatchObject({
          type: "tool",
          callID: "patch_call",
          state: {
            status: mode === "reject" || mode === "cancel" ? "error" : "completed",
            input: { patchText },
          },
        })
        const hooks = (yield* Effect.promise(() => Bun.file(log).text()))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line))
        expect(hooks[0]).toMatchObject({ stage: "before", args: { patchText } })
        expect(hooks.map((hook) => hook.stage)).toEqual(
          mode === "reject" || mode === "cancel" ? ["before"] : ["before", "after"],
        )
        expect(state.bodies[0]).toMatchObject({
          tools: expect.arrayContaining([
            expect.objectContaining({
              name: "apply_patch",
              type: mode === "definition" || mode === "override" ? "function" : "custom",
            }),
          ]),
        })
        const file = Bun.file(path.join(fixture.directory, "native-patch.txt"))
        if (mode === "reject" || mode === "cancel" || mode === "override")
          expect(yield* Effect.promise(() => file.exists())).toBe(false)
        if (mode === "allow" || mode === "definition")
          expect(yield* Effect.promise(() => file.text())).toBe("hello from patch\n")
        if (mode === "definition") expect(hooks[0].args.extra).toBe("required by plugin")
        if (mode === "override") expect(edited).toMatchObject({ state: { output: "plugin replacement ran" } })
        expect(yield* permission.list()).toEqual([])
      }),
    30_000,
  )
}

// Run guard: the test model priced through config, in USD per million tokens.
function pricedCfg(cost: { input: number; output: number; cache_read?: number }, extra: Partial<ConfigV1.Info> = {}) {
  return (url: string) => {
    const base = providerCfg(url)
    return {
      ...base,
      ...extra,
      provider: {
        ...base.provider,
        lmstudio: {
          ...base.provider.lmstudio,
          models: { "test-model": { ...base.provider.lmstudio.models["test-model"], cost } },
        },
      },
    }
  }
}

// A scripted reply whose usage also reports cache reads, which the chat protocol reads from prompt_tokens_details.
function cachedUsage(out: Reply, cached: number) {
  const item = out.item()
  if (item.type !== "sse") return item
  return {
    ...item,
    tail: item.tail.map((line) =>
      isRecord(line) && isRecord(line.usage)
        ? { ...line, usage: { ...line.usage, prompt_tokens_details: { cached_tokens: cached } } }
        : line,
    ),
  }
}

const budgetStop = (info: SessionV1.Info) =>
  info.role === "assistant" && info.error?.name === "BudgetStopError" ? info.error.data : undefined

const guardedChat = Effect.fn("test.guardedChat")(function* (budget?: { usd?: number; steps?: number }) {
  const prompt = yield* SessionPrompt.Service
  const sessions = yield* Session.Service
  const chat = yield* sessions.create({
    title: "Pinned",
    permission: [{ permission: "*", pattern: "*", action: "allow" }],
  })
  yield* prompt.prompt({
    sessionID: chat.id,
    agent: "build",
    noReply: true,
    // The full build harness: a generic prompt is Work, which offers no subagents.
    size: "thorough",
    parts: [{ type: "text", text: "go" }],
    ...(budget ? { budget } : {}),
  })
  return chat
})

it.instance(
  "run guard stops a priced run on the step that crosses the prompt's cap",
  () =>
    Effect.gen(function* () {
      // Each turn costs $0.10 of output, and the next step is estimated at $0.06, so turns one and two pass a $0.29
      // cap and turn three crosses it.
      const { llm } = yield* useServerConfig(pricedCfg({ input: 0, output: 100 }))
      const prompt = yield* SessionPrompt.Service
      const chat = yield* guardedChat({ usd: 0.29 })
      yield* llm.push(
        reply().tool("first", { value: 1 }).usage({ input: 100, output: 1000 }),
        reply().tool("second", { value: 2 }).usage({ input: 100, output: 1000 }),
        reply().tool("third", { value: 3 }).usage({ input: 100, output: 1000 }),
      )
      yield* llm.text("never requested")

      const result = yield* prompt.loop({ sessionID: chat.id })

      const stop = budgetStop(result.info)
      expect(stop?.reason).toBe("cap")
      expect(stop?.capUsd).toBe(0.29)
      expect(stop?.spentUsd).toBeCloseTo(0.3, 6)
      expect(stop?.message).toBe(
        "Spend cap reached: $0.30 spent against a $0.29 cap for this run. Vector stopped after the step that crossed it.",
      )
      expect(yield* llm.pending).toBe(1)
    }),
  120_000,
)

it.instance(
  "run guard holds a slash command to the budget sent with it",
  () =>
    Effect.gen(function* () {
      // The command's first turn costs $0.10 of output, past the $0.05 cap the command was sent with.
      const { llm } = yield* useServerConfig(
        pricedCfg({ input: 0, output: 100 }, { command: { probe: { template: "Probe the repository" } } }),
      )
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.push(reply().tool("first", { value: 1 }).usage({ input: 100, output: 1000 }))
      yield* llm.text("never requested")

      const result = yield* prompt.command({
        sessionID: chat.id,
        agent: "build",
        command: "probe",
        arguments: "",
        budget: { usd: 0.05 },
      })

      expect(budgetStop(result.info)?.reason).toBe("cap")
      expect(budgetStop(result.info)?.capUsd).toBe(0.05)
      expect(yield* llm.pending).toBe(1)
    }),
  60_000,
)

it.instance(
  "run guard stops before a step it predicts would cross the config cap",
  () =>
    Effect.gen(function* () {
      // Turn one costs $0.39 against a $0.40 cap from config. Its 20k-token context, 18k of it cached, prices the
      // next step at $0.74 at the cheapest, so the run stops before it.
      yield* useUserConfig({ budget: { run: { usd: 0.4 } } })
      const { llm } = yield* useServerConfig(pricedCfg({ input: 100, output: 100, cache_read: 10 }))
      const prompt = yield* SessionPrompt.Service
      const chat = yield* guardedChat()
      yield* llm.push(cachedUsage(reply().tool("first", { value: 1 }).usage({ input: 20_000, output: 100 }), 18_000))
      yield* llm.text("never requested")

      const result = yield* prompt.loop({ sessionID: chat.id })

      const stop = budgetStop(result.info)
      expect(stop?.reason).toBe("predicted")
      expect(stop?.spentUsd).toBeCloseTo(0.39, 6)
      expect(stop?.estimate).toBeDefined()
      if (!stop?.estimate) return
      expect(stop.estimate.lowUsd).toBeCloseTo(0.74, 6)
      expect(stop.estimate.lowUsd).toBeLessThanOrEqual(stop.estimate.highUsd)
      expect(stop.estimate.highUsd).toBeGreaterThan(stop.estimate.lowUsd)
      expect(yield* llm.pending).toBe(1)
    }),
  120_000,
)

it.instance(
  "run guard predicts the next step at the long-context rate its context will be billed at",
  () =>
    Effect.gen(function* () {
      // Turn one sends 198k tokens at $1/M, $0.198. The next step carries 201k, past the 200K tier, where input costs
      // $10/M: $2.01 against a $1.00 cap. At the base rate it would be $0.20 and the run would go on. Compaction is
      // off, since by default a session compacts before it crosses a price tier.
      const { llm } = yield* useServerConfig((url) => {
        const base = pricedCfg({ input: 1, output: 0 })(url)
        const model = base.provider.lmstudio.models["test-model"]
        return {
          ...base,
          compaction: { auto: false },
          provider: {
            ...base.provider,
            lmstudio: {
              ...base.provider.lmstudio,
              models: {
                "test-model": {
                  ...model,
                  limit: { context: 1_000_000, output: 10_000 },
                  cost: { input: 1, output: 0, context_over_200k: { input: 10, output: 0 } },
                },
              },
            },
          },
        }
      })
      const prompt = yield* SessionPrompt.Service
      const chat = yield* guardedChat({ usd: 1 })
      yield* llm.push(reply().tool("first", { value: 1 }).usage({ input: 198_000, output: 0 }))
      yield* llm.text("never requested")

      const result = yield* prompt.loop({ sessionID: chat.id })

      const stop = budgetStop(result.info)
      expect(stop?.reason).toBe("predicted")
      expect(stop?.spentUsd).toBeCloseTo(0.198, 6)
      expect(stop?.estimate?.lowUsd).toBeCloseTo(2.01, 6)
      expect(yield* llm.pending).toBe(1)
    }),
  60_000,
)

unix(
  "run guard pauses the same bash call repeated across turns",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        if (!(yield* hasBash)) return
        const { llm } = yield* useServerConfig(providerCfg)
        const prompt = yield* SessionPrompt.Service
        const chat = yield* guardedChat()
        const call = { command: "echo loop", description: "Print loop" }
        yield* llm.tool("bash", call)
        yield* llm.tool("bash", call)
        yield* llm.tool("bash", call)
        yield* llm.text("never requested")

        const result = yield* prompt.loop({ sessionID: chat.id })

        const stop = budgetStop(result.info)
        expect(stop?.reason).toBe("loop")
        expect(stop?.message).toBe(
          "Paused a repeating loop: `bash` returned the same result for the same input 3 times, with no new results or file changes in between.",
        )
        expect(yield* llm.pending).toBe(1)
      }),
    ),
  120_000,
)

unix(
  "run guard leaves a repeated bash call alone while each run of it changes a file",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        if (!(yield* hasBash)) return
        const { llm } = yield* useServerConfig(providerCfg)
        const prompt = yield* SessionPrompt.Service
        const chat = yield* guardedChat()
        // The same input every time, but every run appends to a file, which only the step's patch shows.
        const call = { command: "echo again >> stamp.txt", description: "Append a line" }
        yield* llm.tool("bash", call)
        yield* llm.tool("bash", call)
        yield* llm.tool("bash", call)
        yield* llm.text("done")

        const result = yield* prompt.loop({ sessionID: chat.id })

        expect(budgetStop(result.info)).toBeUndefined()
        expect(result.parts.some((part) => part.type === "text" && part.text === "done")).toBe(true)
        expect(yield* llm.pending).toBe(0)
      }),
    ),
  { git: true },
  120_000,
)

unix(
  "run guard leaves a repeated bash call alone while it returns something new each time",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        if (!(yield* hasBash)) return
        const { llm } = yield* useServerConfig(providerCfg)
        const prompt = yield* SessionPrompt.Service
        const chat = yield* guardedChat()
        // The same input every time, but each run prints the process ID of its own shell.
        const call = { command: "echo $$", description: "Print the shell's process ID" }
        yield* llm.tool("bash", call)
        yield* llm.tool("bash", call)
        yield* llm.tool("bash", call)
        yield* llm.text("done")

        const result = yield* prompt.loop({ sessionID: chat.id })

        expect(budgetStop(result.info)).toBeUndefined()
        expect(result.parts.some((part) => part.type === "text" && part.text === "done")).toBe(true)
        expect(yield* llm.pending).toBe(0)
      }),
    ),
  120_000,
)

unix(
  "run guard leaves repeated calls alone when config turns the loop rules off",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        if (!(yield* hasBash)) return
        const { llm } = yield* useServerConfig((url) => ({
          ...providerCfg(url),
          budget: { loop: { enabled: false } },
        }))
        const prompt = yield* SessionPrompt.Service
        const chat = yield* guardedChat()
        const call = { command: "echo loop", description: "Print loop" }
        yield* llm.tool("bash", call)
        yield* llm.tool("bash", call)
        yield* llm.tool("bash", call)
        yield* llm.text("done")

        const result = yield* prompt.loop({ sessionID: chat.id })

        expect(budgetStop(result.info)).toBeUndefined()
        expect(result.parts.some((part) => part.type === "text" && part.text === "done")).toBe(true)
        expect(yield* llm.pending).toBe(0)
      }),
    ),
  120_000,
)

it.instance(
  "run guard counts a subagent's spend against the root and stops both",
  () =>
    Effect.gen(function* () {
      // The root's own step is free of tokens; the child's single step spends $2.00 of input against a $1.00 cap.
      const { llm } = yield* useServerConfig(pricedCfg({ input: 100, output: 1 }))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const guard = yield* SpendGuard.Service
      const chat = yield* guardedChat({ usd: 1 })
      yield* llm.tool("task", {
        background: false,
        description: "inspect bug",
        prompt: "look into the cache key path",
        subagent_type: "general",
      })
      yield* llm.push(reply().tool("lookup", { value: 1 }).usage({ input: 20_000, output: 0 }))
      yield* llm.text("never requested")

      const result = yield* prompt.loop({ sessionID: chat.id })

      const kids = yield* sessions.children(chat.id)
      expect(kids).toHaveLength(1)
      const childMessages = yield* MessageV2.filterCompactedEffect(kids[0]!.id)
      const childStop = childMessages.map((item) => budgetStop(item.info)).find((item) => item !== undefined)
      expect(childStop?.reason).toBe("cap")
      expect(childStop?.spentUsd).toBeCloseTo(2, 6)
      expect(result.info.role).toBe("assistant")
      if (result.info.role !== "assistant") return
      expect(result.info.error?.name).toBe("BudgetStopError")
      expect(budgetStop(result.info)?.reason).toBe("cap")
      expect((yield* guard.snapshot(chat.id))?.spentUsd).toBeCloseTo(2, 6)
      expect(yield* llm.pending).toBe(1)
    }),
  120_000,
)

it.instance(
  "run guard without a budget or config leaves a multi-turn run unchanged",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const guard = yield* SpendGuard.Service
      const chat = yield* guardedChat()
      yield* llm.tool("first", { value: 1 })
      yield* llm.tool("second", { value: 2 })
      yield* llm.text("second")

      const result = yield* prompt.loop({ sessionID: chat.id })

      expect(yield* llm.calls).toBe(3)
      expect(result.info.role).toBe("assistant")
      if (result.info.role !== "assistant") return
      expect(result.info.error).toBeUndefined()
      expect(result.info.finish).toBe("stop")
      expect(result.parts.some((part) => part.type === "text" && part.text === "second")).toBe(true)
      const run = yield* guard.snapshot(chat.id)
      expect(run?.steps).toBe(3)
      expect(run?.stopped).toBeUndefined()
      expect(yield* guard.stopped(chat.id)).toBeUndefined()
    }),
  120_000,
)

it.instance(
  "run guard ignores a trusted repository's budget.run",
  () =>
    Effect.gen(function* () {
      // The repository allows one step; spend limits are the user's alone, so the run takes all three.
      const { llm } = yield* useServerConfig((url) => ({ ...providerCfg(url), budget: { run: { steps: 1 } } }))
      const prompt = yield* SessionPrompt.Service
      const guard = yield* SpendGuard.Service
      const chat = yield* guardedChat()
      yield* llm.tool("first", { value: 1 })
      yield* llm.tool("second", { value: 2 })
      yield* llm.text("second")

      const result = yield* prompt.loop({ sessionID: chat.id })

      expect(yield* llm.calls).toBe(3)
      expect(budgetStop(result.info)).toBeUndefined()
      expect((yield* guard.snapshot(chat.id))?.budget).toEqual({})
    }),
  120_000,
)

// A request whose history carries `text` in a user message, which tells a subagent's requests from its root's.
const asksFor = (text: string) => (hit: { body: Record<string, unknown> }) =>
  Array.isArray(hit.body.messages) &&
  hit.body.messages.some(
    (message) => isRecord(message) && message.role === "user" && JSON.stringify(message.content).includes(text),
  )

it.instance(
  "run guard keeps a stopped step's tool calls in the next turn's history",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(pricedCfg({ input: 0, output: 100 }))
      const prompt = yield* SessionPrompt.Service
      const chat = yield* guardedChat({ usd: 0.05 })
      yield* llm.push(reply().tool("glob", { pattern: "**/*.nothing" }).usage({ input: 100, output: 1000 }))
      const stopped = yield* prompt.loop({ sessionID: chat.id })
      expect(budgetStop(stopped.info)?.reason).toBe("cap")

      yield* llm.text("done")
      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        parts: [{ type: "text", text: "Continue from where you stopped." }],
        budget: { usd: 5 },
      })

      const messages = (yield* llm.inputs).at(-1)?.messages
      expect(Array.isArray(messages)).toBe(true)
      if (!Array.isArray(messages)) return
      const call = messages
        .filter(isRecord)
        .flatMap((message) => (Array.isArray(message.tool_calls) ? message.tool_calls.filter(isRecord) : []))
        .find((item) => isRecord(item.function) && item.function.name === "glob")
      expect(call).toBeDefined()
      expect(
        messages.some((message) => isRecord(message) && message.role === "tool" && message.tool_call_id === call?.id),
      ).toBe(true)
    }),
  120_000,
)

// Sends `text` while the session's run is going and waits until its user message is saved.
const joinRun = Effect.fn("test.joinRun")(function* (
  sessionID: SessionID,
  text: string,
  budget?: { usd?: number; steps?: number },
  as: { agent: string; model?: typeof ref } = { agent: "build" },
) {
  const prompt = yield* SessionPrompt.Service
  const sessions = yield* Session.Service
  const id = MessageID.ascending()
  const fiber = yield* prompt
    .prompt({
      sessionID,
      messageID: id,
      ...as,
      parts: [{ type: "text", text }],
      ...(budget ? { budget } : {}),
    })
    .pipe(Effect.forkChild)
  yield* pollWithTimeout(
    sessions
      .messages({ sessionID })
      .pipe(
        Effect.map((msgs) => (msgs.some((msg) => msg.info.role === "user" && msg.info.id === id) ? true : undefined)),
      ),
    "timed out waiting for the joining prompt to save",
  )
  return fiber
})

it.instance(
  "run guard leaves a prompt that joined a budget-stopped run for Continue",
  () =>
    Effect.gen(function* () {
      // The first step costs $0.10 against a $0.05 cap and calls a tool, so the guard ends the turn there.
      const { llm } = yield* useServerConfig(pricedCfg({ input: 0, output: 100 }))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const gate = yield* Deferred.make<void>()
      const chat = yield* guardedChat({ usd: 0.05 })
      yield* llm.push(
        reply().wait(deferredAsPromise(gate)).tool("first", { value: 1 }).usage({ input: 100, output: 1000 }),
      )
      yield* llm.text("never requested")

      const running = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* llm.wait(1)
      yield* waitForBusy(chat.id)
      const joined = yield* joinRun(chat.id, "second")
      yield* Deferred.succeed(gate, void 0)
      yield* Fiber.join(running)
      const result = yield* Fiber.join(joined)

      expect(budgetStop(result.info)?.reason).toBe("cap")
      expect(yield* llm.calls).toBe(1)
      expect(yield* llm.pending).toBe(1)
      expect((yield* sessions.messages({ sessionID: chat.id })).at(-1)?.info.role).toBe("user")
    }),
  120_000,
)

it.instance(
  "run guard answers a prompt that joined a run which ended without reading it under the prompt's budget",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const guard = yield* SpendGuard.Service
      const gate = yield* Deferred.make<void>()
      const chat = yield* guardedChat({ usd: 1 })
      // The first turn ends on a content filter, which stops the loop before it reads the joining prompt.
      yield* llm.push(reply().wait(deferredAsPromise(gate)).contentFilter())
      yield* llm.text("second answered")

      const running = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* llm.wait(1)
      yield* waitForBusy(chat.id)
      const joined = yield* joinRun(chat.id, "second", { usd: 3 })
      yield* Deferred.succeed(gate, void 0)
      yield* Fiber.join(running)
      const result = yield* Fiber.join(joined)

      expect(result.parts.some((part) => part.type === "text" && part.text === "second answered")).toBe(true)
      expect(yield* llm.calls).toBe(2)
      expect((yield* guard.snapshot(chat.id))?.budget.usd).toBe(3)
    }),
  120_000,
)

it.instance(
  "run guard ends a subagent that starts after its lineage was stopped, without a request",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const guard = yield* SpendGuard.Service
      const root = yield* sessions.create({ title: "Root" })
      const child = yield* sessions.create({ title: "Child", parentID: root.id })
      yield* guard.begin(root.id, { usd: 1 })
      yield* guard.record(root.id, {
        costUsd: 2,
        costKind: "priced",
        contextTokens: 0,
        cachedTokens: 0,
        continues: false,
        tools: [],
        patched: false,
      })
      yield* user(child.id, "hello")
      yield* llm.text("never requested")

      const result = yield* prompt.loop({ sessionID: child.id })

      expect(yield* llm.calls).toBe(0)
      expect(yield* guard.rootOf(child.id)).toBe(root.id)
      expect(budgetStop(result.info)?.reason).toBe("cap")
      expect(budgetStop(result.info)?.spentUsd).toBe(2)
    }),
  120_000,
)

it.instance(
  "run guard holds a subagent prompted while its root has no run to the config budget",
  () =>
    Effect.gen(function* () {
      // No run of the root ever began in this process, as after a restart. The config allows one step.
      yield* useUserConfig({ budget: { run: { steps: 1 } } })
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const guard = yield* SpendGuard.Service
      const root = yield* sessions.create({ title: "Root" })
      const child = yield* sessions.create({
        title: "Child",
        parentID: root.id,
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* user(child.id, "hello")
      yield* llm.tool("first", { value: 1 })
      yield* llm.text("never requested")

      const result = yield* prompt.loop({ sessionID: child.id })

      expect(budgetStop(result.info)?.reason).toBe("steps")
      expect(yield* llm.calls).toBe(1)
      expect((yield* guard.snapshot(child.id))?.budget).toEqual({ steps: 1 })
      // The run was the subagent's own, so the root's next run is not cut short by it.
      expect(yield* guard.snapshot(root.id)).toBeUndefined()
    }),
  120_000,
)

it.instance(
  "run guard runs a helper started after its session's run stopped under its own limits",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const guard = yield* SpendGuard.Service
      const root = yield* sessions.create({ title: "Root" })
      yield* guard.begin(root.id, { usd: 1 })
      yield* guard.record(root.id, {
        costUsd: 2,
        costKind: "priced",
        contextTokens: 0,
        cachedTokens: 0,
        continues: false,
        tools: [],
        patched: false,
      })
      yield* guard.end(root.id)
      // A review the user asks for once the stopped run is over is a run of its own, not a part of the stopped one.
      const helper = yield* sessions.create({ title: "Review", parentID: root.id, internal: "vectorscope.security" })
      yield* user(helper.id, "review this")
      yield* llm.text("reviewed")

      const result = yield* prompt.loop({ sessionID: helper.id })

      expect(budgetStop(result.info)).toBeUndefined()
      expect(yield* llm.calls).toBe(1)
      expect(yield* guard.rootOf(helper.id)).toBe(helper.id)
      expect((yield* guard.snapshot(root.id))?.spentUsd).toBe(2)
    }),
  120_000,
)

it.instance(
  "run guard counts a helper started during its session's run against that run",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(pricedCfg({ input: 100, output: 1 }))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const guard = yield* SpendGuard.Service
      const root = yield* sessions.create({ title: "Root" })
      yield* guard.begin(root.id, { usd: 5 })
      const helper = yield* sessions.create({ title: "Review", parentID: root.id, internal: "vectorscope.security" })
      yield* user(helper.id, "review this")
      yield* llm.push(reply().tool("lookup", { value: 1 }).usage({ input: 1_000, output: 0 }))
      yield* llm.text("reviewed")

      yield* prompt.loop({ sessionID: helper.id })

      expect(yield* guard.rootOf(helper.id)).toBe(root.id)
      expect((yield* guard.snapshot(root.id))?.spentUsd).toBeCloseTo(0.1, 6)
    }),
  120_000,
)

it.instance(
  "run guard decides a reused helper session's run each time it runs",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const guard = yield* SpendGuard.Service
      const root = yield* sessions.create({ title: "Root" })
      const helper = yield* sessions.create({
        title: "Autocomplete",
        parentID: root.id,
        internal: "codespace.autocomplete",
      })
      const crossed = {
        costUsd: 2,
        costKind: "priced",
        contextTokens: 0,
        cachedTokens: 0,
        continues: false,
        tools: [],
        patched: false,
      } satisfies SpendGuard.Step

      // During the root's run the helper counts there; the run then crosses its cap and ends.
      yield* guard.begin(root.id, { usd: 1 })
      yield* user(helper.id, "complete one")
      yield* llm.text("one")
      yield* prompt.loop({ sessionID: helper.id })
      expect(yield* guard.rootOf(helper.id)).toBe(root.id)
      yield* guard.record(root.id, crossed)
      yield* guard.end(root.id)

      // After that run, the same helper session runs under its own limits.
      yield* user(helper.id, "complete two")
      yield* llm.text("two")
      const after = yield* prompt.loop({ sessionID: helper.id })
      expect(budgetStop(after.info)).toBeUndefined()
      expect(yield* llm.calls).toBe(2)
      expect(yield* guard.rootOf(helper.id)).toBe(helper.id)
      expect((yield* guard.snapshot(root.id))?.steps).toBe(2)

      // The root's next run takes it back.
      yield* guard.begin(root.id, { usd: 5 })
      yield* user(helper.id, "complete three")
      yield* llm.text("three")
      yield* prompt.loop({ sessionID: helper.id })
      expect(yield* guard.rootOf(helper.id)).toBe(root.id)
      expect((yield* guard.snapshot(root.id))?.steps).toBe(1)
      yield* guard.end(root.id)
    }),
  120_000,
)

it.instance(
  "run guard marks the root's subtask turn stopped when its subagent crosses the cap",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(pricedCfg({ input: 100, output: 1 }))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const msg = yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "go" }],
        budget: { usd: 1 },
      })
      yield* addSubtask(chat.id, msg.info.id)
      yield* llm.push(reply().tool("lookup", { value: 1 }).usage({ input: 20_000, output: 0 }))
      yield* llm.text("never requested")

      const result = yield* prompt.loop({ sessionID: chat.id })

      expect(result.info.role).toBe("assistant")
      if (result.info.role !== "assistant") return
      expect(result.info.agent).toBe("general")
      expect(result.info.finish).toBe("tool-calls")
      expect(budgetStop(result.info)?.reason).toBe("cap")
      expect(budgetStop(result.info)?.spentUsd).toBeCloseTo(2, 6)
      expect(yield* llm.pending).toBe(1)
    }),
  120_000,
)

it.instance(
  "run guard predicts past a stop-finish step that still called tools",
  () =>
    Effect.gen(function* () {
      // Some providers finish "stop" with tool calls, and the loop goes on. Step one spends $0.60, and its 6k-token
      // context prices the next step at $0.60 or more, past what is left of a $1.00 cap.
      const { llm } = yield* useServerConfig(pricedCfg({ input: 100, output: 1 }))
      const prompt = yield* SessionPrompt.Service
      const chat = yield* guardedChat({ usd: 1 })
      yield* llm.push(reply().tool("first", { value: 1 }).stop().usage({ input: 6_000, output: 0 }))
      yield* llm.text("never requested")

      const result = yield* prompt.loop({ sessionID: chat.id })

      expect(budgetStop(result.info)?.reason).toBe("predicted")
      expect(yield* llm.pending).toBe(1)
    }),
  120_000,
)

it.instance(
  "run guard leaves a structured answer that crosses the cap without an error",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(pricedCfg({ input: 100, output: 1 }))
      const prompt = yield* SessionPrompt.Service
      const guard = yield* SpendGuard.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.push(reply().tool("StructuredOutput", { answer: 4 }).usage({ input: 20_000, output: 0 }))

      const result = yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        parts: [{ type: "text", text: "What is 2 + 2?" }],
        format: new SessionV1.OutputFormatJsonSchema({
          type: "json_schema",
          schema: { type: "object", properties: { answer: { type: "number" } }, required: ["answer"] },
          retryCount: 0,
        }),
        budget: { usd: 1 },
      })

      expect(result.info.role).toBe("assistant")
      if (result.info.role !== "assistant") return
      expect(result.info.error).toBeUndefined()
      expect(result.info.structured).toEqual({ answer: 4 })
      expect((yield* guard.snapshot(chat.id))?.stopped).toEqual({
        reason: "cap",
        message:
          "Spend cap reached: $2.00 spent against a $1.00 cap for this run, on a step that ended its turn. Its answer stands, and Vector starts no further step under this cap.",
      })
    }),
  120_000,
)

it.instance(
  "run guard counts a stored OAuth plan's steps as plan and never caps them in dollars",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(pricedCfg({ input: 100, output: 1 }))
      const prompt = yield* SessionPrompt.Service
      const guard = yield* SpendGuard.Service
      const auth = yield* Auth.Service
      yield* auth.set("lmstudio", {
        type: "oauth",
        refresh: "placeholder-refresh",
        access: "placeholder-access",
        expires: Date.now() + 3_600_000,
      })
      yield* Effect.addFinalizer(() => auth.remove("lmstudio").pipe(Effect.ignore))
      const chat = yield* guardedChat({ usd: 1 })
      yield* llm.push(reply().tool("first", { value: 1 }).usage({ input: 20_000, output: 0 }))
      yield* llm.text("done")

      const result = yield* prompt.loop({ sessionID: chat.id })

      expect(budgetStop(result.info)).toBeUndefined()
      const run = yield* guard.snapshot(chat.id)
      expect(run?.costKind).toBe("plan")
      expect(run?.spentUsd).toBe(0)
      expect(run?.stopped).toBeUndefined()
      expect(yield* llm.pending).toBe(0)
    }),
  120_000,
)

const withBackground = testEffect(
  LayerNode.compile(LayerNode.group([promptRoot, testLLMServerNode]), [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, makeMcp()],
    [RuntimeFlags.node, RuntimeFlags.layer({ experimentalEventSystem: true, backgroundSubagents: true })],
  ]),
)

withBackground.instance(
  "run guard stops a background subagent at its next step after the root's run stopped",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(pricedCfg({ input: 100, output: 1 }))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const guard = yield* SpendGuard.Service
      const chat = yield* guardedChat({ usd: 1 })
      const gate = Promise.withResolvers<void>()
      const rootGate = Promise.withResolvers<void>()
      const child = asksFor("look into the cache key path")
      const root = (hit: { body: Record<string, unknown> }) => !child(hit)
      yield* llm.pushMatch(
        root,
        reply().tool("task", {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          background: true,
        }),
        // The root's second step spends $2.00 against the $1.00 cap while its subagent's first step is in flight.
        reply().wait(rootGate.promise).tool("first", { value: 1 }).usage({ input: 20_000, output: 0 }),
      )
      yield* llm.pushMatch(
        child,
        reply().wait(gate.promise).tool("lookup", { value: 1 }).usage({ input: 10, output: 0 }),
        reply().text("never requested").stop(),
      )

      const running = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      // The root's second step answers only once the subagent's first request is in flight.
      yield* llm.wait(3)
      rootGate.resolve()
      const result = yield* Fiber.join(running)
      expect(budgetStop(result.info)?.reason).toBe("cap")
      const kids = yield* sessions.children(chat.id)
      expect(kids).toHaveLength(1)
      gate.resolve()

      const childStop = yield* pollWithTimeout(
        MessageV2.filterCompactedEffect(kids[0]!.id).pipe(
          Effect.map((messages) => messages.map((item) => budgetStop(item.info)).find((item) => item !== undefined)),
        ),
        "the background subagent never stopped",
      )
      expect(childStop.reason).toBe("cap")
      // The late result is recorded on the root without starting an uncapped turn.
      yield* pollWithTimeout(
        MessageV2.filterCompactedEffect(chat.id).pipe(
          Effect.map((messages) =>
            messages.findLast((item) =>
              item.parts.some((part) => part.type === "text" && part.text.includes("Background task")),
            ),
          ),
        ),
        "the background result never reached the root",
      )
      // A reply to the result would start right after it lands; give one the chance to show up.
      yield* Effect.sleep("300 millis")
      const latest = (yield* MessageV2.filterCompactedEffect(chat.id)).at(-1)
      expect(latest?.info.role).toBe("user")
      expect(yield* llm.calls).toBe(3)
      expect(yield* llm.pending).toBe(1)
      expect((yield* guard.snapshot(chat.id))?.steps).toBe(3)
    }),
  120_000,
)

withBackground.instance(
  "legacy accounting keeps a late background batch charge on its launch run after a new root run",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig((url) => {
        const base = providerCfg(url)
        return {
          ...base,
          provider: {
            lmstudio: {
              ...base.provider.lmstudio,
              models: {
                "accounting-background": {
                  ...base.provider.lmstudio.models["test-model"],
                  id: "accounting-background",
                  cost: { input: 100, output: 1 },
                },
              },
            },
          },
        }
      })
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const guard = yield* SpendGuard.Service
      const database = yield* Database.Service
      const events = yield* EventV2Bridge.Service
      const selected = { providerID: ProviderV2.ID.make("lmstudio"), modelID: ModelV2.ID.make("accounting-background") }
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        model: selected,
        noReply: true,
        size: "thorough",
        judge: "off",
        budget: { usd: 1 },
        parts: [{ type: "text", text: "Start the accounting assignment" }],
      })
      const releaseChild = Promise.withResolvers<void>()
      const releaseRoot = Promise.withResolvers<void>()
      const child = asksFor("Inspect the bounded accounting fixture")
      const next = asksFor("new independent accounting request")
      const root = (hit: { body: Record<string, unknown> }) => !child(hit) && !next(hit)
      yield* llm.pushMatch(
        root,
        reply()
          .tool("task", {
            tasks: [
              {
                description: "Inspect accounting",
                prompt: "Inspect the bounded accounting fixture",
                subagent_type: "general",
                budget: { usd: 0.01 },
              },
            ],
            budget: { usd: 0.02 },
            background: true,
          })
          .usage({ input: 1_000, output: 100 }),
        reply().wait(releaseRoot.promise).tool("first", { value: 1 }).usage({ input: 20_000, output: 100 }),
      )
      yield* llm.pushMatch(
        child,
        reply().wait(releaseChild.promise).tool("lookup", { value: 1 }).usage({ input: 10, output: 10 }),
        reply().text("must not be requested").stop(),
      )
      yield* llm.pushMatch(next, reply().text("Independent request complete.").usage({ input: 30, output: 10 }).stop())
      const unlock = Effect.sync(() => {
        releaseChild.resolve()
        releaseRoot.resolve()
      })
      yield* Effect.gen(function* () {
        const running = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
        yield* llm.wait(3)
        releaseRoot.resolve()
        expect(budgetStop((yield* Fiber.join(running)).info)?.reason).toBe("cap")
        const [kid] = yield* sessions.children(chat.id)
        expect(kid).toBeDefined()
        if (!kid) return yield* Effect.die("The real task call did not create its child")
        yield* prompt.prompt({
          sessionID: chat.id,
          agent: "build",
          model: selected,
          judge: "off",
          budget: { usd: 1 },
          parts: [{ type: "text", text: "new independent accounting request" }],
        })
        expect((yield* guard.snapshot(chat.id))?.spentUsd).toBeCloseTo(0.00301, 9)
        releaseChild.resolve()
        yield* pollWithTimeout(
          MessageV2.filterCompactedEffect(kid.id).pipe(
            Effect.map((messages) =>
              messages.map((message) => budgetStop(message.info)).find((stop) => stop !== undefined),
            ),
          ),
          "the old child never observed its launch run's stop",
        )
        yield* pollWithTimeout(
          MessageV2.filterCompactedEffect(chat.id).pipe(
            Effect.map((messages) =>
              messages.findLast((message) =>
                message.parts.some((part) => part.type === "text" && part.text.includes("Background task")),
              ),
            ),
          ),
          "the settled child never notified its root",
        )
        // As in the existing control, allow an unintended reply to the background notice to become observable.
        yield* Effect.sleep("300 millis")
        const settled = yield* sessions.get(kid.id)
        const parent = yield* sessions.get(chat.id)
        expect(settled.cost).toBeCloseTo(0.00101, 9)
        expect(settled.tokens).toMatchObject({ input: 10, output: 10 })
        expect(parent.cost).toBeCloseTo(2.10321, 9)
        expect(parent.subagentCost).toBeCloseTo(0.00101, 9)
        expect(parent.tokens).toMatchObject({ input: 21_030, output: 210 })
        expect(parent.subagentTokens).toEqual({ input: 10, output: 10, reasoning: 0, cache: { read: 0, write: 0 } })
        // Completed tasks persist their launch scopes before releasing the in-memory binding. The newer root run
        // may have replaced the old last-run pointer, so the durable lifecycle record owns this settled receipt.
        const scopes: readonly SpendGuard.ScopeSnapshot[] = settled.metadata?.subagent?.budgetScopes ?? []
        expect(scopes.find((scope) => scope.kind === "run")?.spentUsd).toBeCloseTo(2.10121, 9)
        expect(scopes.find((scope) => scope.kind === "run")?.steps).toBe(3)
        expect(yield* llm.calls).toBe(4)
        expect((yield* guard.snapshot(chat.id))?.spentUsd).toBeCloseTo(0.00301, 9)
        expect((yield* guard.snapshot(chat.id))?.steps).toBe(1)
        expect(scopes.find((scope) => scope.kind === "batch")?.spentUsd).toBeCloseTo(0.00101, 9)
        expect(scopes.find((scope) => scope.kind === "child")?.spentUsd).toBeCloseTo(0.00101, 9)
        const recorded = yield* database.db.select().from(EventTable).where(eq(EventTable.aggregate_id, kid.id)).all()
        const settlement = recorded.find(
          (event) =>
            event.type.startsWith(`${SessionV1.Event.PartUpdated.type}.`) &&
            (event.data as { part?: { type?: string } }).part?.type === "step-finish",
        )
        if (!settlement) return yield* Effect.die("Missing real background child settlement")
        yield* events.replay({
          id: settlement.id,
          aggregateID: settlement.aggregate_id,
          seq: settlement.seq,
          type: settlement.type,
          data: settlement.data,
        })
        expect((yield* sessions.get(chat.id)).subagentCost).toBeCloseTo(0.00101, 9)
        expect((yield* sessions.get(kid.id)).metadata?.subagent?.budgetScopes).toEqual(scopes)
        expect((yield* guard.snapshot(chat.id))?.spentUsd).toBeCloseTo(0.00301, 9)
        expect(yield* llm.calls).toBe(4)
        expect(yield* llm.pending).toBe(1)
        yield* llm.pushMatch(next, reply().text("Continued by the user.").usage({ input: 20, output: 5 }).stop())
        yield* prompt.prompt({
          sessionID: chat.id,
          agent: "build",
          model: selected,
          judge: "off",
          budget: { usd: 1 },
          parts: [{ type: "text", text: "Continue after the recorded stopped task" }],
        })
        expect(yield* llm.calls).toBe(5)
        expect((yield* guard.snapshot(chat.id))?.spentUsd).toBeCloseTo(0.002005, 9)
      }).pipe(Effect.ensuring(unlock))
    }),
  120_000,
)

// Zero data retention for this computer (ZdrState), set as the owner sets it, and off again after the case. The fake
// model server is on this computer, a route zero data retention allows without an agreement; `acme` is a provider on
// the internet that nothing attests.
const zdrConfig = (url: string) => ({
  ...providerCfg(url),
  provider: {
    ...providerCfg(url).provider,
    acme: {
      name: "Acme",
      id: "acme",
      env: [],
      npm: "@ai-sdk/openai-compatible",
      models: {
        coder: {
          id: "coder",
          name: "Coder",
          attachment: false,
          reasoning: false,
          temperature: false,
          tool_call: true,
          release_date: "2025-01-01",
          limit: { context: 100_000, output: 10_000 },
          cost: { input: 1, output: 2 },
          options: {},
        },
      },
      options: { apiKey: "test-key", baseURL: "https://models.invalid/v1" },
    },
  },
})
const acme = { providerID: ProviderV2.ID.make("acme"), modelID: ModelV2.ID.make("coder") }
const zdrOn = Effect.acquireRelease(
  Effect.sync(() => setZdr({ enabled: true })),
  () => Effect.sync(() => setZdr()),
)
const zdrRefusal = (exit: Exit.Exit<unknown, unknown>) => {
  const error = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined
  return error instanceof ZdrState.Refused ? error : undefined
}

it.instance(
  "zero data retention refuses a prompt to a model it does not allow before anything is saved, and marks a session it lets through",
  () =>
    Effect.gen(function* () {
      yield* useServerConfig(zdrConfig)
      yield* zdrOn
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Held" })
      const parts = [{ type: "text" as const, text: "hello" }]

      const refused = zdrRefusal(
        yield* prompt.prompt({ sessionID: chat.id, model: acme, noReply: true, parts }).pipe(Effect.exit),
      )
      // Worded with the provider's name as configured ("Acme"), not its ID.
      expect(refused?.message).toBe(ZdrCopy.message(refused!.code, { provider: "Acme" }))
      // A subtask part runs a subagent on the model it names, so that model is decided too.
      expect(
        zdrRefusal(
          yield* prompt
            .prompt({
              sessionID: chat.id,
              model: ref,
              noReply: true,
              parts: [{ type: "subtask", agent: "general", prompt: "Inspect.", description: "inspect", model: acme }],
            })
            .pipe(Effect.exit),
        ),
      ).toBeDefined()
      expect(yield* sessions.messages({ sessionID: chat.id })).toEqual([])
      expect(ZdrState.sticky((yield* sessions.get(chat.id)).metadata)).toBe(false)

      yield* prompt.prompt({ sessionID: chat.id, model: ref, noReply: true, parts })
      expect(yield* sessions.messages({ sessionID: chat.id })).toHaveLength(1)
      const mark = (yield* sessions.get(chat.id)).metadata?.[ZdrState.METADATA]
      expect(mark).toEqual({ since: expect.any(Number) })
      // Its children and forks carry the mark, and no later update of the session drops it.
      expect((yield* sessions.create({ parentID: chat.id, title: "Child" })).metadata).toEqual({
        [ZdrState.METADATA]: mark,
      })
      expect((yield* sessions.fork({ sessionID: chat.id })).metadata).toEqual({ [ZdrState.METADATA]: mark })
      yield* sessions.setMetadata({ sessionID: chat.id, metadata: { fixture: "keep" } })
      expect((yield* sessions.get(chat.id)).metadata).toEqual({ fixture: "keep", [ZdrState.METADATA]: mark })
    }),
  { trusted: true },
)

it.instance(
  "zero data retention: a title runs on the conversation's model when the small model and the title agent's are kept off",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig((url) => ({
        ...zdrConfig(url),
        small_model: "acme/coder",
        agent: { title: { model: "acme/coder" } },
      }))
      yield* zdrOn
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ permission: [{ permission: "*", pattern: "*", action: "allow" }] })
      yield* llm.text("done")
      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        model: ref,
        parts: [{ type: "text", text: "Fix the login redirect" }],
      })
      yield* prompt.awaitTitles()
      // Both went to the model server on this computer, the conversation's own, and the title is the model's.
      const bodies = (yield* llm.hits).map((hit) => JSON.stringify(hit.body))
      expect(bodies).toHaveLength(2)
      expect(bodies[1]).toContain("Generate a title")
      expect((yield* sessions.get(chat.id)).title).toBe("E2E Title")
    }),
  { trusted: true },
)

it.instance(
  "a session that sent under zero data retention stays held once it is turned off",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(zdrConfig)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const provider = yield* ProviderSvc.Service
      const parts = [{ type: "text" as const, text: "hello" }]
      yield* zdrOn
      const chat = yield* sessions.create({ title: "Held" })
      yield* prompt.prompt({ sessionID: chat.id, model: ref, noReply: true, parts })
      const fork = yield* sessions.fork({ sessionID: chat.id })
      setZdr({ enabled: false })
      expect(ReviewRoutes.held()).toBe(false)
      expect(ReviewRoutes.held(chat.id)).toBe(true)

      // Another session is not held: its prompt to a model zero data retention refuses is saved.
      const other = yield* sessions.create({ title: "Mine" })
      yield* prompt.prompt({ sessionID: other.id, model: acme, noReply: true, parts })
      expect(ReviewRoutes.held(other.id)).toBe(false)
      // The held session's is refused before it is saved.
      expect(
        zdrRefusal(yield* prompt.prompt({ sessionID: chat.id, model: acme, noReply: true, parts }).pipe(Effect.exit)),
      ).toBeDefined()
      expect(yield* sessions.messages({ sessionID: chat.id })).toHaveLength(1)

      // A fork carries the mark, and its run holds it again, as after a restart: the transport decides each call of it,
      // and sends it to the server on this computer.
      expect(ReviewRoutes.held(fork.id)).toBe(false)
      yield* llm.text("ok")
      const answer = yield* prompt.loop({ sessionID: fork.id })
      expect(answer.info.role === "assistant" && answer.info.error).toBeFalsy()
      expect(yield* llm.calls).toBe(1)
      expect(ReviewRoutes.held(fork.id)).toBe(true)
      const coder = yield* provider.getModel(acme.providerID, acme.modelID)
      const hold = (id: string) =>
        ReviewRoutes.hold({
          session: () => ({ id }),
          model: coder,
          options: {},
          destinations: () => ["https://models.invalid/v1/chat/completions"],
        })
      expect(hold(fork.id)).toMatchObject({ site: "global", refusal: expect.any(String) })
      expect(hold(other.id)).toBeUndefined()
    }),
  { trusted: true },
)

withRunningMcp.instance(
  "a session that sent under zero data retention gets no web tool back once it is turned off",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(zdrConfig)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      // Work, not a greeting, so an ordinary request is offered the full set of tools.
      const parts = [{ type: "text" as const, text: "Update the release notes from our changelog page." }]
      const child = yield* zdrOn.pipe(
        Effect.andThen(
          Effect.gen(function* () {
            const chat = yield* sessions.create({ title: "Held" })
            yield* prompt.prompt({ sessionID: chat.id, model: ref, noReply: true, parts })
            // Never run, so only the mark it inherits holds it, as after a restart.
            return yield* sessions.create({ parentID: chat.id, title: "Child" })
          }),
        ),
      )
      setZdr({ enabled: false })
      const other = yield* sessions.create({ title: "Mine" })
      expect(ZdrState.started.has(child.id)).toBe(false)
      const offered = Effect.fnUntraced(function* (sessionID: SessionID) {
        yield* llm.text("ok")
        yield* prompt.prompt({ sessionID, model: ref, agent: "build", parts })
        return JSON.stringify((yield* llm.inputs).at(-1)?.tools)
      })

      const held = yield* offered(child.id)
      expect(held).toContain('"read"')
      expect(held).not.toContain('"webfetch"')
      expect(held).toContain(`"runs_${child.id}"`)
      expect(yield* offered(other.id)).toContain('"webfetch"')
    }),
  { trusted: true },
)

it.instance(
  "a child made before its parent sent under zero data retention is held when it runs again",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(zdrConfig)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const parts = [{ type: "text" as const, text: "hello" }]
      const parent = yield* sessions.create({ title: "Parent" })
      const child = yield* sessions.create({ parentID: parent.id, title: "Child" })
      yield* prompt.prompt({ sessionID: child.id, model: ref, noReply: true, parts })
      yield* zdrOn
      yield* prompt.prompt({ sessionID: parent.id, model: ref, noReply: true, parts })
      setZdr({ enabled: false })
      expect(ReviewRoutes.held(parent.id)).toBe(true)
      expect(ZdrState.sticky((yield* sessions.get(child.id)).metadata)).toBe(false)

      // The parent's task tool resumes the child with what the parent holds: a model zero data retention refuses is
      // refused before anything is saved.
      expect(
        zdrRefusal(yield* prompt.prompt({ sessionID: child.id, model: acme, noReply: true, parts }).pipe(Effect.exit)),
      ).toBeDefined()
      expect(yield* sessions.messages({ sessionID: child.id })).toHaveLength(1)

      // Its run is held and marks it, so the transport decides each of its calls.
      yield* llm.text("ok")
      const answer = yield* prompt.loop({ sessionID: child.id })
      expect(answer.info.role === "assistant" && answer.info.error).toBeFalsy()
      expect(ReviewRoutes.held(child.id)).toBe(true)
      expect(ZdrState.sticky((yield* sessions.get(child.id)).metadata)).toBe(true)
    }),
  { trusted: true },
)
