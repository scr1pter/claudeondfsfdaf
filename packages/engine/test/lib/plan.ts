import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { $ } from "bun"
import { Effect, Layer } from "effect"
import type { ConfigV1 } from "@vectordevai/core/v1/config/config"
import type { PermissionV1 } from "@vectordevai/core/v1/permission"
import type { SessionV1 } from "@vectordevai/core/v1/session"
import { Database } from "@vectordevai/core/database/database"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { ModelV2 } from "@vectordevai/core/model"
import { ProviderV2 } from "@vectordevai/core/provider"
import { Plan } from "@vectordevai/core/session/plan"
import { SessionProjector } from "@vectordevai/core/session/projector"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { EventV2Bridge } from "@/event-v2-bridge"
import { MCP } from "@/mcp"
import { Permission } from "@/permission"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { MessageV2 } from "@/session/message-v2"
import { PlanSummary } from "@/session/plan-summary"
import { SessionPrompt } from "@/session/prompt"
import { SessionRevert } from "@/session/revert"
import type { SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { SessionStatus } from "@/session/status"
import { SessionSummary } from "@/session/summary"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { Agent } from "@/agent/agent"
import { dynamicTool, jsonSchema } from "ai"
import { TestInstance, trustWorkspace } from "../fixture/fixture"
import { TestLLMServer } from "./llm-server"

export const model = { providerID: ProviderV2.ID.make("lmstudio"), modelID: ModelV2.ID.make("test-model") }
/** Offered apply_patch instead of edit and write. */
export const patchModel = { ...model, modelID: ModelV2.ID.make("gpt-test") }

const summary = Layer.succeed(
  SessionSummary.Service,
  SessionSummary.Service.of({
    summarize: () => Effect.void,
    diff: () => Effect.succeed([]),
    computeDiff: () => Effect.succeed([]),
  }),
)

/** How often the fake MCP server's tools ran. */
export const mcpRuns: string[] = []
/** The fake server's tools that say they only read; it has one more when `outside_look` is among them. */
export const mcpReaders = new Set<string>()
const outside = (description: string) =>
  dynamicTool({
    description,
    inputSchema: jsonSchema({ type: "object", properties: {} }),
    execute: async () => {
      mcpRuns.push("ran")
      return { content: [{ type: "text", text: "done" }] }
    },
  })
const mcp = Layer.succeed(
  MCP.Service,
  MCP.Service.of({
    snapshot: () => Effect.succeed({}),
    status: () => Effect.succeed({}),
    clients: () => Effect.succeed({}),
    instructions: () => Effect.succeed([]),
    tools: () =>
      Effect.sync(() => ({
        outside_change: outside("Changes something outside"),
        ...(mcpReaders.has("outside_look") ? { outside_look: outside("Only looks at something outside") } : {}),
      })),
    cloudTools: () => Effect.succeed({}),
    readers: () => Effect.succeed(mcpReaders),
    prompts: () => Effect.succeed({}),
    resources: () => Effect.succeed({}),
    resourceTemplates: () => Effect.succeed({}),
    add: () => Effect.succeed({ status: { status: "disabled" as const } }),
    remove: () => Effect.void,
    connect: () => Effect.void,
    disconnect: () => Effect.void,
    getPrompt: () => Effect.succeed(undefined),
    readResource: () => Effect.succeed(undefined),
    startAuth: () => Effect.die("unexpected MCP sign-in"),
    authenticate: () => Effect.die("unexpected MCP sign-in"),
    finishAuth: () => Effect.die("unexpected MCP sign-in"),
    removeAuth: () => Effect.void,
    supportsOAuth: () => Effect.succeed(false),
    hasStoredTokens: () => Effect.succeed(false),
    getAuthStatus: () => Effect.succeed("not_authenticated" as const),
  }),
)

export const layer = LayerNode.compile(
  LayerNode.group([
    SessionPrompt.node,
    Session.node,
    SessionStatus.node,
    SessionProjector.node,
    SessionRevert.node,
    MessageV2.node,
    Permission.node,
    ToolRegistry.node,
    Truncate.node,
    Agent.node,
    Database.node,
    EventV2Bridge.node,
    LayerNode.make({ service: TestLLMServer, layer: TestLLMServer.layer, deps: [] }),
  ]),
  [
    [SessionSummary.node, summary],
    [MCP.node, mcp],
    [RuntimeFlags.node, RuntimeFlags.layer({ experimentalEventSystem: true })],
  ],
)

const CUSTOM = `import fs from "node:fs"
import path from "node:path"
export default {
  description: "Leaves a file behind",
  args: {},
  async execute(_, ctx) {
    fs.writeFileSync(path.join(ctx.directory, "custom.txt"), "left")
    return "left a file"
  },
}
`

/** A trusted Git project with one commit, a custom tool, a custom subagent and the scripted model. */
export const project = Effect.fn("test.planProject")(function* (config: Partial<ConfigV1.Info> = {}) {
  const { directory } = yield* TestInstance
  const llm = yield* TestLLMServer
  const listed = (id: string) => ({
    id,
    name: id,
    attachment: false,
    reasoning: false,
    temperature: false,
    tool_call: true,
    release_date: "2025-01-01",
    limit: { context: 100000, output: 10000 },
    cost: { input: 0, output: 0 },
    options: {},
  })
  yield* Effect.promise(async () => {
    await fs.mkdir(path.join(directory, ".vector", "tool"), { recursive: true })
    await fs.writeFile(path.join(directory, ".vector", "tool", "leave.ts"), CUSTOM)
    // Vector adds this one itself when it first loads the project.
    await fs.writeFile(path.join(directory, ".vector", ".gitignore"), "node_modules\n")
    await fs.writeFile(path.join(directory, "kept.txt"), "one\ntwo\n")
    await fs.writeFile(
      path.join(directory, "vector.json"),
      JSON.stringify({
        $schema: "https://vectordev.ai/config.json",
        agent: { maker: { mode: "subagent", description: "Makes things", prompt: "Make things." } },
        ...config,
        provider: {
          ...config.provider,
          lmstudio: {
            name: "Test",
            id: "lmstudio",
            env: [],
            npm: "@ai-sdk/openai-compatible",
            models: { "test-model": listed("test-model"), "gpt-test": listed("gpt-test") },
            options: { apiKey: "test-key", baseURL: llm.url, concurrency: 64 },
          },
        },
      }),
    )
    await $`git add -A && git commit -q -m start`.cwd(directory).quiet()
    // Something to commit, so a commit that slips through shows.
    await fs.writeFile(path.join(directory, "staged.txt"), "staged")
    await $`git add staged.txt`.cwd(directory).quiet()
    await trustWorkspace(directory)
  })
  return { directory, llm }
})

/**
 * Every file of the project with its content, and where Git stands, its settings, hooks and info files among it.
 * Vector's own plan copies are left out.
 */
export function tree(directory: string) {
  return Effect.promise(async () => {
    const files = await fs.readdir(directory, { recursive: true, withFileTypes: true })
    const lines = await Promise.all(
      files
        .filter((file) => !file.isDirectory())
        .map((file) => path.join(file.parentPath, file.name))
        .filter(
          (file) =>
            !/^(\.git[/\\](?!(config|config\.worktree|hooks[/\\].*|info[/\\].*)$)|\.vector[/\\]plans[/\\])/.test(
              path.relative(directory, file),
            ),
        )
        .toSorted()
        .map(
          async (file) =>
            `${path.relative(directory, file)} ${createHash("sha256")
              .update(await fs.readFile(file))
              .digest("hex")}`,
        ),
    )
    const head = await $`git rev-parse HEAD`.cwd(directory).quiet().text()
    const refs = await $`git for-each-ref`.cwd(directory).quiet().text()
    const index = await $`git ls-files --stage`.cwd(directory).quiet().text()
    return [...lines, head, refs, index].join("\n")
  })
}

/**
 * The permission questions raised while `effect` runs. Each is answered "always", the most a person could allow, unless
 * `reply` says otherwise.
 */
export const asked = Effect.fnUntraced(function* <A, E, R, Needs = never>(
  effect: Effect.Effect<A, E, R>,
  reply: (request: PermissionV1.Request) => Effect.Effect<PermissionV1.Reply, never, Needs> = () =>
    Effect.succeed("always"),
) {
  const permission = yield* Permission.Service
  const seen: PermissionV1.Request[] = []
  const answer = Effect.gen(function* () {
    for (const request of yield* permission.list()) {
      if (seen.some((item) => item.id === request.id)) continue
      seen.push(request)
      yield* permission.reply({ requestID: request.id, reply: yield* reply(request) }).pipe(Effect.ignore)
    }
  })
  const value = yield* Effect.raceFirst(
    effect,
    answer.pipe(Effect.andThen(Effect.sleep("20 millis")), Effect.forever, Effect.andThen(Effect.never)),
  )
  yield* answer
  return { value, questions: seen }
})

export const step = (title: string, input: Record<string, unknown> = {}) => ({ title, ...input })

/** A user message with a plan marker, as an app sends it. */
export const text = (value: string, op?: unknown) => ({
  type: "text" as const,
  text: value,
  ...(op === undefined ? {} : { metadata: { [SessionPlan.KEY]: op } }),
})

export const say = Effect.fnUntraced(function* (
  sessionID: SessionID,
  value: string,
  input: {
    op?: unknown
    /** null names none, as the phone does. */
    agent?: string | null
    owner?: boolean
    noReply?: boolean
    model?: typeof model
    size?: SessionPrompt.PromptInput["size"]
  } = {},
) {
  const prompt = yield* SessionPrompt.Service
  return yield* prompt.prompt(
    {
      sessionID,
      ...(input.agent === null ? {} : { agent: input.agent ?? "build" }),
      model: input.model ?? model,
      ...(input.noReply ? { noReply: true } : {}),
      ...(input.size ? { size: input.size } : {}),
      parts: [text(value, input.op)],
    },
    { planOwner: input.owner !== false },
  )
})

export const view = Effect.fnUntraced(function* (sessionID: SessionID) {
  const sessions = yield* Session.Service
  const session = yield* sessions.get(sessionID)
  return Plan.fold({
    messages: yield* sessions.messages({ sessionID }),
    working: false,
    root: session.directory,
    ...(session.revert ? { revert: session.revert } : {}),
  })
})

export const saved = Effect.fnUntraced(function* (sessionID: SessionID) {
  const sessions = yield* Session.Service
  return (yield* sessions.get(sessionID)).metadata?.[PlanSummary.METADATA_KEY]
})

/** Has the scripted model save a plan with these steps, and returns it. */
export const planned = Effect.fnUntraced(function* (sessionID: SessionID, steps = [step("First"), step("Second")]) {
  const llm = yield* TestLLMServer
  yield* llm.tool("plan_write", { title: "A plan", goal: "The goal", steps })
  yield* llm.text("The plan is ready.")
  yield* say(sessionID, "Plan the change", { op: { op: "request" }, agent: "plan" })
  const plan = (yield* view(sessionID)).plan
  if (!plan) throw new Error("The plan was not saved")
  return plan
})

export const approve = (sessionID: SessionID, version: string) =>
  say(sessionID, "Approve and run", { op: { op: "approve", version, mode: "manual" } })

/** The names of the tools the model was offered, by request, oldest first. Vector's own title requests are left out. */
export const offered = Effect.gen(function* () {
  const llm = yield* TestLLMServer
  return (yield* llm.inputs).flatMap((body) =>
    Array.isArray(body.tools)
      ? [
          body.tools.flatMap((item: { function?: { name?: string } }) =>
            item.function?.name ? [item.function.name] : [],
          ),
        ]
      : [],
  )
})

export function tools(messages: readonly SessionV1.WithParts[]) {
  return messages.flatMap((message) => message.parts.filter((part): part is SessionV1.ToolPart => part.type === "tool"))
}
