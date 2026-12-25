import { describe, expect } from "bun:test"
import {
  FreeModelsLimitReason,
  LLMClient,
  LLMError,
  LLMEvent,
  Model,
  TransportReason,
  InvalidRequestReason,
  LLMRequest,
  type LLMClientShape,
} from "@vectordevai/llm"
import * as AnthropicMessages from "@vectordevai/llm/protocols/anthropic-messages"
import * as BedrockConverse from "@vectordevai/llm/protocols/bedrock-converse"
import * as OpenAIChat from "@vectordevai/llm/protocols/openai-chat"
import * as OpenAIResponses from "@vectordevai/llm/protocols/openai-responses"
import { Auth } from "@vectordevai/llm/route"
import { Database } from "@vectordevai/core/database/database"
import { makeLocationNode } from "@vectordevai/core/effect/app-node"
import { AppNodeBuilder } from "@vectordevai/core/effect/app-node-builder"
import { LayerNodePlatform } from "@vectordevai/core/effect/app-node-platform"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { EventV2 } from "@vectordevai/core/event"
import { PermissionV2 } from "@vectordevai/core/permission"
import { EventTable } from "@vectordevai/core/event/sql"
import { Integration } from "@vectordevai/core/integration"
import { Project } from "@vectordevai/core/project"
import { ProjectTable } from "@vectordevai/core/project/sql"
import { QuestionV2 } from "@vectordevai/core/question"
import { AbsolutePath, RelativePath } from "@vectordevai/core/schema"
import { SessionV2 } from "@vectordevai/core/session"
import { SessionAudience } from "@vectordevai/core/session/audience"
import { Snapshot } from "@vectordevai/core/snapshot"
import { ContextSnapshotDecodeError } from "@vectordevai/core/session/error"
import { SessionEvent } from "@vectordevai/core/session/event"
import { SessionInput } from "@vectordevai/core/session/input"
import { PlanHold } from "@vectordevai/core/session/plan-hold"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { SessionV1 } from "@vectordevai/core/v1/session"
import { SessionMessage } from "@vectordevai/core/session/message"
import { Prompt } from "@vectordevai/core/session/prompt"
import { SessionProjector } from "@vectordevai/core/session/projector"
import { SessionExecution } from "@vectordevai/core/session/execution"
import { SessionRunCoordinator } from "@vectordevai/core/session/run-coordinator"
import { SessionRunner } from "@vectordevai/core/session/runner"
import * as SessionRunnerLLM from "@vectordevai/core/session/runner/llm"
import { SessionRunnerModel } from "@vectordevai/core/session/runner/model"
import { SpendGuard } from "@vectordevai/core/spend-guard"
import type { RunBudget } from "@vectordevai/schema/run-budget"
import { SessionStatusEvent } from "@vectordevai/schema/session-status-event"
import { ToolRegistry } from "@vectordevai/core/tool/registry"
import { ApplicationTools } from "@vectordevai/core/tool/application-tools"
import { AgentV2 } from "@vectordevai/core/agent"
import { Config } from "@vectordevai/core/config"
import { ConfigCompaction } from "@vectordevai/core/config/compaction"
import { Tool } from "@vectordevai/core/tool/tool"
import {
  SessionContextEpochTable,
  SessionInputTable,
  MessageTable,
  PartTable,
  SessionMessageTable,
  SessionTable,
} from "@vectordevai/core/session/sql"
import { SessionStore } from "@vectordevai/core/session/store"
import { SystemContext } from "@vectordevai/core/system-context"
import { SystemContextRegistry } from "@vectordevai/core/system-context/registry"
import { SkillGuidance } from "@vectordevai/core/skill/guidance"
import { ReferenceGuidance } from "@vectordevai/core/reference/guidance"
import { ModelV2 } from "@vectordevai/core/model"
import { Location } from "@vectordevai/core/location"
import { ProviderV2 } from "@vectordevai/core/provider"
import { Cause, DateTime, Deferred, Effect, Exit, Fiber, Layer, Schema, Stream, Tracer } from "effect"
import { asc, eq } from "drizzle-orm"
import { testEffect } from "./lib/effect"

const requests: LLMRequest[] = []
let response: LLMEvent[] = []
let responses: LLMEvent[][] | undefined
let responseStream: Stream.Stream<LLMEvent, LLMError> | undefined
let refusals: Stream.Stream<LLMEvent, LLMError>[] = []
let streamGate: Deferred.Deferred<void> | undefined
let streamStarted: Deferred.Deferred<void> | undefined
let streamFailure: LLMError | undefined
let toolExecutionGate: Deferred.Deferred<void> | undefined
let toolExecutionsStarted: Deferred.Deferred<void> | undefined
let toolExecutionsReady = 5
let activeToolExecutions = 0
let maxActiveToolExecutions = 0
const client = Layer.succeed(
  LLMClient.Service,
  LLMClient.Service.of({
    prepare: () => Effect.die("unused"),
    stream: ((request: LLMRequest) => {
      requests.push(request)
      const refusal = refusals.shift()
      if (refusal) return refusal
      if (responseStream) {
        const stream = responseStream
        responseStream = undefined
        return stream
      }
      const events = streamFailure
        ? Stream.fail(streamFailure)
        : Stream.fromIterable(responses === undefined ? response : (responses.shift() ?? []))
      if (!streamGate) return events
      return Stream.unwrap(
        (streamStarted ? Deferred.succeed(streamStarted, undefined) : Effect.void).pipe(
          Effect.andThen(Deferred.await(streamGate)),
          Effect.as(events),
        ),
      )
    }) as unknown as LLMClientShape["stream"],
    generate: () => Effect.die("unused"),
  }),
)
const model = Model.make({ id: "fake-model", provider: "fake", route: OpenAIChat.route })
const replacementModel = Model.make({ id: "replacement", provider: "fake", route: OpenAIChat.route })
const compactModel = Model.make({
  id: "compact",
  provider: "fake",
  route: OpenAIChat.route.with({ limits: { context: 4_000, output: 50 } }),
})
const recoveryModel = Model.make({
  id: "recovery",
  provider: "fake",
  route: OpenAIChat.route.with({ limits: { context: 20_000, output: 1_000 } }),
})
const authorizations: Tool.Context[] = []
const executions: string[] = []
const permission = Layer.succeed(
  PermissionV2.Service,
  PermissionV2.Service.of({
    deniedResources: () => Effect.succeed([]),
    assert: () => Effect.die("unused"),
    ask: () => Effect.die("unused"),
    reply: () => Effect.die("unused"),
    get: () => Effect.die("unused"),
    forSession: () => Effect.die("unused"),
    list: () => Effect.die("unused"),
  }),
)
const echo = Layer.effectDiscard(
  ToolRegistry.Service.use((registry) =>
    registry.register({
      echo: Tool.make({
        description: "Echo text",
        input: Schema.Struct({ text: Schema.String }),
        output: Schema.Struct({ text: Schema.String }),
        toModelOutput: ({ output }) => [{ type: "text", text: output.text }],
        execute: ({ text }, context) =>
          Effect.gen(function* () {
            authorizations.push(context)
            executions.push(text)
            activeToolExecutions++
            maxActiveToolExecutions = Math.max(maxActiveToolExecutions, activeToolExecutions)
            if (activeToolExecutions === toolExecutionsReady && toolExecutionsStarted) {
              yield* Deferred.succeed(toolExecutionsStarted, undefined)
            }
            if (toolExecutionGate) yield* Deferred.await(toolExecutionGate)
            return { text }
          }).pipe(Effect.ensuring(Effect.sync(() => activeToolExecutions--))),
      }),
      defect: Tool.make({
        description: "Fail unexpectedly",
        input: Schema.Struct({}),
        output: Schema.Struct({}),
        execute: () => Effect.die("unexpected tool defect"),
      }),
    }),
  ),
)
const echoNode = makeLocationNode({ name: "test/session-runner-tools", layer: echo, deps: [ToolRegistry.node] })
let modelResolveHook: Effect.Effect<void, SessionRunnerModel.Error> = Effect.void
let currentModel = model
const models = SessionRunnerModel.layerWith((session) =>
  modelResolveHook.pipe(Effect.as(session.model?.id === "replacement" ? replacementModel : currentModel)),
)
const systemContextKey = SystemContext.Key.make("test/context")
let systemBaseline = "Initial context"
let systemRemoved = false
let systemUnavailable = false
let systemLoadHook = Effect.void
const skillBaselines = new Map<AgentV2.ID, string>()
const systemContext = Layer.effectDiscard(
  SystemContextRegistry.Service.pipe(
    Effect.flatMap((registry) =>
      registry.register({
        key: systemContextKey,
        load: Effect.sync(() =>
          SystemContext.combine(
            systemRemoved
              ? []
              : [
                  SystemContext.make({
                    key: systemContextKey,
                    codec: Schema.toCodecJson(Schema.String),
                    load: systemLoadHook.pipe(
                      Effect.andThen(
                        Effect.sync(() => (systemUnavailable ? SystemContext.unavailable : systemBaseline)),
                      ),
                    ),
                    baseline: String,
                    update: (_previous, current) => current,
                    removed: () => "System context source removed: test/context",
                  }),
                ],
          ),
        ),
      }),
    ),
  ),
).pipe(Layer.provideMerge(AppNodeBuilder.build(SystemContextRegistry.node)))
const skillGuidance = Layer.mock(SkillGuidance.Service, {
  load: (agent) =>
    Effect.succeed(
      skillBaselines.has(agent.id)
        ? SystemContext.make({
            key: SystemContext.Key.make("test/skill-guidance"),
            codec: Schema.toCodecJson(Schema.String),
            load: Effect.succeed(skillBaselines.get(agent.id)!),
            baseline: String,
            update: (_previous, current) => current,
            removed: () => "Skill guidance removed",
          })
        : SystemContext.empty,
    ),
})
const referenceGuidance = Layer.mock(ReferenceGuidance.Service, { load: () => Effect.succeed(SystemContext.empty) })
/** The user's budget.run, as Settings has it now. */
let budgetRun: RunBudget.Info | undefined
/** Whether the settings the folder read hold no longer (Config.Interface.outdated). */
let settingsOutdated: Effect.Effect<boolean> = Effect.succeed(false)
const config = Layer.succeed(
  Config.Service,
  Config.Service.of({
    outdated: () => Effect.suspend(() => settingsOutdated),
    entries: () =>
      Effect.sync(() => [
        new Config.Document({
          type: "document",
          info: new Config.Info({
            ...(budgetRun ? { budget: { run: budgetRun } } : {}),
            compaction: new ConfigCompaction.Info({
              buffer: 3_000,
              keep: new ConfigCompaction.Keep({ tokens: 1_000 }),
            }),
          }),
        }),
      ]),
  }),
)
let snapshotVersion: number | undefined
const snapshots = Layer.succeed(
  Snapshot.Service,
  Snapshot.Service.of({
    capture: () =>
      Effect.sync(() => (snapshotVersion === undefined ? undefined : Snapshot.ID.make(String(snapshotVersion)))),
    files: ({ from, to }) => Effect.succeed(from === to ? [] : [RelativePath.make("progress.txt")]),
    diff: () => Effect.succeed([]),
    preview: () => Effect.succeed([]),
    changed: () => Effect.succeed([]),
    restore: () => Effect.void,
    checkout: () => Effect.void,
  }),
)
const runnerLayer = AppNodeBuilder.build(SessionRunnerLLM.node, [
  [Snapshot.node, snapshots],
  [LayerNodePlatform.llmClient, client],
  [SessionRunnerModel.node, models],
  [SystemContextRegistry.node, systemContext],
  [Location.node, Location.boundNode({ directory: AbsolutePath.make("/project") })],
  [SkillGuidance.node, skillGuidance],
  [ReferenceGuidance.node, referenceGuidance],
  [PermissionV2.node, permission],
  [Config.node, config],
])
const execution = Layer.effect(
  SessionExecution.Service,
  Effect.gen(function* () {
    const sessionRunner = yield* SessionRunner.Service
    const coordinator = yield* SessionRunCoordinator.make<SessionV2.ID, SessionRunner.RunError>({
      drain: (sessionID, force) =>
        sessionRunner.run({ sessionID, force }).pipe(Effect.catchTag("SessionRunner.OutdatedError", Effect.die)),
    })
    return SessionExecution.Service.of({
      resumeFreeModels: () => Effect.die("Free-model retry is outside this fixture"),
      active: coordinator.active,
      resume: coordinator.run,
      wake: coordinator.wake,
      interrupt: coordinator.interrupt,
      idle: coordinator.idle,
    })
  }),
).pipe(Layer.provide(runnerLayer))
const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      EventV2.node,
      QuestionV2.node,
      SessionProjector.node,
      SessionStore.node,
      ApplicationTools.node,
      AgentV2.node,
      ToolRegistry.node,
      ToolRegistry.toolsNode,
      echoNode,
      SessionRunnerModel.node,
      SystemContextRegistry.node,
      SkillGuidance.node,
      ReferenceGuidance.node,
      Config.node,
      Snapshot.node,
      SessionRunnerLLM.node,
      SessionExecution.node,
      SessionV2.node,
      SpendGuard.node,
    ]),
    [
      [LayerNodePlatform.llmClient, client],
      [PermissionV2.node, permission],
      [SessionRunnerModel.node, models],
      [SystemContextRegistry.node, systemContext],
      [Location.node, Location.boundNode({ directory: AbsolutePath.make("/project") })],
      [SkillGuidance.node, skillGuidance],
      [ReferenceGuidance.node, referenceGuidance],
      [Snapshot.node, snapshots],
      [SessionExecution.node, execution],
      [Config.node, config],
    ],
  ),
)
const sessionID = SessionV2.ID.make("ses_runner_test")
const otherSessionID = SessionV2.ID.make("ses_runner_other")

const insertSession = (id: SessionV2.ID) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    yield* db
      .insert(SessionTable)
      .values({
        id,
        project_id: Project.ID.global,
        slug: id,
        directory: "/project",
        title: "test",
        version: "test",
      })
      .onConflictDoNothing()
      .run()
      .pipe(Effect.orDie)
    const stored = yield* db
      .select({ parentID: SessionTable.parent_id })
      .from(SessionTable)
      .where(eq(SessionTable.id, id))
      .get()
      .pipe(Effect.orDie)
    if (!stored) return yield* Effect.die("Fixture Session was not inserted")
    const audience = SessionAudience.make({ db })
    if (stored.parentID && !(yield* audience.knows(stored.parentID)))
      return yield* Effect.die("Fixture Session parent was not registered")
    yield* audience
      .register({ sessionID: id, parentID: stored.parentID ?? undefined, actor: "owner" })
      .pipe(Effect.orDie)
  })

const setup = Effect.gen(function* () {
  const { db } = yield* Database.Service
  requests.length = 0
  response = []
  systemBaseline = "Initial context"
  systemRemoved = false
  systemUnavailable = false
  systemLoadHook = Effect.void
  modelResolveHook = Effect.void
  settingsOutdated = Effect.succeed(false)
  currentModel = model
  snapshotVersion = undefined
  skillBaselines.clear()
  responses = undefined
  streamFailure = undefined
  responseStream = undefined
  refusals = []
  streamGate = undefined
  streamStarted = undefined
  toolExecutionGate = undefined
  toolExecutionsStarted = undefined
  toolExecutionsReady = 5
  activeToolExecutions = 0
  maxActiveToolExecutions = 0
  yield* db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  yield* insertSession(sessionID)
})

const providerUnavailable = () =>
  new LLMError({
    module: "test",
    method: "stream",
    reason: new TransportReason({ message: "Provider unavailable" }),
  })

const setupOverflowRecovery = Effect.gen(function* () {
  yield* setup
  const session = yield* SessionV2.Service
  response = fragmentFixture("text", "text-earlier", ["Earlier answer"]).completeEvents
  yield* session.prompt({
    sessionID,
    prompt: Prompt.make({ text: "Earlier question ".repeat(700) }),
    resume: false,
  })
  yield* session.resume(sessionID)
  currentModel = recoveryModel
  requests.length = 0
  return session
})

const messageTexts = (request: LLMRequest, role: "user" | "system") =>
  request.messages.flatMap((message) =>
    message.role === role ? message.content.flatMap((content) => (content.type === "text" ? [content.text] : [])) : [],
  )
const userTexts = (request: LLMRequest) => messageTexts(request, "user")
const systemTexts = (request: LLMRequest) => messageTexts(request, "system")

const replaySessionProjection = (id: SessionV2.ID) =>
  Effect.gen(function* () {
    const { db } = yield* Database.Service
    const events = yield* EventV2.Service
    const recorded = yield* db
      .select()
      .from(EventTable)
      .where(eq(EventTable.aggregate_id, id))
      .orderBy(asc(EventTable.seq))
      .all()
      .pipe(Effect.orDie)

    yield* events.remove(id)
    yield* db.delete(SessionInputTable).where(eq(SessionInputTable.session_id, id)).run().pipe(Effect.orDie)
    yield* db.delete(SessionMessageTable).where(eq(SessionMessageTable.session_id, id)).run().pipe(Effect.orDie)
    yield* db
      .update(SessionTable)
      .set({
        cost: 0,
        unpriced_steps: 0,
        codium_steps: 0,
        tokens_input: 0,
        tokens_output: 0,
        tokens_reasoning: 0,
        tokens_cache_read: 0,
        tokens_cache_write: 0,
      })
      .where(eq(SessionTable.id, id))
      .run()
      .pipe(Effect.orDie)
    yield* events.replayAll(
      recorded.map((event) => ({
        id: event.id,
        aggregateID: event.aggregate_id,
        seq: event.seq,
        type: event.type,
        data: event.data,
      })),
    )
  })

type FragmentKind = "text" | "reasoning" | "tool input"

type FragmentFixture = {
  readonly delta: EventV2.Definition
  readonly completeEvents: LLMEvent[]
  readonly partialEvents: LLMEvent[]
  readonly expectedAssistant: unknown
  readonly expectedContent: unknown
}

const fragmentKinds: readonly FragmentKind[] = ["text", "reasoning", "tool input"]

const fragmentID = (kind: FragmentKind, suffix: string) => `${kind === "tool input" ? "call" : kind}-${suffix}`

// A turn of the shared sizing conversation where the agent asks through the question tool and the user dismisses it.
const DISMISSED = "(dismissed question)"

const fragmentFixture = (kind: FragmentKind, id: string, chunks: readonly string[]): FragmentFixture => {
  const text = chunks.join("")
  switch (kind) {
    case "text": {
      const partialEvents = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id }),
        ...chunks.map((text) => LLMEvent.textDelta({ id, text })),
      ]
      const expectedContent = { type: "text", id, text }
      return {
        delta: SessionEvent.Text.Delta,
        partialEvents,
        completeEvents: [
          ...partialEvents,
          LLMEvent.textEnd({ id }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        expectedAssistant: { type: "assistant", finish: "stop", content: [expectedContent] },
        expectedContent,
      }
    }
    case "reasoning": {
      const partialEvents = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.reasoningStart({ id }),
        ...chunks.map((text) => LLMEvent.reasoningDelta({ id, text })),
      ]
      const expectedContent = { type: "reasoning", id, text }
      return {
        delta: SessionEvent.Reasoning.Delta,
        partialEvents,
        completeEvents: [
          ...partialEvents,
          LLMEvent.reasoningEnd({ id }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        expectedAssistant: { type: "assistant", finish: "stop", content: [expectedContent] },
        expectedContent,
      }
    }
    case "tool input": {
      const partialEvents = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolInputStart({ id, name: "echo" }),
        ...chunks.map((text) => LLMEvent.toolInputDelta({ id, name: "echo", text })),
      ]
      const expectedContent = { type: "tool", id, state: { status: "pending", input: text } }
      return {
        delta: SessionEvent.Tool.Input.Delta,
        partialEvents,
        completeEvents: [...partialEvents, LLMEvent.toolInputEnd({ id, name: "echo" })],
        expectedAssistant: { type: "assistant", content: [expectedContent] },
        expectedContent,
      }
    }
  }
}

const verifyEphemeralDeltas = (kind: FragmentKind) =>
  Effect.gen(function* () {
    yield* setup
    const session = yield* SessionV2.Service
    const prompt = `Stream ${kind}`
    const chunks = Array.from({ length: 32 }, (_, index) => `${index},`)
    const fixture = fragmentFixture(kind, fragmentID(kind, "many"), chunks)
    const expectedContext = [{ type: "user", text: prompt }, fixture.expectedAssistant]
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: prompt }), resume: false })
    const events = yield* EventV2.Service
    const live = yield* events.subscribe(fixture.delta).pipe(Stream.take(32), Stream.runCollect, Effect.forkScoped)
    yield* Effect.yieldNow
    response = fixture.completeEvents

    yield* session.resume(sessionID)

    const { db } = yield* Database.Service
    const deltas = yield* db
      .select({ type: EventTable.type })
      .from(EventTable)
      .where(eq(EventTable.type, EventV2.versionedType(fixture.delta.type, 1)))
      .all()
      .pipe(Effect.orDie)
    expect(Array.from(yield* Fiber.join(live))).toHaveLength(32)
    expect(deltas).toHaveLength(0)
    expect(yield* session.context(sessionID)).toMatchObject(expectedContext)

    yield* replaySessionProjection(sessionID)

    expect(yield* session.context(sessionID)).toMatchObject(expectedContext)
  })

const verifyPartialFlushOnFailure = (kind: FragmentKind) =>
  Effect.gen(function* () {
    yield* setup
    const session = yield* SessionV2.Service
    const prompt = `Fail after ${kind}`
    const fixture = fragmentFixture(kind, fragmentID(kind, "partial"), ["Partial"])
    const failure = providerUnavailable()
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: prompt }), resume: false })
    responseStream = Stream.concat(Stream.fromIterable(fixture.partialEvents), Stream.fail(failure))

    expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBe(failure)
    expect(yield* session.context(sessionID)).toMatchObject([
      { type: "user", text: prompt },
      {
        type: "assistant",
        finish: "error",
        error: { type: "unknown", message: "Provider unavailable" },
        content: [fixture.expectedContent],
      },
    ])
  })

const verifyPartialFlushOnInterruption = (kind: FragmentKind) =>
  Effect.gen(function* () {
    yield* setup
    const session = yield* SessionV2.Service
    const prompt = `Interrupt after ${kind}`
    const fixture = fragmentFixture(kind, fragmentID(kind, "interrupted"), ["Partial"])
    const streamed = yield* Deferred.make<void>()
    yield* session.prompt({ sessionID, prompt: Prompt.make({ text: prompt }), resume: false })
    responseStream = Stream.concat(
      Stream.fromIterable(fixture.partialEvents),
      Stream.fromEffect(Deferred.succeed(streamed, undefined)).pipe(Stream.flatMap(() => Stream.never)),
    )

    const runner = yield* SessionRunner.Service
    const fiber = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
    yield* Deferred.await(streamed)
    yield* Fiber.interrupt(fiber)
    expect(yield* session.context(sessionID)).toMatchObject([
      { type: "user", text: prompt },
      {
        type: "assistant",
        finish: "error",
        error: { type: "unknown", message: "Provider turn interrupted" },
        content: [
          kind === "tool input"
            ? { type: "tool", id: fragmentID(kind, "interrupted"), state: { status: "error" } }
            : fixture.expectedContent,
        ],
      },
    ])
  })

describe("SessionRunnerLLM", () => {
  it.effect("unsettled accounting: V2 partial response without terminal usage remains unknown through replay", () =>
    Effect.gen(function* () {
      yield* setup
      requests.length = 0
      currentModel = SessionRunnerModel.withPricing(
        Model.make({ id: "unsettled-priced", provider: "fake", route: OpenAIChat.route }),
        [{ input: 2, output: 10, cache: { read: 0.1, write: 2.5 } }],
      )
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* guard.arm(sessionID, { usd: 1, unpricedSteps: 1 })
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Interrupt a received partial response" }),
        resume: false,
      })
      const ready = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.make(
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "unsettled-partial" }),
          LLMEvent.textDelta({ id: "unsettled-partial", text: "Partial response" }),
        ),
        Stream.fromEffect(Deferred.succeed(ready, undefined)).pipe(Stream.flatMap(() => Stream.never)),
      )
      const runner = yield* SessionRunner.Service
      const fiber = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
      yield* Deferred.await(ready)
      yield* Fiber.interrupt(fiber)
      yield* Fiber.await(fiber)
      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user" },
        { type: "assistant", cost: 0, unpriced: true },
      ])
      expect(yield* session.get(sessionID)).toMatchObject({ cost: 0, unpricedSteps: 1 })
      expect(yield* guard.snapshot(sessionID)).toMatchObject({ spentUsd: 0, steps: 1, unpricedSteps: 1 })
      expect((yield* guard.snapshot(sessionID))?.stopped?.reason).toBe("unpriced")
      yield* replaySessionProjection(sessionID)
      yield* replaySessionProjection(sessionID)
      expect(yield* session.get(sessionID)).toMatchObject({ cost: 0, unpricedSteps: 1 })
      expect(requests).toHaveLength(1)
    }),
  )

  it.effect("unsettled accounting: V2 cancellation before transport creates no billed or unknown attempt", () =>
    Effect.gen(function* () {
      yield* setup
      requests.length = 0
      currentModel = SessionRunnerModel.withPricing(
        Model.make({ id: "unsettled-priced", provider: "fake", route: OpenAIChat.route }),
        [{ input: 2, output: 10, cache: { read: 0.1, write: 2.5 } }],
      )
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* guard.arm(sessionID, { usd: 1, unpricedSteps: 1 })
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Stop before model resolution finishes" }),
        resume: false,
      })
      const ready = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      modelResolveHook = Deferred.succeed(ready, undefined).pipe(Effect.andThen(Deferred.await(release)))
      const runner = yield* SessionRunner.Service
      const fiber = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
      yield* Deferred.await(ready)
      yield* Fiber.interrupt(fiber)
      yield* Fiber.await(fiber)
      expect(requests).toHaveLength(0)
      const stored = yield* session.get(sessionID)
      expect(stored.cost).toBe(0)
      expect(stored.unpricedSteps ?? 0).toBe(0)
      expect((yield* guard.snapshot(sessionID))?.steps).toBe(0)
      expect(yield* session.context(sessionID)).toMatchObject([{ type: "user" }])
    }),
  )

  it.effect("unsettled accounting: V2 guaranteed-free interruption preserves the unknown-cost allowance", () =>
    Effect.gen(function* () {
      yield* setup
      requests.length = 0
      currentModel = SessionRunnerModel.withFreeRoute(
        Model.make({ id: "guaranteed-free", provider: "fake", route: OpenAIChat.route }),
      )
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* guard.arm(sessionID, { usd: 1, unpricedSteps: 1 })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "A guaranteed-free response" }), resume: false })
      const ready = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.make(
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "unsettled-free" }),
          LLMEvent.textDelta({ id: "unsettled-free", text: "Partial free response" }),
        ),
        Stream.fromEffect(Deferred.succeed(ready, undefined)).pipe(Stream.flatMap(() => Stream.never)),
      )
      const runner = yield* SessionRunner.Service
      const fiber = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
      yield* Deferred.await(ready)
      yield* Fiber.interrupt(fiber)
      yield* Fiber.await(fiber)
      expect(requests).toHaveLength(1)
      // Incomplete token usage stays visible, but a guaranteed-free route cannot consume a dollar allowance.
      expect(yield* session.get(sessionID)).toMatchObject({ cost: 0, unpricedSteps: 1 })
      expect(yield* guard.snapshot(sessionID)).toMatchObject({
        costKind: "free",
        spentUsd: 0,
        steps: 1,
        unpricedSteps: 0,
      })
      expect((yield* guard.snapshot(sessionID))?.stopped).toBeUndefined()
    }),
  )

  for (const usage of [
    { inputTokens: 0, outputTokens: 0 },
    { inputTokens: 1_000, outputTokens: 100 },
  ]) {
    it.effect(
      `unsettled accounting: V2 terminal usage ${usage.inputTokens} survives cancellation and replay once`,
      () =>
        Effect.gen(function* () {
          yield* setup
          requests.length = 0
          currentModel = SessionRunnerModel.withPricing(
            Model.make({ id: "unsettled-priced", provider: "fake", route: OpenAIChat.route }),
            [{ input: 2, output: 10, cache: { read: 0.1, write: 2.5 } }],
          )
          const expected = (usage.inputTokens * 2 + usage.outputTokens * 10) / 1_000_000
          const session = yield* SessionV2.Service
          const guard = yield* SpendGuard.Service
          yield* guard.arm(sessionID, { usd: 1, unpricedSteps: 1 })
          yield* session.prompt({
            sessionID,
            prompt: Prompt.make({ text: "Keep an explicit terminal usage report" }),
            resume: false,
          })
          const ready = yield* Deferred.make<void>()
          responseStream = Stream.concat(
            Stream.make(
              LLMEvent.stepStart({ index: 0 }),
              LLMEvent.textStart({ id: "unsettled-known" }),
              LLMEvent.textDelta({ id: "unsettled-known", text: "Reported usage" }),
              LLMEvent.textEnd({ id: "unsettled-known" }),
              LLMEvent.stepFinish({ index: 0, reason: "stop", usage }),
            ),
            Stream.fromEffect(Deferred.succeed(ready, undefined)).pipe(Stream.flatMap(() => Stream.never)),
          )
          const runner = yield* SessionRunner.Service
          const fiber = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
          yield* Deferred.await(ready)
          yield* Fiber.interrupt(fiber)
          yield* Fiber.await(fiber)
          expect(requests).toHaveLength(1)
          expect((yield* session.get(sessionID)).cost).toBeCloseTo(expected)
          expect((yield* session.get(sessionID)).unpricedSteps ?? 0).toBe(0)
          expect(yield* guard.snapshot(sessionID)).toMatchObject({ spentUsd: expected, steps: 1, unpricedSteps: 0 })
          yield* replaySessionProjection(sessionID)
          yield* replaySessionProjection(sessionID)
          expect((yield* session.get(sessionID)).cost).toBeCloseTo(expected)
          expect((yield* session.get(sessionID)).unpricedSteps ?? 0).toBe(0)
          const { db } = yield* Database.Service
          const recorded = yield* db
            .select()
            .from(EventTable)
            .where(eq(EventTable.aggregate_id, sessionID))
            .all()
            .pipe(Effect.orDie)
          expect(
            recorded.filter(
              (event) =>
                event.type ===
                EventV2.versionedType(SessionEvent.Step.Ended.type, SessionEvent.Step.Ended.durable!.version),
            ),
          ).toHaveLength(1)
          expect(requests).toHaveLength(1)
        }),
    )
  }

  for (const scenario of [
    { name: "absent usage", usage: undefined, cost: 0, unpriced: true, free: false },
    {
      name: "explicit zero usage",
      usage: { inputTokens: 0, outputTokens: 0 },
      cost: 0,
      unpriced: false,
      free: false,
    },
    {
      name: "known terminal usage",
      usage: { inputTokens: 1_000, outputTokens: 100 },
      cost: 0.003,
      unpriced: false,
      free: false,
    },
    {
      name: "authoritative billed cost without token counters",
      usage: { providerMetadata: { copilot: { totalNanoAiu: 3_000_000_000 } } },
      cost: 0.03,
      unpriced: false,
      free: false,
    },
    {
      name: "authoritative billed zero without token counters",
      usage: { providerMetadata: { copilot: { totalNanoAiu: 0 } } },
      cost: 0,
      unpriced: false,
      free: false,
    },
    { name: "guaranteed-free absent usage", usage: undefined, cost: 0, unpriced: true, free: true },
  ]) {
    it.effect(`terminal usage accounting: V2 ${scenario.name} remains distinct through replay`, () =>
      Effect.gen(function* () {
        yield* setup
        const selected = Model.make({ id: "terminal-usage", provider: "fake", route: OpenAIChat.route })
        currentModel = scenario.free
          ? SessionRunnerModel.withFreeRoute(selected)
          : SessionRunnerModel.withPricing(selected, [{ input: 2, output: 10, cache: { read: 0.1, write: 2.5 } }])
        const session = yield* SessionV2.Service
        const guard = yield* SpendGuard.Service
        yield* guard.arm(sessionID, { usd: 1, unpricedSteps: 1 })
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: scenario.name }), resume: false })
        response = [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "terminal-usage-text" }),
          LLMEvent.textDelta({ id: "terminal-usage-text", text: "A finished response" }),
          LLMEvent.textEnd({ id: "terminal-usage-text" }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "stop",
            ...(scenario.usage === undefined ? {} : { usage: scenario.usage }),
          }),
          LLMEvent.finish({ reason: "stop" }),
        ]

        yield* session.resume(sessionID)

        expect(requests).toHaveLength(1)
        const context = yield* session.context(sessionID)
        expect(context).toMatchObject([{ type: "user" }, { type: "assistant", cost: scenario.cost }])
        const assistant = context[1]
        expect(assistant?.type === "assistant" && Boolean(assistant.unpriced)).toBe(scenario.unpriced)
        expect((yield* session.get(sessionID)).cost).toBeCloseTo(scenario.cost)
        expect((yield* session.get(sessionID)).unpricedSteps ?? 0).toBe(scenario.unpriced ? 1 : 0)
        const run = yield* guard.snapshot(sessionID)
        expect(run).toMatchObject({
          costKind: scenario.free ? "free" : "priced",
          spentUsd: scenario.cost,
          steps: 1,
          unpricedSteps: scenario.unpriced && !scenario.free ? 1 : 0,
        })
        expect(run?.stopped?.reason).toBe(scenario.unpriced && !scenario.free ? "unpriced" : undefined)

        yield* replaySessionProjection(sessionID)
        yield* replaySessionProjection(sessionID)

        expect((yield* session.get(sessionID)).cost).toBeCloseTo(scenario.cost)
        expect((yield* session.get(sessionID)).unpricedSteps ?? 0).toBe(scenario.unpriced ? 1 : 0)
        expect(yield* guard.snapshot(sessionID)).toEqual(run)
        const { db } = yield* Database.Service
        const recorded = yield* db
          .select()
          .from(EventTable)
          .where(eq(EventTable.aggregate_id, sessionID))
          .all()
          .pipe(Effect.orDie)
        expect(
          recorded.filter(
            (event) =>
              event.type ===
              EventV2.versionedType(SessionEvent.Step.Ended.type, SessionEvent.Step.Ended.durable!.version),
          ),
        ).toHaveLength(1)
        expect(requests).toHaveLength(1)
      }),
    )
  }

  it.effect("advertises and executes a globally attached application tool", () =>
    Effect.gen(function* () {
      yield* setup
      const applicationTools = yield* ApplicationTools.Service
      const session = yield* SessionV2.Service
      const contexts: Tool.Context[] = []
      yield* applicationTools.register({
        application_context: Tool.make({
          description: "Read application context",
          input: Schema.Struct({ query: Schema.String }),
          output: Schema.Struct({ answer: Schema.String }),
          execute: ({ query }, context) =>
            Effect.sync(() => {
              contexts.push(context)
              return { answer: query.toUpperCase() }
            }),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Use application context" }), resume: false })
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-application", name: "application_context", input: { query: "hello" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [],
      ]

      yield* session.resume(sessionID)

      expect(requests[0]?.tools.map((tool) => tool.name)).toContain("application_context")
      expect(contexts).toEqual([
        {
          sessionID,
          agent: AgentV2.ID.make("build"),
          assistantMessageID: expect.stringMatching(/^msg_/),
          toolCallID: "call-application",
        },
      ])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Use application context" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-application",
              state: { status: "completed", structured: { answer: "HELLO" } },
            },
          ],
        },
      ])
    }),
  )

  it.effect("starts a real runner turn after default prompt recording", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      requests.length = 0
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = []

      const message = yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Run automatically" }) })

      expect(requests).toHaveLength(1)
      expect(yield* session.messages({ sessionID })).toMatchObject([
        { id: message.id, type: "user", text: "Run automatically" },
      ])
    }),
  )

  // Only the engine's own loop holds a planning turn to reading, so this runner must not start one.
  it.effect("runs nothing for a session that is planning, and leaves its input waiting", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      const session = yield* SessionV2.Service
      const set = (values: Partial<typeof SessionTable.$inferInsert>) =>
        db.update(SessionTable).set(values).where(eq(SessionTable.id, sessionID)).run().pipe(Effect.orDie)
      const held = { permission: "plan_mode", pattern: "*", action: "deny" } as const
      const cases = [
        { metadata: { plan: { state: "drafting" } } },
        { metadata: { plan: { state: "ready" } } },
        { metadata: null, permission: [held] },
      ]
      for (const [index, values] of cases.entries()) {
        yield* set(values)
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: `Go ${index}` }) })
        yield* session.resume(sessionID)
        expect([values, requests.length]).toEqual([values, 0])
        expect(yield* PlanHold.refusal(db, sessionID)).toContain("Nothing was sent.")
      }
      expect(yield* SessionInput.hasPending(db, sessionID, "steer")).toBe(true)

      // Its plan discarded, but what the person wrote last still went to the plan agent.
      const wrote = (id: string, agent: string, created: number) =>
        Effect.gen(function* () {
          yield* db
            .insert(MessageTable)
            .values({
              id: SessionV1.MessageID.make(id),
              session_id: sessionID,
              time_created: created,
              data: { role: "user", agent, time: { created }, model: { providerID: "p", modelID: "m" } } as never,
            })
            .run()
            .pipe(Effect.orDie)
          yield* db
            .insert(PartTable)
            .values({
              id: SessionV1.PartID.make(`prt_${id}`),
              message_id: SessionV1.MessageID.make(id),
              session_id: sessionID,
              data: {
                type: "text",
                text: "Go",
                ...(agent === "plan" ? { metadata: { [SessionPlan.KEY]: { op: "request" } } } : {}),
              } as never,
            })
            .run()
            .pipe(Effect.orDie)
        })
      yield* set({ metadata: null, permission: null })
      yield* wrote("msg_1", "plan", 1)
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(0)
      expect(yield* PlanHold.refusal(db, sessionID)).toContain("This conversation is still in Plan mode.")

      yield* wrote("msg_2", "build", 2)
      expect(yield* PlanHold.refusal(db, sessionID)).toBeUndefined()
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
    }),
  )

  // It is asked before every turn, and the parts of a message hold its files and images.
  it.effect("reads no message's parts for a conversation that never went to the plan agent", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      yield* Effect.forEach(["msg_1", "msg_2"], (id, created) =>
        Effect.gen(function* () {
          yield* db
            .insert(MessageTable)
            .values({
              id: SessionV1.MessageID.make(id),
              session_id: sessionID,
              time_created: created,
              data: {
                role: "user",
                agent: "build",
                time: { created },
                model: { providerID: "p", modelID: "m" },
              } as never,
            })
            .run()
            .pipe(Effect.orDie)
          yield* db
            .insert(PartTable)
            .values({
              id: SessionV1.PartID.make(`prt_${id}`),
              message_id: SessionV1.MessageID.make(id),
              session_id: sessionID,
              data: { type: "file", mime: "image/png", url: `data:image/png;base64,${"A".repeat(1000)}` } as never,
            })
            .run()
            .pipe(Effect.orDie)
        }),
      )
      const queries: string[] = []
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options)
          const attribute = span.attribute.bind(span)
          span.attribute = (key, value) => {
            if (key === "db.query.text") queries.push(String(value))
            attribute(key, value)
          }
          return span
        },
      })
      expect(yield* PlanHold.refusal(db, sessionID).pipe(Effect.withTracer(tracer))).toBeUndefined()
      expect(queries.length).toBeGreaterThan(0)
      expect(queries.filter((query) => query.includes('from "part"'))).toEqual([])
    }),
  )

  it.effect("persists catalog-priced normalized usage for a completed V2 turn", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = SessionRunnerModel.withPricing(
        Model.make({ id: "priced-model", provider: "fake", route: OpenAIChat.route }),
        [{ input: 2, output: 10, cache: { read: 1, write: 4 } }],
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Measure this turn" }), resume: false })
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "stop",
          usage: {
            inputTokens: 1_000_000,
            nonCachedInputTokens: 700_000,
            outputTokens: 100_000,
            reasoningTokens: 20_000,
            cacheReadInputTokens: 200_000,
            cacheWriteInputTokens: 100_000,
          },
        }),
        LLMEvent.finish({ reason: "stop" }),
      ]

      yield* session.resume(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Measure this turn" },
        {
          type: "assistant",
          cost: 3,
          tokens: {
            input: 700_000,
            output: 80_000,
            reasoning: 20_000,
            cache: { read: 200_000, write: 100_000 },
          },
        },
      ])
      expect(yield* session.get(sessionID)).toMatchObject({
        cost: 3,
        tokens: {
          input: 700_000,
          output: 80_000,
          reasoning: 20_000,
          cache: { read: 200_000, write: 100_000 },
        },
      })

      yield* replaySessionProjection(sessionID)

      expect(yield* session.get(sessionID)).toMatchObject({
        cost: 3,
        tokens: {
          input: 700_000,
          output: 80_000,
          reasoning: 20_000,
          cache: { read: 200_000, write: 100_000 },
        },
      })
    }),
  )

  it.effect("marks a turn on a model with no listed price as unpriced, through replay", () =>
    Effect.gen(function* () {
      yield* setup
      // A model that never passed through withPricing has no catalog price.
      currentModel = Model.make({ id: "unpriced-model", provider: "fake", route: OpenAIChat.route })
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Measure this turn" }), resume: false })
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.stepFinish({ index: 0, reason: "stop", usage: { inputTokens: 1_000, outputTokens: 100 } }),
        LLMEvent.finish({ reason: "stop" }),
      ]

      yield* session.resume(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user" },
        { type: "assistant", cost: 0, unpriced: true },
      ])
      expect(yield* session.get(sessionID)).toMatchObject({ cost: 0, unpricedSteps: 1 })

      yield* replaySessionProjection(sessionID)

      expect(yield* session.get(sessionID)).toMatchObject({ cost: 0, unpricedSteps: 1 })
    }),
  )

  it.effect("marks a Vector Codium turn as Codium and never prices it from provider metadata, through replay", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = Model.make({ id: "deepseek", provider: "vector-plan", route: OpenAIChat.route })
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Measure this turn" }), resume: false })
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "stop",
          // A charge reported in metadata prices any other model's step; a Codium step is billed to the plan instead.
          usage: {
            inputTokens: 1_000,
            outputTokens: 100,
            providerMetadata: { copilot: { totalNanoAiu: 4_473_525_000 } },
          },
        }),
        LLMEvent.finish({ reason: "stop" }),
      ]

      yield* session.resume(sessionID)

      // The step keeps its tokens, for compaction and the context meter; the session totals leave them out.
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user" },
        { type: "assistant", cost: 0, unpriced: true, billing: "codium", tokens: { input: 1_000, output: 100 } },
      ])
      const counted = {
        cost: 0,
        unpricedSteps: 1,
        codiumSteps: 1,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      }
      expect(yield* session.get(sessionID)).toMatchObject(counted)

      yield* replaySessionProjection(sessionID)

      expect(yield* session.get(sessionID)).toMatchObject(counted)
    }),
  )

  it.effect("marks a Vector Codium compaction summary as Codium and counts no tokens for it", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "text-first", ["Earlier answer"]).completeEvents
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Earlier question ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)
      // The earlier turn on the default model reported no usage, which counts as one incomplete (unpriced) step.
      expect(yield* session.get(sessionID)).toMatchObject({ cost: 0, unpricedSteps: 1 })

      currentModel = Model.make({
        id: "compact",
        provider: "vector-plan",
        route: OpenAIChat.route.with({ limits: { context: 4_000, output: 50 } }),
      })
      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "text-summary" }),
          LLMEvent.textDelta({ id: "text-summary", text: "## Goal\n- Preserve the task" }),
          LLMEvent.textEnd({ id: "text-summary" }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "stop",
            usage: {
              inputTokens: 100_000,
              outputTokens: 1_000,
              providerMetadata: { copilot: { totalNanoAiu: 4_473_525_000 } },
            },
          }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        fragmentFixture("text", "text-final", ["Continued"]).completeEvents,
      ]
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Recent exact request ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      const context = yield* (yield* SessionStore.Service).context(sessionID)
      // A compaction row names no model, so its flag is the only sign it ran on Codium.
      expect(context[0]).toMatchObject({
        type: "compaction",
        cost: 0,
        unpriced: true,
        billing: "codium",
        tokens: { input: 100_000, output: 1_000 },
      })
      // The summary and the follow-up step are both Codium steps; neither adds a token or a dollar. Each Codium step
      // also counts as unpriced, beside the earlier incomplete step.
      expect(yield* session.get(sessionID)).toMatchObject({
        cost: 0,
        unpricedSteps: 3,
        codiumSteps: 2,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      })
    }),
  )

  it.effect("streams one request with registry definitions from chronological V2 user history", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })

      requests.length = 0
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = []
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(requests[0]?.model).toBe(model)
      expect(requests[0]?.tools.map((tool) => tool.name)).toEqual(["echo", "defect"])
      expect(requests[0]?.messages.map((message) => ({ role: message.role, content: message.content }))).toEqual([
        { role: "user", content: [{ type: "text", text: "First" }] },
        { role: "user", content: [{ type: "text", text: "Second" }] },
      ])
      expect(yield* session.messages({ sessionID })).toHaveLength(2)
    }),
  )

  it.effect("offers a social message no tools and any other request every tool", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      yield* registry.register(
        Object.fromEntries(
          ["read", "edit", "todowrite", "question"].map((name) => [
            name,
            Tool.make({
              description: name,
              input: Schema.Struct({}),
              output: Schema.String,
              execute: () => Effect.succeed(name),
            }),
          ]),
        ),
      )
      const session = yield* SessionV2.Service
      const turn = Effect.fnUntraced(function* (text: string) {
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text }), resume: false })
        requests.length = 0
        response = fragmentFixture("text", `text-${text}`, ["Done."]).completeEvents
        yield* session.resume(sessionID)
        return requests[0]?.tools.map((tool) => tool.name) ?? []
      })
      expect(yield* turn("hi")).toEqual([])
      // A small action, a large one and a style word all get the same tools: no word list lowers Work.
      for (const text of ["ship to vercel", "switch the codebase to Go", "keep it simple, fix the typo in README.md"])
        expect(yield* turn(text), text).toEqual(expect.arrayContaining(["read", "edit", "todowrite", "question"]))
    }),
  )

  it.effect("sizes the same conversation as the V1 runner: social messages bare, everything else with tools", () =>
    Effect.gen(function* () {
      yield* setup
      const registry = yield* ToolRegistry.Service
      const questions = yield* QuestionV2.Service
      yield* registry.register({
        ...Object.fromEntries(
          ["read", "edit", "todowrite"].map((name) => [
            name,
            Tool.make({
              description: name,
              input: Schema.Struct({}),
              output: Schema.String,
              execute: () => Effect.succeed(name),
            }),
          ]),
        ),
        question: Tool.make({
          description: "Ask the user",
          input: Schema.Struct({}),
          output: Schema.Struct({}),
          execute: (_, context) =>
            questions.ask({ sessionID: context.sessionID, questions: [] }).pipe(Effect.as({}), Effect.orDie),
        }),
      })
      const session = yield* SessionV2.Service
      const turn = Effect.fnUntraced(function* (text: string, answer: string) {
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text }), resume: false })
        requests.length = 0
        if (answer !== DISMISSED) {
          responses = undefined
          response = fragmentFixture("text", `text-${text}`, [answer]).completeEvents
          yield* session.resume(sessionID)
          return (requests[0]?.tools.length ?? 0) > 0
        }
        // The agent asks through the question tool and the user dismisses it. The provider reports the step as
        // stopped, as some do with a tool call, so only the dismissed question says the work waits on the user.
        responses = [
          [
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.toolCall({ id: `call-${text}`, name: "question", input: {} }),
            LLMEvent.stepFinish({ index: 0, reason: "stop" }),
            LLMEvent.finish({ reason: "stop" }),
          ],
          [],
        ]
        const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
        let pending = yield* questions.list()
        while (pending.length === 0) {
          yield* Effect.yieldNow
          pending = yield* questions.list()
        }
        yield* questions.reject(pending[0]!.id)
        yield* Fiber.join(run)
        return (requests[0]?.tools.length ?? 0) > 0
      })
      // The same conversation, with the same replies, as "the V1 runner sizes a conversation the way V2 does" in the
      // engine's task-size test: true where the turn is offered tools.
      const conversation = [
        ["hi", "Hi! How can I help you today?", false],
        ["ship to vercel", "Deployed. Do you want me to keep the preview URL?", true],
        // A "no" answers the agent's question, so it is never a bare reply.
        ["no", "Removed the preview URL.", true],
        ["thanks, that works", "You're welcome!", false],
        ["be thorough: port the TUI to Rust", "Here is the plan in three phases. Shall I start?", true],
        ["build the app", "Ported the renderer. Should I go on with the input layer?", true],
        // A thanks while the agent waits on an answer follows up that work.
        ["thanks", "Going on with the input layer.", true],
        ["continue", "Ported every screen. Let me know if this works for you.", true],
        // Thorough ends with its run: a closing line asks nothing, so a thanks is bare and a new request is Work.
        ["thanks!", "Anytime!", false],
        ["fix the typo in README", "Fixed the typo.", true],
        // A greeting's reply that asks back waits on nothing, so the small talk that answers it stays bare.
        ["hey, how are you?", "I'm doing great, thanks for asking! How about you?", false],
        ["great, thanks!", "Glad to hear it!", false],
        // The user dismissed the agent's question: the thanks after it follows up that work.
        ["which router should I use?", DISMISSED, true],
        ["thanks", "Going with the new router.", true],
      ] as const
      for (const [text, answer, tools] of conversation) expect(yield* turn(text, answer), text).toBe(tools)
    }),
  )

  it.effect("only advertises read-only tools in hidden swarm planning sessions", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      yield* database.db
        .update(SessionTable)
        .set({ internal: "swarm.planner", agent: "explore" })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      const agents = yield* AgentV2.Service
      yield* agents.transform((editor) =>
        editor.update(AgentV2.ID.make("explore"), (agent) => {
          agent.permissions = [
            { action: "*", resource: "*", effect: "allow" },
            { action: "grep", resource: "*", effect: "deny" },
          ]
        }),
      )
      const registry = yield* ToolRegistry.Service
      yield* registry.register(
        Object.fromEntries(
          ["read", "grep", "glob", "list", "question", "edit", "bash", "mcp_remote"].map((name) => [
            name,
            Tool.make({
              description: name,
              input: Schema.Struct({}),
              output: Schema.String,
              execute: () => Effect.succeed(name),
            }),
          ]),
        ),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Plan this work" }), resume: false })
      requests.length = 0
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect(requests[0].tools.map((tool) => tool.name)).toEqual(["read", "glob", "list"])
    }),
  )

  it.effect("offers the explore agent its read-only tools alone, whatever the rules allow", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      yield* database.db
        .update(SessionTable)
        .set({ agent: "explore" })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      const agents = yield* AgentV2.Service
      yield* agents.transform((editor) =>
        editor.update(AgentV2.ID.make("explore"), (agent) => {
          agent.permissions = [
            { action: "*", resource: "*", effect: "allow" },
            { action: "webfetch", resource: "*", effect: "deny" },
          ]
        }),
      )
      const registry = yield* ToolRegistry.Service
      yield* registry.register(
        Object.fromEntries(
          ["read", "grep", "glob", "list", "webfetch", "websearch", "question", "edit", "bash", "mcp_remote"].map(
            (name) => [
              name,
              Tool.make({
                description: name,
                input: Schema.Struct({}),
                output: Schema.String,
                execute: () => Effect.succeed(name),
              }),
            ],
          ),
        ),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Find the router" }), resume: false })
      requests.length = 0
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect(requests[0].tools.map((tool) => tool.name)).toEqual(["read", "grep", "glob", "list", "websearch"])
    }),
  )

  it.effect("keeps a hidden swarm planner on explore after configuration turns explore off", () =>
    Effect.gen(function* () {
      yield* setup
      const database = yield* Database.Service
      yield* database.db
        .update(SessionTable)
        .set({ internal: "swarm.planner", agent: "explore" })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      const agents = yield* AgentV2.Service
      const explore = AgentV2.ID.make("explore")
      yield* agents.transform((editor) =>
        editor.update(explore, (agent) => {
          agent.system = "Explore the repository."
          agent.permissions = [
            { action: "*", resource: "*", effect: "allow" },
            { action: "grep", resource: "*", effect: "deny" },
          ]
        }),
      )
      yield* agents.transform((editor) => editor.remove(explore))
      const registry = yield* ToolRegistry.Service
      yield* registry.register(
        Object.fromEntries(
          ["read", "grep", "glob", "list", "edit"].map((name) => [
            name,
            Tool.make({
              description: name,
              input: Schema.Struct({}),
              output: Schema.String,
              execute: () => Effect.succeed(name),
            }),
          ]),
        ),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Plan this work" }), resume: false })
      requests.length = 0
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect(requests[0].tools.map((tool) => tool.name)).toEqual(["read", "glob", "list"])
      expect(JSON.stringify(requests[0].system)).toContain("Explore the repository.")
    }),
  )

  it.effect("retries the first provider turn after system context becomes available", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const { db } = yield* Database.Service
      const messageID = SessionMessage.ID.create()
      systemUnavailable = true
      yield* session.prompt({ id: messageID, sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      requests.length = 0

      const exit = yield* session.resume(sessionID).pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.squash(exit.cause)).toBeInstanceOf(SystemContext.InitializationBlocked)
      expect(requests).toHaveLength(0)
      expect(yield* SessionInput.hasPending(db, sessionID, "steer")).toBe(true)
      expect(
        yield* db
          .select()
          .from(SessionContextEpochTable)
          .where(eq(SessionContextEpochTable.session_id, sessionID))
          .get(),
      ).toBeUndefined()

      systemUnavailable = false
      yield* session.prompt({ id: messageID, sessionID, prompt: Prompt.make({ text: "First" }) })

      expect(requests).toHaveLength(1)
      expect(requests[0]?.messages.map((message) => message.role)).toEqual(["user"])
    }),
  )

  it.effect("interrupts a source Location runner after a Session moves", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const { db } = yield* Database.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      requests.length = 0
      response = []
      yield* session.resume(sessionID)

      yield* events.publish(SessionEvent.Moved, {
        sessionID,
        timestamp: DateTime.makeUnsafe(1),
        location: Location.Ref.make({ directory: AbsolutePath.make("/moved") }),
      })
      expect(
        yield* db
          .select()
          .from(SessionContextEpochTable)
          .where(eq(SessionContextEpochTable.session_id, sessionID))
          .get(),
      ).toBeUndefined()

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      const exit = yield* session.resume(sessionID).pipe(Effect.exit)

      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      expect(requests).toHaveLength(1)
      expect(yield* SessionInput.hasPending(db, sessionID, "steer")).toBe(true)
    }),
  )

  it.effect("fails gracefully when a stored context snapshot cannot be decoded", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const { db } = yield* Database.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      response = []
      yield* session.resume(sessionID)
      yield* db
        .update(SessionContextEpochTable)
        .set({ snapshot: { invalid: { value: "bad" } } })
        .where(eq(SessionContextEpochTable.session_id, sessionID))
        .run()
        .pipe(Effect.orDie)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      requests.length = 0

      const exit = yield* session.resume(sessionID).pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) expect(Cause.squash(exit.cause)).toBeInstanceOf(ContextSnapshotDecodeError)
      expect(requests).toHaveLength(0)
    }),
  )

  it.effect("reuses one durable baseline after the context producer changes", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      systemBaseline = "Changed context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.map((request) => request.system.map((part) => part.text))).toEqual([
        ["Initial context"],
        ["Initial context"],
      ])
      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "user", "system"])
      expect(requests[1]?.messages.at(-1)?.content).toEqual([{ type: "text", text: "Changed context" }])
      expect(yield* session.messages({ sessionID })).toHaveLength(3)
      const { db } = yield* Database.Service
      expect(
        yield* db
          .select({ id: EventTable.id })
          .from(EventTable)
          .where(eq(EventTable.type, "session.next.context.updated.1"))
          .all()
          .pipe(Effect.orDie),
      ).toHaveLength(1)
      yield* replaySessionProjection(sessionID)
      expect(yield* session.messages({ sessionID })).toHaveLength(3)
    }),
  )

  it.effect("includes the effective default agent system before durable context", () =>
    Effect.gen(function* () {
      yield* setup
      const agent = yield* AgentV2.Service
      yield* agent.transform((editor) =>
        editor.update(AgentV2.ID.make("build"), (agent) => {
          agent.system = "Build agent instructions"
          agent.mode = "primary"
        }),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = fragmentFixture("text", "text-build", ["Done"]).completeEvents
      yield* session.resume(sessionID)

      expect(requests.at(-1)?.system.map((part) => part.text)).toEqual(["Build agent instructions", "Initial context"])
    }),
  )

  it.effect("uses the configured default agent system for omitted-agent sessions", () =>
    Effect.gen(function* () {
      yield* setup
      const agent = yield* AgentV2.Service
      yield* agent.transform((editor) => {
        editor.update(AgentV2.ID.make("build"), (agent) => {
          agent.system = "Build agent instructions"
          agent.mode = "primary"
        })
        editor.update(AgentV2.ID.make("reviewer"), (agent) => {
          agent.system = "Reviewer instructions"
          agent.mode = "primary"
        })
        editor.default(AgentV2.ID.make("reviewer"))
      })
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = fragmentFixture("text", "text-reviewer", ["Done"]).completeEvents
      yield* session.resume(sessionID)

      expect(requests.at(-1)?.system.map((part) => part.text)).toEqual(["Reviewer instructions", "Initial context"])
      expect((yield* session.messages({ sessionID }))[0]).toMatchObject({ type: "assistant", agent: "reviewer" })
    }),
  )

  it.effect("uses an explicitly selected non-build agent system", () =>
    Effect.gen(function* () {
      yield* setup
      const { db } = yield* Database.Service
      const agent = yield* AgentV2.Service
      yield* agent.transform((editor) =>
        editor.update(AgentV2.ID.make("reviewer"), (agent) => {
          agent.system = "Reviewer instructions"
          agent.mode = "primary"
        }),
      )
      yield* db
        .update(SessionTable)
        .set({ agent: "reviewer" })
        .where(eq(SessionTable.id, sessionID))
        .run()
        .pipe(Effect.orDie)
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = fragmentFixture("text", "text-selected", ["Done"]).completeEvents
      yield* session.resume(sessionID)

      expect(requests.at(-1)?.system.map((part) => part.text)).toEqual(["Reviewer instructions", "Initial context"])
      expect((yield* session.messages({ sessionID }))[0]).toMatchObject({ type: "assistant", agent: "reviewer" })
    }),
  )

  it.effect("updates selected-agent skill guidance after an agent switch", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      skillBaselines.set(AgentV2.ID.make("build"), "Build skills")
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      skillBaselines.set(AgentV2.ID.make("reviewer"), "Reviewer skills")
      yield* events.publish(SessionEvent.AgentSwitched, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: DateTime.makeUnsafe(1),
        agent: "reviewer",
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.map((request) => request.system.map((part) => part.text))).toEqual([
        ["Initial context\n\nBuild skills"],
        ["Initial context\n\nBuild skills"],
      ])
      expect(systemTexts(requests[1]!)).toContainEqual(expect.stringContaining("Reviewer skills"))
    }),
  )

  it.effect("keeps the sampled agent when selection changes during observation", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      skillBaselines.set(AgentV2.ID.make("build"), "Build skills")
      skillBaselines.set(AgentV2.ID.make("reviewer"), "Reviewer skills")
      let switched = false
      systemLoadHook = Effect.suspend(() => {
        if (switched) return Effect.void
        switched = true
        return events
          .publish(SessionEvent.AgentSwitched, {
            sessionID,
            messageID: SessionMessage.ID.create(),
            timestamp: DateTime.makeUnsafe(1),
            agent: "reviewer",
          })
          .pipe(Effect.asVoid)
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)

      expect(requests.map((request) => request.system.map((part) => part.text))).toEqual([
        ["Initial context\n\nBuild skills"],
      ])
    }),
  )

  it.effect("keeps the sampled model when selection changes during model resolution", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      let switched = false
      modelResolveHook = Effect.suspend(() => {
        if (switched) return Effect.void
        switched = true
        return events
          .publish(SessionEvent.ModelSwitched, {
            sessionID,
            messageID: SessionMessage.ID.create(),
            timestamp: DateTime.makeUnsafe(1),
            model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
          })
          .pipe(Effect.asVoid)
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      expect(requests.map((request) => request.model)).toEqual([model])
      expect(requests.map((request) => request.system.map((part) => part.text))).toEqual([["Initial context"]])
    }),
  )

  // Nobody awaits a woken drain: the desktop reads the idle session, and took a turn with nothing in it for a finished
  // one.
  it.effect("records why a model could not run, and answers the next prompt once it can", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const wanted = { providerID: ProviderV2.ID.make("fake"), modelID: ModelV2.ID.make("retired-model") }
      modelResolveHook = Effect.fail(new SessionRunnerModel.ModelUnavailableError(wanted))
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      const exit = yield* session.resume(sessionID).pipe(Effect.exit)

      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(SessionRunnerModel.ModelUnavailableError)
      expect(requests).toHaveLength(0)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "First" },
        {
          type: "assistant",
          model: { providerID: "fake", id: "retired-model" },
          content: [],
          finish: "error",
          error: { type: "unknown", message: "Model unavailable: fake/retired-model" },
        },
      ])

      modelResolveHook = Effect.void
      response = []
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect(requests[0]?.messages.map((message) => message.role)).toEqual(["user", "user"])
    }),
  )

  it.effect("records a sign-in that could not be renewed with a reason to act on", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.switchModel({
        sessionID,
        model: { providerID: ProviderV2.ID.make("fake"), id: ModelV2.ID.make("fake-model") },
      })
      modelResolveHook = Effect.fail(new Integration.AuthorizationError({ cause: new Error("Request failed: 401") }))
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      const exit = yield* session.resume(sessionID).pipe(Effect.exit)

      expect(Exit.isFailure(exit) && Cause.squash(exit.cause)).toBeInstanceOf(Integration.AuthorizationError)
      expect(requests).toHaveLength(0)
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({
        type: "assistant",
        content: [],
        finish: "error",
        error: { type: "unknown", message: expect.stringContaining("sign in again") },
      })
    }),
  )

  // An automation reads this session once it is idle, and waited for hours when nothing in it said why it stopped.
  it.effect("records a turn that had no model to run on, and one whose sign-in failed before a model was set", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const none = { providerID: "", id: "" }
      modelResolveHook = Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID }))
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })
      const unselected = yield* session.resume(sessionID).pipe(Effect.exit)
      expect(Exit.isFailure(unselected) && Cause.squash(unselected.cause)).toBeInstanceOf(
        SessionRunnerModel.ModelNotSelectedError,
      )

      modelResolveHook = Effect.fail(new Integration.AuthorizationError({ cause: new Error("Request failed: 401") }))
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      expect(Exit.isFailure(yield* session.resume(sessionID).pipe(Effect.exit))).toBe(true)

      expect(requests).toHaveLength(0)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "First" },
        {
          type: "assistant",
          model: none,
          content: [],
          finish: "error",
          error: {
            type: "unknown",
            message: "No model is available. Connect a provider or choose a model, then send the prompt again.",
          },
        },
        { type: "user", text: "Second" },
        {
          type: "assistant",
          model: none,
          content: [],
          finish: "error",
          error: { type: "unknown", message: expect.stringContaining("sign in again") },
        },
      ])

      modelResolveHook = Effect.void
      response = []
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Third" }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
    }),
  )

  it.effect("admits removed context as a chronological System message", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      systemRemoved = true
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "user", "system"])
      expect(requests[1]?.messages.at(-1)?.content).toEqual([
        { type: "text", text: "System context source removed: test/context" },
      ])
      expect(yield* session.messages({ sessionID })).toHaveLength(3)
    }),
  )

  it.effect("keeps the baseline and chronological System updates after a model switch", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      systemBaseline = "Changed context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)
      yield* events.publish(SessionEvent.ModelSwitched, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: DateTime.makeUnsafe(1),
        model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
      })
      systemBaseline = "Replacement context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Third" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.map((request) => request.system.map((part) => part.text))).toEqual([
        ["Initial context"],
        ["Initial context"],
        ["Initial context"],
      ])
      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "user", "system"])
      expect(requests[2]?.messages.filter((message) => message.role === "system")).toHaveLength(2)
      expect((yield* session.context(sessionID)).map((message) => message.type)).toEqual([
        "user",
        "user",
        "system",
        "model-switched",
        "user",
        "system",
      ])
      yield* replaySessionProjection(sessionID)
      expect(yield* session.messages({ sessionID })).toHaveLength(6)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fourth" }), resume: false })
      yield* session.resume(sessionID)
    }),
  )

  it.effect("preserves the baseline while context is temporarily unavailable", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      yield* events.publish(SessionEvent.ModelSwitched, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: DateTime.makeUnsafe(1),
        model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
      })
      systemUnavailable = true
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)
      systemUnavailable = false
      systemBaseline = "Replacement context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Third" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.map((request) => request.system.map((part) => part.text))).toEqual([
        ["Initial context"],
        ["Initial context"],
        ["Initial context"],
      ])
    }),
  )

  it.effect("rebuilds the baseline directly after completed compaction", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      const compactionID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Compaction.Started, {
        sessionID,
        messageID: compactionID,
        timestamp: DateTime.makeUnsafe(1),
        reason: "manual",
      })
      yield* events.publish(SessionEvent.Compaction.Ended, {
        sessionID,
        messageID: compactionID,
        timestamp: DateTime.makeUnsafe(2),
        reason: "manual",
        text: "summary",
        recent: "",
      })
      systemBaseline = "Replacement context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.map((request) => request.system.map((part) => part.text))).toEqual([
        ["Initial context"],
        ["Replacement context"],
      ])
      yield* replaySessionProjection(sessionID)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Third" }), resume: false })
      yield* session.resume(sessionID)
    }),
  )

  it.effect("automatically compacts into a completed summary and retained recent turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "text-first", ["Earlier answer"]).completeEvents
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Earlier question ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)

      currentModel = compactModel
      requests.length = 0
      responses = [
        fragmentFixture("text", "text-summary", ["## Goal\n- Preserve the task"]).completeEvents,
        fragmentFixture("text", "text-final", ["Continued"]).completeEvents,
      ]
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Recent exact request ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0])[0]).toContain("## Goal")
      expect(userTexts(requests[1])).toHaveLength(1)
      expect(userTexts(requests[1])[0]).toContain("<summary>\n## Goal\n- Preserve the task\n</summary>")
      expect(userTexts(requests[1])[0]).toContain(`[User]: ${"Recent exact request ".repeat(180)}`)
      // The request is folded into the checkpoint, which says to act on it rather than treat it as history.
      expect(userTexts(requests[1])[0]).toContain("it is the user's current request: act on it now")

      const context = yield* (yield* SessionStore.Service).context(sessionID)
      expect(context.map((message) => message.type)).toEqual(["compaction", "assistant"])
      expect(context[0]).toMatchObject({
        type: "compaction",
        summary: "## Goal\n- Preserve the task",
      })
      // The whole conversation still holds what the summary folded away, for rules about what it took in.
      const all = yield* (yield* SessionStore.Service).all(sessionID)
      const folded = all.slice(
        0,
        all.findIndex((message) => message.type === "compaction"),
      )
      expect(folded.map((message) => message.type)).toEqual(expect.arrayContaining(["user", "assistant"]))
      expect(all.slice(-2).map((message) => message.type)).toEqual(["compaction", "assistant"])

      requests.length = 0
      executions.length = 0
      responses = [
        fragmentFixture("text", "text-summary-2", ["## Goal\n- Preserve the updated task"]).completeEvents,
        fragmentFixture("text", "text-final-2", ["Continued again"]).completeEvents,
      ]
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Newest exact request ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0])[0]).toContain(
        "<previous-summary>\n## Goal\n- Preserve the task\n</previous-summary>",
      )
      expect(userTexts(requests[0])[0]).toContain("Recent exact request")
      expect((yield* (yield* SessionStore.Service).context(sessionID))[0]).toMatchObject({
        type: "compaction",
        summary: "## Goal\n- Preserve the updated task",
      })
    }),
  )

  it.effect("compacts a 1M-class model at 200K instead of re-sending up to its whole window", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "text-first", ["Earlier answer"]).completeEvents
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Earlier question" }), resume: false })
      yield* session.resume(sessionID)

      currentModel = Model.make({
        id: "wide",
        provider: "fake",
        route: OpenAIChat.route.with({ limits: { context: 1_000_000, output: 1_000 } }),
      })
      requests.length = 0
      responses = [
        fragmentFixture("text", "text-summary", ["## Goal\n- Preserve the task"]).completeEvents,
        fragmentFixture("text", "text-final", ["Continued"]).completeEvents,
      ]
      // About 225K tokens: far inside the 1M window, past the 200K default ceiling.
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: `START ${"word ".repeat(180_000)}END` }),
        resume: false,
      })
      yield* session.resume(sessionID)

      expect(userTexts(requests[0])[0]).toContain("## Goal")
      // The prompt is cut where the kept turns begin: its start is summarized once and its end only kept verbatim.
      expect(userTexts(requests[0])[0].split("START").length - 1).toBe(1)
      expect(userTexts(requests[0])[0]).not.toContain("END")
      // Nothing ever reads the summary request back, so it writes nothing to the prompt cache.
      expect(requests[0].cache).toBe("none")
      expect((yield* (yield* SessionStore.Service).context(sessionID))[0]).toMatchObject({ type: "compaction" })
    }),
  )

  it.effect("does not compact before every step when a model's output limit fills its window", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "text-first", ["Earlier answer"]).completeEvents
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Earlier question" }), resume: false })
      yield* session.resume(sessionID)

      currentModel = Model.make({
        id: "full-output",
        provider: "fake",
        route: OpenAIChat.route.with({ limits: { context: 262_144, output: 262_144 } }),
      })
      requests.length = 0
      response = fragmentFixture("text", "text-final", ["Done"]).completeEvents
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "word ".repeat(12_000) }), resume: false })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(requests[0].generation?.maxTokens).toBe(32_000)
      // Each step ends on a cache breakpoint, so the next step of a tool loop reads it back.
      expect(requests[0].cache).toEqual({ tools: true, system: true, messages: { tail: 2 } })
    }),
  )

  it.effect("sets no output limit on OpenAI's own API, and compacts as if it had", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "text-first", ["Earlier answer"]).completeEvents
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Earlier question" }), resume: false })
      yield* session.resume(sessionID)

      currentModel = Model.make({
        id: "gpt-5.5",
        provider: "openai",
        route: OpenAIChat.route.with({ limits: { context: 160_000, output: 128_000 } }),
      })
      requests.length = 0
      response = fragmentFixture("text", "text-final", ["Done"]).completeEvents
      // More than the window has beside the model's whole output, less than it has beside a step's.
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "word ".repeat(80_000) }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect(requests[0].generation?.maxTokens).toBeUndefined()

      requests.length = 0
      responses = [
        fragmentFixture("text", "text-summary", ["## Goal\n- Continue"]).completeEvents,
        fragmentFixture("text", "text-last", ["Done"]).completeEvents,
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "word ".repeat(40_000) }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0])[0]).toContain("## Goal")
      expect(requests.map((request) => request.generation?.maxTokens)).toEqual([undefined, undefined])
    }),
  )

  it.effect("records a summary request that returned nothing and does not retry it every turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "text-first", ["Earlier answer"]).completeEvents
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Earlier question ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)

      currentModel = SessionRunnerModel.withPricing(compactModel, [
        { input: 2, output: 10, cache: { read: 0, write: 0 } },
      ])
      requests.length = 0
      responses = [
        // A reasoning model can spend the whole summary budget thinking and return no text; it is billed all the same.
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "length", usage: { inputTokens: 100_000, outputTokens: 1_000 } }),
          LLMEvent.finish({ reason: "length" }),
        ],
        fragmentFixture("text", "text-final", ["Continued"]).completeEvents,
        fragmentFixture("text", "text-next", ["Next"]).completeEvents,
      ]
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Recent exact request ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
      expect((yield* session.get(sessionID)).cost).toBeCloseTo(0.21)

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "One more" }), resume: false })
      yield* session.resume(sessionID)
      // The next turn goes straight to the provider instead of paying for another full-history summary.
      expect(requests).toHaveLength(3)
      expect(userTexts(requests[2]).join("\n")).not.toContain("## Goal")
    }),
  )

  it.effect("counts the compaction summary once in session totals and the spend guard through replay", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      response = fragmentFixture("text", "text-first", ["Earlier answer"]).completeEvents
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Earlier question ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)

      currentModel = SessionRunnerModel.withPricing(compactModel, [
        { input: 2, output: 10, cache: { read: 0, write: 0 } },
      ])
      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "text-summary" }),
          LLMEvent.textDelta({ id: "text-summary", text: "## Goal\n- Preserve the task" }),
          LLMEvent.textEnd({ id: "text-summary" }),
          LLMEvent.stepFinish({ index: 0, reason: "stop", usage: { inputTokens: 100_000, outputTokens: 1_000 } }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        fragmentFixture("text", "text-final", ["Continued"]).completeEvents,
      ]
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Recent exact request ".repeat(180) }),
        resume: false,
      })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      const context = yield* (yield* SessionStore.Service).context(sessionID)
      expect(context[0]).toMatchObject({ type: "compaction", cost: 0.21, tokens: { input: 100_000, output: 1_000 } })
      // 100K input and 1K output at $2 and $10 per million tokens; the follow-up turn reported no usage.
      expect((yield* session.get(sessionID)).cost).toBeCloseTo(0.21)
      const guard = yield* SpendGuard.Service
      const run = yield* guard.snapshot(sessionID)
      expect(run).toMatchObject({ spentUsd: 0.21, steps: 2, unpricedSteps: 1 })
      yield* replaySessionProjection(sessionID)
      yield* replaySessionProjection(sessionID)
      expect((yield* session.get(sessionID)).cost).toBeCloseTo(0.21)
      expect(yield* guard.snapshot(sessionID)).toEqual(run)
      expect(requests).toHaveLength(2)
    }),
  )

  const compactionAccountingModel = () =>
    Model.make({
      id: "compaction-accounting",
      provider: "fake",
      route: OpenAIChat.route.with({ limits: { context: 4_000, output: 50 } }),
    })
  const setupCompactionAccounting = Effect.gen(function* () {
    yield* setup
    const session = yield* SessionV2.Service
    response = fragmentFixture("text", "accounting-earlier", ["Earlier answer"]).completeEvents
    yield* session.prompt({
      sessionID,
      prompt: Prompt.make({ text: "Earlier question ".repeat(180) }),
      resume: false,
    })
    yield* session.resume(sessionID)
    currentModel = SessionRunnerModel.withPricing(compactionAccountingModel(), [
      { input: 2, output: 10, cache: { read: 0, write: 0 } },
    ])
    requests.length = 0
    yield* session.prompt({
      sessionID,
      prompt: Prompt.make({ text: "Recent exact request ".repeat(180) }),
      resume: false,
    })
    return session
  })
  const compactionAccountingSummary = (text: string, usage = { inputTokens: 100_000, outputTokens: 1_000 }) => [
    LLMEvent.stepStart({ index: 0 }),
    LLMEvent.textStart({ id: "accounting-summary" }),
    LLMEvent.textDelta({ id: "accounting-summary", text }),
    LLMEvent.textEnd({ id: "accounting-summary" }),
    LLMEvent.stepFinish({ index: 0, reason: "stop", usage }),
    LLMEvent.finish({ reason: "stop" }),
  ]
  const recordedCompactionEvents = Effect.gen(function* () {
    const { db } = yield* Database.Service
    const recorded = yield* db
      .select()
      .from(EventTable)
      .where(eq(EventTable.aggregate_id, sessionID))
      .orderBy(asc(EventTable.seq))
      .all()
      .pipe(Effect.orDie)
    return recorded.filter((event) => event.type.startsWith("session.next.compaction."))
  })

  for (const summary of ["## Goal\n- Preserve the task", "  "]) {
    for (const limit of ["cap", "steps"] as const) {
      it.effect(
        `stops before ordinary continuation after a ${summary.trim() ? "complete" : "blank"} summary hits the ${limit}`,
        () =>
          Effect.gen(function* () {
            const session = yield* setupCompactionAccounting
            const guard = yield* SpendGuard.Service
            yield* guard.arm(sessionID, limit === "cap" ? { usd: 0.2 } : { steps: 1 })
            responses = [
              compactionAccountingSummary(summary),
              fragmentFixture("text", "must-not-follow-summary", ["Must not run"]).completeEvents,
            ]

            yield* session.resume(sessionID)

            expect(requests).toHaveLength(1)
            expect(yield* guard.snapshot(sessionID)).toMatchObject({
              spentUsd: 0.21,
              steps: 1,
              stopped: { reason: limit },
            })
            expect((yield* session.get(sessionID)).cost).toBeCloseTo(0.21)
            const recorded = yield* recordedCompactionEvents
            expect(recorded).toHaveLength(2)
            expect(recorded[1]).toMatchObject({ data: { cost: 0.21 } })
            expect(recorded[1]?.type).toBe(
              EventV2.versionedType(
                summary.trim() ? SessionEvent.Compaction.Ended.type : SessionEvent.Compaction.Failed.type,
                SessionEvent.Compaction.Ended.durable!.version,
              ),
            )
          }),
      )
    }
  }

  it.effect("stops the recursive overflow continuation when the recovery summary crosses the spend cap", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      currentModel = SessionRunnerModel.withPricing(
        Model.make({
          id: "recovery-accounting",
          provider: "fake",
          route: OpenAIChat.route.with({ limits: { context: 20_000, output: 1_000 } }),
        }),
        [{ input: 2, output: 10, cache: { read: 0, write: 0 } }],
      )
      const guard = yield* SpendGuard.Service
      yield* guard.arm(sessionID, { usd: 0.2 })
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        compactionAccountingSummary("## Goal\n- Recover within the budget"),
        fragmentFixture("text", "must-not-follow-overflow", ["Must not run"]).completeEvents,
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(yield* guard.snapshot(sessionID)).toMatchObject({
        spentUsd: 0.21,
        steps: 1,
        stopped: { reason: "cap" },
      })
      expect(yield* session.context(sessionID)).toMatchObject([{ type: "compaction", cost: 0.21 }])
    }),
  )

  for (const scenario of ["unknown", "unrated", "incomplete", "free"] as const) {
    it.effect(`classifies a ${scenario} compaction call with the ordinary spend rules`, () =>
      Effect.gen(function* () {
        const session = yield* setupCompactionAccounting
        if (scenario === "unknown") currentModel = compactionAccountingModel()
        if (scenario === "unrated")
          currentModel = SessionRunnerModel.withPricing(compactionAccountingModel(), [
            { input: 0, output: 0, cache: { read: 0, write: 0 } },
          ])
        if (scenario === "free") currentModel = SessionRunnerModel.withFreeRoute(compactionAccountingModel())
        const guard = yield* SpendGuard.Service
        yield* guard.arm(sessionID, { usd: 1, unpricedSteps: 1, ...(scenario === "free" ? { steps: 1 } : {}) })
        responses = [
          scenario === "incomplete" || scenario === "free"
            ? fragmentFixture("text", "unpriced-summary", ["## Goal\n- Continue"]).completeEvents
            : compactionAccountingSummary("## Goal\n- Continue"),
          fragmentFixture("text", "must-not-follow-unpriced", ["Must not run"]).completeEvents,
        ]

        yield* session.resume(sessionID)

        expect(requests).toHaveLength(1)
        expect(yield* guard.snapshot(sessionID)).toMatchObject({
          spentUsd: 0,
          steps: 1,
          costKind: scenario === "free" ? "free" : scenario === "incomplete" ? "priced" : "unknown",
          unpricedSteps: scenario === "free" ? 0 : 1,
          stopped: { reason: scenario === "free" ? "steps" : "unpriced" },
        })
        const recorded = yield* recordedCompactionEvents
        expect(recorded).toHaveLength(2)
        expect(recorded[1]).toMatchObject({ data: { cost: 0 } })
        expect(Boolean(recorded[1]?.data.unpriced)).toBe(scenario !== "unrated")
      }),
    )
  }

  for (const usage of [undefined, { inputTokens: 100_000, outputTokens: 1_000 }]) {
    it.effect(
      `settles ${usage ? "known" : "missing"} compaction usage and failure before propagating cancellation`,
      () =>
        Effect.gen(function* () {
          const session = yield* setupCompactionAccounting
          const guard = yield* SpendGuard.Service
          const runner = yield* SessionRunner.Service
          const ready = yield* Deferred.make<void>()
          if (usage) {
            const events = yield* EventV2.Service
            yield* events.listen((event) =>
              event.type === SessionStatusEvent.Spend.type ? Effect.die("spend listener failed") : Effect.void,
            )
          }
          responseStream = Stream.concat(
            Stream.fromIterable([
              LLMEvent.stepStart({ index: 0 }),
              LLMEvent.textDelta({ id: "interrupted-summary", text: "Partial summary" }),
              ...(usage ? [LLMEvent.stepFinish({ index: 0, reason: "stop", usage })] : []),
            ]),
            Stream.fromEffect(Deferred.succeed(ready, undefined)).pipe(Stream.flatMap(() => Stream.never)),
          )
          const fiber = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
          yield* Deferred.await(ready)
          yield* Fiber.interrupt(fiber)
          const result = yield* Fiber.await(fiber)

          expect(result._tag).toBe("Failure")
          expect(result._tag === "Failure" && Cause.hasInterrupts(result.cause)).toBe(true)
          expect(requests).toHaveLength(1)
          const run = yield* guard.snapshot(sessionID)
          expect(run).toMatchObject({ spentUsd: usage ? 0.21 : 0, steps: 1, unpricedSteps: usage ? 0 : 1 })
          expect((yield* session.get(sessionID)).cost).toBeCloseTo(usage ? 0.21 : 0)
          const recorded = yield* recordedCompactionEvents
          expect(recorded).toHaveLength(2)
          expect(recorded[1]).toMatchObject({
            type: EventV2.versionedType(
              SessionEvent.Compaction.Failed.type,
              SessionEvent.Compaction.Failed.durable!.version,
            ),
            data: { cost: usage ? 0.21 : 0 },
          })
          expect(yield* session.context(sessionID)).not.toContainEqual(expect.objectContaining({ type: "compaction" }))
          yield* replaySessionProjection(sessionID)
          yield* replaySessionProjection(sessionID)
          expect((yield* session.get(sessionID)).cost).toBeCloseTo(usage ? 0.21 : 0)
          expect(yield* guard.snapshot(sessionID)).toEqual(run)
          if (!usage) {
            responses = [
              compactionAccountingSummary("## Goal\n- Resume the interrupted request"),
              fragmentFixture("text", "resumed-after-interruption", ["Continued"]).completeEvents,
            ]
            yield* session.resume(sessionID)
            expect(requests).toHaveLength(3)
            expect(requests[1]?.cache).toBe("none")
          }
        }),
    )
  }

  it.effect("does not charge a compaction canceled before its model call", () =>
    Effect.gen(function* () {
      const session = yield* setupCompactionAccounting
      const guard = yield* SpendGuard.Service
      const runner = yield* SessionRunner.Service
      const events = yield* EventV2.Service
      const ready = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      const before = yield* session.get(sessionID)
      yield* events.listen((event) =>
        event.type === SessionEvent.Compaction.Started.type
          ? Deferred.succeed(ready, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.asVoid)
          : Effect.void,
      )
      const fiber = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
      yield* Deferred.await(ready)
      const cancellation = yield* Fiber.interrupt(fiber).pipe(Effect.forkChild({ startImmediately: true }))
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(cancellation)

      expect(Exit.hasInterrupts(yield* Fiber.await(fiber))).toBe(true)
      expect(requests).toHaveLength(0)
      expect(yield* guard.snapshot(sessionID)).toMatchObject({ steps: 0, spentUsd: 0, unpricedSteps: 0 })
      const after = yield* session.get(sessionID)
      expect(after.cost).toBe(before.cost)
      expect(after.unpricedSteps ?? 0).toBe(before.unpricedSteps ?? 0)
      const recorded = yield* recordedCompactionEvents
      expect(recorded).toHaveLength(2)
      expect(recorded[1]?.data.cost).toBeUndefined()
      expect(recorded[1]?.data.tokens).toBeUndefined()
      expect(recorded[1]?.data.unpriced).toBeUndefined()
    }),
  )

  it.effect("does not launch a compaction when a linked root stops during its started notification", () =>
    Effect.gen(function* () {
      const session = yield* setupCompactionAccounting
      const guard = yield* SpendGuard.Service
      const events = yield* EventV2.Service
      const ready = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()
      yield* guard.begin(otherSessionID, { usd: 0.2 })
      yield* guard.link(sessionID, otherSessionID)
      yield* events.listen((event) =>
        event.type === SessionEvent.Compaction.Started.type
          ? Deferred.succeed(ready, undefined).pipe(Effect.andThen(Deferred.await(release)), Effect.asVoid)
          : Effect.void,
      )
      const fiber = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(ready)
      yield* guard.record(otherSessionID, {
        costUsd: 0.2,
        costKind: "priced",
        contextTokens: 0,
        cachedTokens: 0,
        continues: true,
        tools: [],
        patched: false,
      })
      const root = yield* guard.snapshot(otherSessionID)
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(fiber)

      expect(requests).toHaveLength(0)
      expect(yield* guard.snapshot(otherSessionID)).toEqual(root)
      const recorded = yield* recordedCompactionEvents
      expect(recorded).toHaveLength(2)
      expect(recorded[1]?.data.cost).toBeUndefined()
      expect(recorded[1]?.data.tokens).toBeUndefined()
    }),
  )

  it.effect("retains known compaction spend and the original defect when the stream fails after usage", () =>
    Effect.gen(function* () {
      const session = yield* setupCompactionAccounting
      const guard = yield* SpendGuard.Service
      const runner = yield* SessionRunner.Service
      const defect = new Error("summary stream defect")
      responseStream = Stream.concat(
        Stream.fromIterable(compactionAccountingSummary("Partial summary")),
        Stream.fromEffect(Effect.die(defect)),
      )

      const result = yield* runner.run({ sessionID, force: true }).pipe(Effect.exit)

      expect(result._tag).toBe("Failure")
      expect(result._tag === "Failure" && Cause.squash(result.cause)).toBe(defect)
      expect(requests).toHaveLength(1)
      expect(yield* guard.snapshot(sessionID)).toMatchObject({ spentUsd: 0.21, steps: 1, unpricedSteps: 0 })
      expect((yield* session.get(sessionID)).cost).toBeCloseTo(0.21)
      expect(yield* recordedCompactionEvents).toMatchObject([
        {},
        {
          type: EventV2.versionedType(
            SessionEvent.Compaction.Failed.type,
            SessionEvent.Compaction.Failed.durable!.version,
          ),
          data: { cost: 0.21 },
        },
      ])
    }),
  )

  it.effect("persists a successful compaction before a live spend listener fails", () =>
    Effect.gen(function* () {
      const session = yield* setupCompactionAccounting
      const guard = yield* SpendGuard.Service
      const runner = yield* SessionRunner.Service
      const events = yield* EventV2.Service
      const defect = new Error("live spend listener failed")
      yield* events.listen((event) => (event.type === SessionStatusEvent.Spend.type ? Effect.die(defect) : Effect.void))
      response = compactionAccountingSummary("## Goal\n- Preserve the task")

      const result = yield* runner.run({ sessionID, force: true }).pipe(Effect.exit)

      expect(result._tag === "Failure" && Cause.squash(result.cause)).toBe(defect)
      expect(requests).toHaveLength(1)
      const run = yield* guard.snapshot(sessionID)
      expect(run).toMatchObject({ spentUsd: 0.21, steps: 1, unpricedSteps: 0 })
      expect((yield* session.get(sessionID)).cost).toBeCloseTo(0.21)
      expect(yield* recordedCompactionEvents).toMatchObject([
        {},
        {
          type: EventV2.versionedType(
            SessionEvent.Compaction.Ended.type,
            SessionEvent.Compaction.Ended.durable!.version,
          ),
          data: { cost: 0.21 },
        },
      ])
      yield* replaySessionProjection(sessionID)
      expect((yield* session.get(sessionID)).cost).toBeCloseTo(0.21)
      expect(yield* guard.snapshot(sessionID)).toEqual(run)
    }),
  )

  it.effect("counts known usage from a failed compaction stream before honoring the cap", () =>
    Effect.gen(function* () {
      const session = yield* setupCompactionAccounting
      const guard = yield* SpendGuard.Service
      yield* guard.arm(sessionID, { usd: 0.2 })
      responseStream = Stream.concat(
        Stream.fromIterable(compactionAccountingSummary("Partial summary")),
        Stream.fail(providerUnavailable()),
      )

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(yield* guard.snapshot(sessionID)).toMatchObject({
        spentUsd: 0.21,
        steps: 1,
        unpricedSteps: 0,
        stopped: { reason: "cap" },
      })
      expect((yield* session.get(sessionID)).cost).toBeCloseTo(0.21)
      expect(yield* recordedCompactionEvents).toMatchObject([
        {},
        {
          type: EventV2.versionedType(
            SessionEvent.Compaction.Failed.type,
            SessionEvent.Compaction.Failed.durable!.version,
          ),
          data: { cost: 0.21 },
        },
      ])
    }),
  )

  it.effect("charges a linked compaction to its root and rejects another helper under the stopped root", () =>
    Effect.gen(function* () {
      const session = yield* setupCompactionAccounting
      const guard = yield* SpendGuard.Service
      yield* guard.begin(otherSessionID, { usd: 0.2 })
      yield* guard.link(sessionID, otherSessionID)
      responses = [compactionAccountingSummary("## Goal\n- Linked task")]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      const root = yield* guard.snapshot(otherSessionID)
      expect(root).toMatchObject({ rootID: otherSessionID, spentUsd: 0.21, steps: 1, stopped: { reason: "cap" } })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Pending work" }), resume: false })
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(1)
      expect(yield* guard.snapshot(otherSessionID)).toEqual(root)
      const { db } = yield* Database.Service
      expect(yield* SessionInput.hasPending(db, sessionID, "steer")).toBe(true)
    }),
  )

  it.effect("forces one compaction and retries after provider context overflow", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" }),
        ],
        fragmentFixture("text", "text-summary", ["## Goal\n- Recover overflow"]).completeEvents,
        fragmentFixture("text", "text-final", ["Recovered"]).completeEvents,
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(3)
      expect(userTexts(requests[1])[0]).toContain("## Goal")
      expect(userTexts(requests[2])[0]).toContain("<summary>\n## Goal\n- Recover overflow\n</summary>")
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "compaction", summary: "## Goal\n- Recover overflow" },
        { type: "assistant", finish: "stop" },
      ])
      yield* replaySessionProjection(sessionID)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "compaction" },
        { type: "assistant", finish: "stop" },
      ])
    }),
  )

  it.effect("persists a second context overflow after one recovery", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      const overflow = () => [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" }),
      ]
      responses = [
        overflow(),
        fragmentFixture("text", "text-summary", ["## Goal\n- Recover once"]).completeEvents,
        overflow(),
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(3)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "compaction" },
        { type: "assistant", finish: "error", error: { message: "prompt too long" } },
      ])
    }),
  )

  it.effect("recovers once from a raw context overflow failure", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responseStream = Stream.fail(
        new LLMError({
          module: "test",
          method: "stream",
          reason: new InvalidRequestReason({
            message: "prompt too long",
            classification: "context-overflow",
          }),
        }),
      )
      responses = [
        fragmentFixture("text", "text-summary", ["## Goal\n- Recover raw overflow"]).completeEvents,
        fragmentFixture("text", "text-final", ["Recovered"]).completeEvents,
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(3)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "compaction", summary: "## Goal\n- Recover raw overflow" },
        { type: "assistant", finish: "stop" },
      ])
    }),
  )

  it.effect("publishes the original overflow when recovery summarization fails", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        [LLMEvent.providerError({ message: "summary unavailable" })],
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      const context = yield* session.context(sessionID)
      expect(context.some((message) => message.type === "compaction")).toBe(false)
      expect(context.slice(-2)).toMatchObject([
        { type: "user", text: "Continue" },
        { type: "assistant", finish: "error", error: { message: "prompt too long" } },
      ])
    }),
  )

  it.effect("interrupts overflow recovery while the summary provider is running", () =>
    Effect.gen(function* () {
      const session = yield* setupOverflowRecovery
      responses = [
        [LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" })],
        fragmentFixture("text", "text-summary", ["## Goal\n- Interrupted"]).completeEvents,
      ]
      const firstGate = yield* Deferred.make<void>()
      const summaryGate = yield* Deferred.make<void>()
      streamGate = firstGate
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (requests.length < 1) yield* Effect.yieldNow
      streamGate = summaryGate
      yield* Deferred.succeed(firstGate, undefined)
      while (requests.length < 2) yield* Effect.yieldNow

      yield* session.interrupt(sessionID)
      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      streamGate = undefined
      expect(requests).toHaveLength(2)
      expect((yield* session.context(sessionID)).some((message) => message.type === "compaction")).toBe(false)
    }),
  )

  it.effect("preserves effective System updates while compaction rebaseline is blocked", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First" }), resume: false })

      requests.length = 0
      response = []
      yield* session.resume(sessionID)
      systemBaseline = "Changed context"
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second" }), resume: false })
      yield* session.resume(sessionID)
      const compactionID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Compaction.Started, {
        sessionID,
        messageID: compactionID,
        timestamp: DateTime.makeUnsafe(1),
        reason: "manual",
      })
      yield* events.publish(SessionEvent.Compaction.Ended, {
        sessionID,
        messageID: compactionID,
        timestamp: DateTime.makeUnsafe(2),
        reason: "manual",
        text: "summary",
        recent: "",
      })
      systemUnavailable = true
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Third" }), resume: false })
      yield* session.resume(sessionID)

      expect(requests.at(-1)?.system.map((part) => part.text)).toEqual(["Initial context"])
      expect(systemTexts(requests.at(-1)!)).toContain("Changed context")
    }),
  )

  it.effect("projects reasoning and tool events without executing or continuing tools", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Use tools" }), resume: false })

      requests.length = 0
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.reasoningStart({ id: "reasoning-1" }),
        LLMEvent.reasoningDelta({ id: "reasoning-1", text: "Think" }),
        LLMEvent.reasoningEnd({ id: "reasoning-1" }),
        LLMEvent.toolInputStart({ id: "call-error", name: "write" }),
        LLMEvent.toolInputDelta({ id: "call-error", name: "write", text: '{"path":"README.md"}' }),
        LLMEvent.toolInputEnd({ id: "call-error", name: "write" }),
        LLMEvent.toolCall({ id: "call-error", name: "write", input: { path: "README.md" }, providerExecuted: true }),
        LLMEvent.toolError({ id: "call-error", name: "write", message: "Denied" }),
        LLMEvent.toolResult({ id: "call-error", name: "write", result: { type: "error", value: "Denied" } }),
        LLMEvent.toolCall({
          id: "call-provider",
          name: "web_search",
          input: { query: "hello" },
          providerExecuted: true,
          providerMetadata: { fake: { source: "provider" } },
        }),
        LLMEvent.toolResult({
          id: "call-provider",
          name: "web_search",
          result: {
            type: "content",
            value: [
              { type: "text", text: "Hello" },
              { type: "file", uri: "data:image/png;base64,aGVsbG8=", mime: "image/png", name: "hello.png" },
            ],
          },
          providerExecuted: true,
          providerMetadata: { fake: { source: "provider" } },
        }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "tool-calls",
          usage: {
            inputTokens: 10,
            nonCachedInputTokens: 8,
            outputTokens: 4,
            reasoningTokens: 1,
            cacheReadInputTokens: 2,
          },
        }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(requests[0]?.tools.map((tool) => tool.name)).toEqual(["echo", "defect"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Use tools" },
        {
          type: "assistant",
          finish: "tool-calls",
          tokens: { input: 8, output: 3, reasoning: 1, cache: { read: 2, write: 0 } },
          content: [
            { type: "reasoning", id: "reasoning-1", text: "Think" },
            {
              type: "tool",
              id: "call-error",
              name: "write",
              state: {
                status: "error",
                input: { path: "README.md" },
                error: { type: "unknown", message: "Denied" },
              },
            },
            {
              type: "tool",
              id: "call-provider",
              name: "web_search",
              provider: { executed: true, metadata: { fake: { source: "provider" } } },
              state: {
                status: "completed",
                input: { query: "hello" },
                structured: {},
                content: [
                  { type: "text", text: "Hello" },
                  { type: "file", mime: "image/png", uri: "data:image/png;base64,aGVsbG8=", name: "hello.png" },
                ],
              },
            },
          ],
        },
      ])
    }),
  )

  it.effect("continues with reloaded history after durably settling one local tool call", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo this" }), resume: false })

      requests.length = 0
      authorizations.length = 0
      executions.length = 0
      streamGate = undefined
      streamStarted = undefined
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-echo", name: "echo", input: { text: "hello" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "text-final" }),
          LLMEvent.textDelta({ id: "text-final", text: "Done" }),
          LLMEvent.textEnd({ id: "text-final" }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool"])
      expect(authorizations).toMatchObject([{ sessionID, toolCallID: "call-echo" }])
      expect(executions).toEqual(["hello"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Echo this" },
        {
          type: "assistant",
          finish: "tool-calls",
          content: [
            {
              type: "tool",
              id: "call-echo",
              name: "echo",
              state: {
                status: "completed",
                input: { text: "hello" },
                structured: { text: "hello" },
                content: [{ type: "text", text: "hello" }],
              },
            },
          ],
        },
        { type: "assistant", finish: "stop", content: [{ type: "text", id: "text-final", text: "Done" }] },
      ])
    }),
  )

  it.effect("reloads a model switch before a tool-driven continuation turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo this" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-echo", name: "echo", input: { text: "hello" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      toolExecutionGate = yield* Deferred.make<void>()
      toolExecutionsStarted = yield* Deferred.make<void>()
      toolExecutionsReady = 1
      const run = yield* Effect.forkChild(session.resume(sessionID))
      yield* Deferred.await(toolExecutionsStarted)
      yield* events.publish(SessionEvent.ModelSwitched, {
        sessionID,
        messageID: SessionMessage.ID.create(),
        timestamp: DateTime.makeUnsafe(1),
        model: { id: ModelV2.ID.make("replacement"), providerID: ProviderV2.ID.make("fake") },
      })
      systemBaseline = "Replacement context"
      yield* Deferred.succeed(toolExecutionGate, undefined)
      yield* Fiber.join(run)

      expect(requests.map((request) => request.model)).toEqual([model, replacementModel])
      expect(requests.map((request) => request.system.map((part) => part.text))).toEqual([
        ["Initial context"],
        ["Initial context"],
      ])
      expect(systemTexts(requests[1]!)).toContain("Replacement context")
    }),
  )

  it.effect("restores durable reasoning provider metadata in a second-turn request", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Think first" }), resume: false })

      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.reasoningStart({ id: "reasoning-anthropic" }),
        LLMEvent.reasoningDelta({ id: "reasoning-anthropic", text: "Signed thought" }),
        LLMEvent.reasoningEnd({ id: "reasoning-anthropic", providerMetadata: { anthropic: { signature: "sig_1" } } }),
        LLMEvent.reasoningStart({
          id: "reasoning-openai",
          providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: null } },
        }),
        LLMEvent.reasoningDelta({ id: "reasoning-openai", text: "Encrypted thought" }),
        LLMEvent.reasoningEnd({
          id: "reasoning-openai",
          providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: "encrypted-state" } },
        }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]
      yield* session.resume(sessionID)
      yield* replaySessionProjection(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Think first" },
        {
          type: "assistant",
          content: [
            { type: "reasoning", text: "Signed thought", providerMetadata: { anthropic: { signature: "sig_1" } } },
            {
              type: "reasoning",
              text: "Encrypted thought",
              providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: "encrypted-state" } },
            },
          ],
        },
      ])

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      response = []
      yield* session.resume(sessionID)

      expect(requests[1]?.messages[1]?.content).toEqual([
        { type: "reasoning", text: "Signed thought", providerMetadata: { anthropic: { signature: "sig_1" } } },
        {
          type: "reasoning",
          text: "Encrypted thought",
          providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: "encrypted-state" } },
        },
      ])
    }),
  )

  // One finished step of a tool loop whose thought is signed, then `refused` as the answer to the request behind it.
  const refuseSignedThinking = (refused: Stream.Stream<LLMEvent, LLMError>[]) =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Think first" }), resume: false })
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.reasoningStart({ id: "reasoning-0" }),
        LLMEvent.reasoningDelta({ id: "reasoning-0", text: "Signed thought" }),
        LLMEvent.reasoningEnd({ id: "reasoning-0", providerMetadata: { anthropic: { signature: "sig_1" } } }),
        LLMEvent.reasoningStart({ id: "reasoning-1" }),
        LLMEvent.reasoningEnd({ id: "reasoning-1", providerMetadata: { anthropic: { redactedData: "hidden_1" } } }),
        LLMEvent.reasoningStart({ id: "reasoning-2" }),
        LLMEvent.reasoningEnd({ id: "reasoning-2", providerMetadata: { openai: { itemId: "rs_1" } } }),
        LLMEvent.textStart({ id: "text-0" }),
        LLMEvent.textDelta({ id: "text-0", text: "First answer" }),
        LLMEvent.textEnd({ id: "text-0" }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]
      yield* session.resume(sessionID)
      requests.length = 0
      refusals = refused
      responses = [
        fragmentFixture("text", "text-again", ["Second answer"]).completeEvents,
        fragmentFixture("text", "text-third", ["Third answer"]).completeEvents,
      ]
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      return session
    })
  const thinkingMismatch = (message = "The block is bound to a different conversation") =>
    new LLMError({
      module: "test",
      method: "stream",
      reason: new InvalidRequestReason({ message, classification: "thinking-mismatch" }),
    })
  const signedThoughts = () =>
    requests.map((request) => JSON.stringify(request.messages).match(/sig_1|hidden_1/g) ?? [])

  for (const refusal of [
    { name: "answers", stream: Stream.fail(thinkingMismatch()) },
    {
      name: "says in its stream",
      stream: Stream.make(LLMEvent.providerError({ message: "bound elsewhere", classification: "thinking-mismatch" })),
    },
  ])
    it.effect(`goes on without the signed thoughts once the provider ${refusal.name} that they do not fit`, () =>
      Effect.gen(function* () {
        const session = yield* refuseSignedThinking([refusal.stream])
        yield* session.resume(sessionID)

        expect(signedThoughts()).toEqual([["sig_1", "hidden_1"], []])
        expect(JSON.stringify(requests[1].messages)).toContain("First answer")
        expect(JSON.stringify(requests[1].messages)).toContain("rs_1")
        expect(requests[1].messages.at(-1)?.content).toEqual(requests[0].messages.at(-1)?.content)
        const answered = yield* session.context(sessionID)
        expect(answered).toMatchObject([
          { type: "user", text: "Think first" },
          {
            type: "assistant",
            finish: "stop",
            content: [{ text: "Signed thought" }, {}, {}, { text: "First answer" }],
          },
          { type: "user", text: "Continue" },
          { type: "assistant", finish: "stop", content: [{ type: "text", text: "Second answer" }] },
        ])

        // The next message, also after the history is built anew from its events, does not bring them back.
        yield* replaySessionProjection(sessionID)
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "And again" }), resume: false })
        yield* session.resume(sessionID)
        expect(signedThoughts()).toEqual([["sig_1", "hidden_1"], [], []])
      }),
    )

  // Each message is answered with a thought signed by the word given for it.
  const thinkingSession = (modelID: string) =>
    Effect.gen(function* () {
      yield* setup
      currentModel = Model.make({ id: modelID, provider: "fake", route: OpenAIChat.route })
      const session = yield* SessionV2.Service
      return Effect.fnUntraced(function* (text: string, signature: string) {
        requests.length = 0
        response = [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.reasoningStart({ id: "reasoning-0" }),
          LLMEvent.reasoningDelta({ id: "reasoning-0", text: `Thought ${signature}` }),
          LLMEvent.reasoningEnd({ id: "reasoning-0", providerMetadata: { anthropic: { signature } } }),
          LLMEvent.textStart({ id: "text-0" }),
          LLMEvent.textDelta({ id: "text-0", text: "Done." }),
          LLMEvent.textEnd({ id: "text-0" }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ]
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text }), resume: false })
        yield* session.resume(sessionID)
        expect(requests).toHaveLength(1)
        return {
          tools: requests[0].tools.length > 0,
          signed: requests[0].messages.flatMap((message) =>
            message.content.flatMap((part) =>
              part.type === "reasoning" ? [part.providerMetadata?.anthropic?.signature ?? "unsigned"] : [],
            ),
          ),
        }
      })
    })

  it.effect("leaves out signed thoughts from before the offered tools changed, for a Claude that checks them", () =>
    Effect.gen(function* () {
      const answer = yield* thinkingSession("claude-opus-5-6")
      expect(yield* answer("hi", "sig_1")).toEqual({ tools: false, signed: [] })
      expect(yield* answer("fix the login page", "sig_2")).toEqual({ tools: true, signed: ["unsigned"] })
      expect(yield* answer("fix the start page", "sig_3")).toEqual({ tools: true, signed: ["unsigned", "sig_2"] })

      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        late: Tool.make({
          description: "late",
          input: Schema.Struct({}),
          output: Schema.String,
          execute: () => Effect.succeed("late"),
        }),
      })
      const unsigned = ["unsigned", "unsigned", "unsigned"]
      expect(yield* answer("fix the search page", "sig_4")).toEqual({ tools: true, signed: unsigned })
      // None comes back once a later one was written without it: the provider refuses a gap as well.
      expect(yield* answer("fix the help page", "sig_5")).toEqual({ tools: true, signed: [...unsigned, "sig_4"] })
    }),
  )

  it.effect("offers a social message the tools of the work before it while a signed thought holds behind them", () =>
    Effect.gen(function* () {
      const answer = yield* thinkingSession("claude-opus-5-6")
      yield* answer("fix the login page", "sig_1")
      const tools = requests[0].tools
      expect(yield* answer("thanks", "sig_2")).toEqual({ tools: true, signed: ["sig_1"] })
      expect(requests[0].tools).toEqual(tools)
      expect(requests[0].toolChoice).toBeUndefined()
      expect(yield* answer("fix the start page", "sig_3")).toEqual({ tools: true, signed: ["sig_1", "sig_2"] })
    }),
  )

  it.effect("sends every signed thought to a Claude that does not check what stood in front of it", () =>
    Effect.gen(function* () {
      const answer = yield* thinkingSession("claude-opus-5")
      yield* answer("fix the login page", "sig_1")
      expect(yield* answer("thanks", "sig_2")).toEqual({ tools: false, signed: ["sig_1"] })
      expect(yield* answer("fix the start page", "sig_3")).toEqual({ tools: true, signed: ["sig_1", "sig_2"] })
    }),
  )

  it.effect("sends a step without the signed thoughts once, and then says what the provider said", () =>
    Effect.gen(function* () {
      const failure = thinkingMismatch("Still refused")
      const session = yield* refuseSignedThinking([Stream.fail(thinkingMismatch()), Stream.fail(failure)])

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBe(failure)
      expect(signedThoughts()).toEqual([["sig_1", "hidden_1"], []])
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({
        type: "assistant",
        finish: "error",
        error: { message: "Still refused" },
      })
    }),
  )

  it.effect("keeps the signed thoughts when the provider refuses a request for another reason", () =>
    Effect.gen(function* () {
      const failure = new LLMError({
        module: "test",
        method: "stream",
        reason: new InvalidRequestReason({ message: "Invalid `signature` in `thinking` block" }),
      })
      const session = yield* refuseSignedThinking([Stream.fail(failure)])

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBe(failure)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "And again" }), resume: false })
      yield* session.resume(sessionID)
      expect(signedThoughts()).toEqual([
        ["sig_1", "hidden_1"],
        ["sig_1", "hidden_1"],
      ])
    }),
  )

  it.effect("replays durable provider-executed tool results inline in a second-turn request", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Search first" }), resume: false })

      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({
          id: "hosted-search",
          name: "web_search",
          input: { query: "Effect" },
          providerExecuted: true,
          providerMetadata: { openai: { itemId: "hosted-search" } },
        }),
        LLMEvent.toolResult({
          id: "hosted-search",
          name: "web_search",
          result: { type: "json", value: [{ title: "Effect" }] },
          providerExecuted: true,
          providerMetadata: { anthropic: { blockType: "web_search_tool_result" } },
        }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]
      yield* session.resume(sessionID)
      yield* replaySessionProjection(sessionID)

      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Continue" }), resume: false })
      response = []
      yield* session.resume(sessionID)

      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "user"])
      expect(requests[1]?.messages[1]?.content).toMatchObject([
        {
          type: "tool-call",
          id: "hosted-search",
          name: "web_search",
          input: { query: "Effect" },
          providerExecuted: true,
          providerMetadata: { openai: { itemId: "hosted-search" } },
        },
        {
          type: "tool-result",
          id: "hosted-search",
          name: "web_search",
          result: { type: "json", value: [{ title: "Effect" }] },
          providerExecuted: true,
          providerMetadata: { anthropic: { blockType: "web_search_tool_result" } },
        },
      ])
    }),
  )

  it.effect("starts recorded local tools eagerly and awaits settlement before continuing", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo five times" }), resume: false })

      requests.length = 0
      executions.length = 0
      toolExecutionGate = yield* Deferred.make<void>()
      toolExecutionsStarted = yield* Deferred.make<void>()
      const providerGate = yield* Deferred.make<void>()
      response = []
      responses = undefined
      const initial = Stream.fromIterable([
        LLMEvent.stepStart({ index: 0 }),
        ...Array.from({ length: 5 }, (_, index) =>
          LLMEvent.toolCall({ id: `call-echo-${index}`, name: "echo", input: { text: `${index}` } }),
        ),
      ])
      const final = Stream.fromIterable([
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ])
      streamGate = undefined
      responseStream = Stream.concat(
        initial,
        Stream.fromEffect(Deferred.await(providerGate)).pipe(Stream.flatMap(() => final)),
      )

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(toolExecutionsStarted)

      expect(executions).toHaveLength(5)
      expect(maxActiveToolExecutions).toBe(5)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Echo five times" },
        {
          type: "assistant",
          content: Array.from({ length: 5 }, (_, index) => ({
            type: "tool",
            id: `call-echo-${index}`,
            state: { status: "running", input: { text: `${index}` } },
          })),
        },
      ])

      yield* Deferred.succeed(providerGate, undefined)
      yield* Effect.yieldNow
      expect(requests).toHaveLength(1)

      yield* Deferred.succeed(toolExecutionGate, undefined)
      yield* Fiber.join(run)
      toolExecutionGate = undefined
      toolExecutionsStarted = undefined

      expect(executions).toHaveLength(5)
      expect(maxActiveToolExecutions).toBe(5)
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("settles repeated provider-local tool call IDs against their owning assistant messages", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Echo twice" }), resume: false })

      requests.length = 0
      executions.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "tool_0", name: "echo", input: { text: "first" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "tool_0", name: "echo", input: { text: "second" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [],
      ]

      yield* session.resume(sessionID)

      expect(executions).toEqual(["first", "second"])
      expect(requests).toHaveLength(3)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Echo twice" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "tool_0",
              state: { status: "completed", structured: { text: "first" }, content: [{ type: "text", text: "first" }] },
            },
          ],
        },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "tool_0",
              state: {
                status: "completed",
                structured: { text: "second" },
                content: [{ type: "text", text: "second" }],
              },
            },
          ],
        },
      ])

      yield* replaySessionProjection(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Echo twice" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "tool_0",
              state: { status: "completed", structured: { text: "first" }, content: [{ type: "text", text: "first" }] },
            },
          ],
        },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "tool_0",
              state: {
                status: "completed",
                structured: { text: "second" },
                content: [{ type: "text", text: "second" }],
              },
            },
          ],
        },
      ])
    }),
  )

  it.effect("joins concurrent resume calls into one active provider run", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Run once" }), resume: false })

      requests.length = 0
      responses = undefined
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "text-once" }),
        LLMEvent.textDelta({ id: "text-once", text: "Once" }),
        LLMEvent.textEnd({ id: "text-once" }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      const second = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Effect.yieldNow

      expect(requests).toHaveLength(1)
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Run once" },
        { type: "assistant", finish: "stop", content: [{ type: "text", id: "text-once", text: "Once" }] },
      ])
    }),
  )

  it.effect("waits for an active drain to settle and returns at once when the session is idle", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "text-wait" }),
        LLMEvent.textDelta({ id: "text-wait", text: "Waited" }),
        LLMEvent.textEnd({ id: "text-wait" }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]

      // Idle: wait starts nothing.
      yield* session.wait(sessionID)
      expect(requests).toHaveLength(0)

      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Run while waiting" }) })
      yield* Deferred.await(streamStarted)
      const waiting = yield* session.wait(sessionID).pipe(Effect.forkChild)
      yield* Effect.yieldNow
      expect(waiting.pollUnsafe()).toBeUndefined()

      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(waiting)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Run while waiting" },
        { type: "assistant", finish: "stop", content: [{ type: "text", id: "text-wait", text: "Waited" }] },
      ])
      expect(yield* session.active).toEqual(new Set())
      expect(yield* session.wait(SessionV2.ID.make("ses_runner_missing")).pipe(Effect.flip)).toMatchObject({
        _tag: "Session.NotFoundError",
      })
    }),
  )

  it.effect("steers an active provider turn with newly recorded prompts", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Change direction" }) })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined
      streamStarted = undefined
      yield* Effect.yieldNow

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0]!)).toEqual(["Start working"])
      expect(userTexts(requests[1]!)).toEqual(["Start working", "Change direction"])
      expect((yield* session.context(sessionID)).map((message) => message.type)).toEqual([
        "user",
        "assistant",
        "user",
        "assistant",
      ])
    }),
  )

  it.effect("promotes queued input after continuation ends", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-echo", name: "echo", input: { text: "hello" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Wait until continuation ends" }),
        delivery: "queue",
      })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(3)
      expect(userTexts(requests[0]!)).toEqual(["Start working"])
      expect(userTexts(requests[1]!)).toEqual(["Start working"])
      expect(userTexts(requests[2]!)).toEqual(["Start working", "Wait until continuation ends"])
    }),
  )

  it.effect("preserves durable queued input for a later wake after interruption", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const { db } = yield* Database.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Interrupt current work" }), resume: false })

      requests.length = 0
      responses = [
        [],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Run after interrupt" }),
        delivery: "queue",
      })
      yield* session.interrupt(sessionID)
      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      expect(requests).toHaveLength(1)
      expect(yield* SessionInput.hasPending(db, sessionID, "queue")).toBe(true)
      const resumed = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (requests.length < 2) yield* Effect.yieldNow
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(resumed)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0]!)).toEqual(["Interrupt current work"])
      expect(userTexts(requests[1]!)).toEqual(["Interrupt current work", "Run after interrupt"])
    }),
  )

  it.effect("preserves durable steering input for a later resume after interruption", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const { db } = yield* Database.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Interrupt current work" }), resume: false })

      requests.length = 0
      responses = [
        [],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Steer after interrupt" }),
      })
      yield* session.interrupt(sessionID)
      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      expect(requests).toHaveLength(1)
      expect(yield* SessionInput.hasPending(db, sessionID, "steer")).toBe(true)

      const resumed = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (requests.length < 2) yield* Effect.yieldNow
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(resumed)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0]!)).toEqual(["Interrupt current work"])
      expect(userTexts(requests[1]!)).toEqual(["Interrupt current work", "Steer after interrupt"])
    }),
  )

  it.effect("promotes queued inputs one at a time in FIFO order", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Queue first" }), delivery: "queue" })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Queue second" }), delivery: "queue" })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(3)
      expect(userTexts(requests[0]!)).toEqual(["Start working"])
      expect(userTexts(requests[1]!)).toEqual(["Start working", "Queue first"])
      expect(userTexts(requests[2]!)).toEqual(["Start working", "Queue first", "Queue second"])
    }),
  )

  it.effect("promotes queued input after steering continuation ends", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start steering" }), resume: false })
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Queue for later" }),
        delivery: "queue",
        resume: false,
      })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[0]!)).toEqual(["Start steering"])
      expect(userTexts(requests[1]!)).toEqual(["Start steering", "Queue for later"])
    }),
  )

  it.effect("promotes steers before the next queued input", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      const firstGate = yield* Deferred.make<void>()
      const secondGate = yield* Deferred.make<void>()
      streamGate = firstGate

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (requests.length < 1) yield* Effect.yieldNow
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Queue first" }), delivery: "queue" })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Queue second" }), delivery: "queue" })
      streamGate = secondGate
      yield* Deferred.succeed(firstGate, undefined)
      while (requests.length < 2) yield* Effect.yieldNow
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Steer before next queued input" }) })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Also steer before next queued input" }) })
      yield* Deferred.succeed(secondGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined

      expect(requests).toHaveLength(4)
      expect(userTexts(requests[0]!)).toEqual(["Start working"])
      expect(userTexts(requests[1]!)).toEqual(["Start working", "Queue first"])
      expect(userTexts(requests[2]!)).toEqual([
        "Start working",
        "Queue first",
        "Steer before next queued input",
        "Also steer before next queued input",
      ])
      expect(userTexts(requests[3]!)).toEqual([
        "Start working",
        "Queue first",
        "Steer before next queued input",
        "Also steer before next queued input",
        "Queue second",
      ])
    }),
  )

  it.effect("coalesces multiple active steering prompts into one continuation turn", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "First steer" }) })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Second steer" }) })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined
      streamStarted = undefined
      yield* Effect.yieldNow

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[1]!)).toEqual(["Start working", "First steer", "Second steer"])
      yield* (yield* SessionExecution.Service).wake(sessionID)
      yield* Effect.yieldNow
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("runs steering input accepted while the active provider turn fails", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })

      requests.length = 0
      responses = undefined
      response = []
      streamFailure = providerUnavailable()
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Recover with this" }) })
      yield* Deferred.succeed(streamGate, undefined)
      expect(yield* Fiber.join(first).pipe(Effect.flip)).toBe(streamFailure)

      streamFailure = undefined
      streamGate = undefined
      streamStarted = undefined
      yield* Effect.yieldNow

      expect(requests).toHaveLength(2)
      expect(userTexts(requests[1]!)).toEqual(["Start working", "Recover with this"])
    }),
  )

  it.effect("durably fails local tools left running by a prior process before continuing", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Recover interrupted tool" }), resume: false })
      yield* SessionInput.promoteSteers((yield* Database.Service).db, events, sessionID, Number.MAX_SAFE_INTEGER)
      const assistantMessageID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Step.Started, {
        sessionID,
        assistantMessageID,
        timestamp: yield* DateTime.now,
        agent: "build",
        model: { id: ModelV2.ID.make("fake-model"), providerID: ProviderV2.ID.make("fake") },
      })
      yield* events.publish(SessionEvent.Tool.Input.Started, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-interrupted",
        name: "echo",
      })
      yield* events.publish(SessionEvent.Tool.Input.Ended, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-interrupted",
        text: '{"text":"stale"}',
      })
      yield* events.publish(SessionEvent.Tool.Called, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-interrupted",
        tool: "echo",
        input: { text: "stale" },
        provider: { executed: false },
      })
      requests.length = 0
      response = []
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(requests[0]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Recover interrupted tool" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-interrupted",
              state: { status: "error", error: { type: "unknown", message: "Tool execution interrupted" } },
            },
          ],
        },
      ])
    }),
  )

  it.effect("durably fails hosted tools left running by a prior process before continuing inline", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Recover interrupted hosted tool" }),
        resume: false,
      })
      yield* SessionInput.promoteSteers((yield* Database.Service).db, events, sessionID, Number.MAX_SAFE_INTEGER)
      const assistantMessageID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Step.Started, {
        sessionID,
        assistantMessageID,
        timestamp: yield* DateTime.now,
        agent: "build",
        model: { id: ModelV2.ID.make("fake-model"), providerID: ProviderV2.ID.make("fake") },
      })
      yield* events.publish(SessionEvent.Tool.Input.Started, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-hosted-interrupted",
        name: "web_search",
      })
      yield* events.publish(SessionEvent.Tool.Input.Ended, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-hosted-interrupted",
        text: '{"query":"stale"}',
      })
      yield* events.publish(SessionEvent.Tool.Called, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-hosted-interrupted",
        tool: "web_search",
        input: { query: "stale" },
        provider: { executed: true, metadata: { openai: { itemId: "call-hosted-interrupted" } } },
      })
      requests.length = 0
      response = []
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(requests[0]?.messages.map((message) => message.role)).toEqual(["user", "assistant"])
      expect(requests[0]?.messages[1]?.content).toMatchObject([
        {
          type: "tool-call",
          id: "call-hosted-interrupted",
          providerExecuted: true,
          providerMetadata: { openai: { itemId: "call-hosted-interrupted" } },
        },
        { type: "tool-result", id: "call-hosted-interrupted", providerExecuted: true, result: { type: "error" } },
      ])
    }),
  )

  it.effect("durably fails pending tool input left by a prior process before continuing", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Recover interrupted tool input" }),
        resume: false,
      })
      yield* SessionInput.promoteSteers((yield* Database.Service).db, events, sessionID, Number.MAX_SAFE_INTEGER)
      const assistantMessageID = SessionMessage.ID.create()
      yield* events.publish(SessionEvent.Step.Started, {
        sessionID,
        assistantMessageID,
        timestamp: yield* DateTime.now,
        agent: "build",
        model: { id: ModelV2.ID.make("fake-model"), providerID: ProviderV2.ID.make("fake") },
      })
      yield* events.publish(SessionEvent.Tool.Input.Started, {
        sessionID,
        timestamp: yield* DateTime.now,
        assistantMessageID,
        callID: "call-pending-interrupted",
        name: "echo",
      })
      requests.length = 0
      response = []
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(requests[0]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Recover interrupted tool input" },
        { type: "assistant", content: [{ type: "tool", id: "call-pending-interrupted", state: { status: "error" } }] },
      ])
    }),
  )

  it.effect("promotes the first queued input when woken while idle", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Wait in queue" }),
        delivery: "queue",
        resume: false,
      })

      requests.length = 0
      yield* (yield* SessionExecution.Service).wake(sessionID)
      yield* Effect.yieldNow

      expect(requests).toHaveLength(1)
      expect(userTexts(requests[0]!)).toEqual(["Wait in queue"])
    }),
  )

  it.effect("retries inbox input after prompt projection rolls back", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      const defect = new Error("fail after prompt promotion")
      let fail = true
      yield* events.project(SessionEvent.Prompted, () => (fail ? Effect.die(defect) : Effect.void))
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Recover promoted input" }), resume: false })

      expect(yield* session.resume(sessionID).pipe(Effect.catchDefect(Effect.succeed))).toBe(defect)
      fail = false
      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]

      yield* (yield* SessionExecution.Service).wake(sessionID)
      while (requests.length === 0) yield* Effect.yieldNow

      expect(userTexts(requests[0]!)).toEqual(["Recover promoted input"])
    }),
  )

  it.effect("does not strand a committed promotion when a post-commit listener defects", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* events.listen((event) =>
        event.type === SessionEvent.Prompted.type ? Effect.die("fail after prompt promotion commits") : Effect.void,
      )
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Run committed promotion" }),
        resume: false,
      })

      requests.length = 0
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(userTexts(requests[0]!)).toEqual(["Run committed promotion"])
    }),
  )

  it.effect("runs different sessions concurrently", () =>
    Effect.gen(function* () {
      yield* setup
      yield* insertSession(otherSessionID)
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Run first" }), resume: false })
      yield* session.prompt({ sessionID: otherSessionID, prompt: Prompt.make({ text: "Run second" }), resume: false })

      requests.length = 0
      responses = undefined
      response = []
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      const second = yield* session.resume(otherSessionID).pipe(Effect.forkChild)
      yield* Effect.yieldNow

      expect(requests).toHaveLength(2)
      expect(requests.map((request) => request.providerOptions?.openai?.promptCacheKey)).toEqual([
        sessionID,
        otherSessionID,
      ])
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      streamGate = undefined
      streamStarted = undefined
    }),
  )

  it.effect("bounds 64-character session prompt cache keys", () =>
    Effect.gen(function* () {
      yield* setup
      const longSessionID = SessionV2.ID.make(`ses_${"a".repeat(64)}`)
      const otherLongSessionID = SessionV2.ID.make(`ses_${"b".repeat(64)}`)
      yield* insertSession(longSessionID)
      yield* insertSession(otherLongSessionID)
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID: longSessionID,
        prompt: Prompt.make({ text: "Run long session" }),
        resume: false,
      })
      yield* session.prompt({
        sessionID: otherLongSessionID,
        prompt: Prompt.make({ text: "Run other long session" }),
        resume: false,
      })

      requests.length = 0
      yield* session.resume(longSessionID)
      yield* session.resume(otherLongSessionID)

      const keys = requests.map((request) => request.providerOptions?.openai?.promptCacheKey)
      expect(keys).toEqual([longSessionID.slice(4), otherLongSessionID.slice(4)])
      expect(keys.every((key) => typeof key === "string" && key.length === 64)).toBe(true)
      expect(keys[0]).not.toBe(keys[1])
    }),
  )

  it.effect("fans out one failed run and allows a later retry", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Retry after failure" }), resume: false })

      requests.length = 0
      responses = undefined
      response = []
      streamFailure = providerUnavailable()
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      const second = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Effect.yieldNow

      expect(requests).toHaveLength(1)
      yield* Deferred.succeed(streamGate, undefined)
      const [firstExit, secondExit] = yield* Effect.all([Fiber.await(first), Fiber.await(second)])
      expect(secondExit).toEqual(firstExit)

      streamFailure = undefined
      streamGate = undefined
      streamStarted = undefined
      yield* session.resume(sessionID)
      expect(requests).toHaveLength(2)
    }),
  )

  it.effect("durably settles local tool failures before continuing", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Call missing" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-missing", name: "missing", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "text-after-error" }),
          LLMEvent.textDelta({ id: "text-after-error", text: "Recovered" }),
          LLMEvent.textEnd({ id: "text-after-error" }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = undefined
      streamStarted = undefined

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Call missing" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-missing",
              state: { status: "error", error: { message: "Unknown tool: missing" } },
            },
          ],
        },
        { type: "assistant", finish: "stop", content: [{ type: "text", id: "text-after-error", text: "Recovered" }] },
      ])
    }),
  )

  it.effect("returns unexpected local tool defects to the model and continues", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Call defect" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-defect", name: "defect", input: {} }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "text-after-defect" }),
          LLMEvent.textDelta({ id: "text-after-defect", text: "Recovered" }),
          LLMEvent.textEnd({ id: "text-after-defect" }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(requests[1]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Call defect" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-defect",
              state: {
                status: "error",
                error: { type: "unknown", message: "Tool execution failed: unexpected tool defect" },
              },
            },
          ],
        },
        { type: "assistant", finish: "stop", content: [{ type: "text", text: "Recovered" }] },
      ])
    }),
  )

  it.effect("interrupts runner continuation when a question is dismissed", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const registry = yield* ToolRegistry.Service
      const questions = yield* QuestionV2.Service
      yield* registry.register({
        question: Tool.make({
          description: "Ask the user",
          input: Schema.Struct({}),
          output: Schema.Struct({}),
          execute: (_, context) =>
            questions.ask({ sessionID: context.sessionID, questions: [] }).pipe(Effect.as({}), Effect.orDie),
        }),
      })
      currentModel = SessionRunnerModel.withPricing(
        Model.make({ id: "priced-model", provider: "fake", route: OpenAIChat.route }),
        [{ input: 2, output: 10, cache: { read: 0, write: 0 } }],
      )
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Ask then stop" }), resume: false })

      requests.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-question", name: "question", input: {} }),
          LLMEvent.stepFinish({
            index: 0,
            reason: "tool-calls",
            usage: { inputTokens: 40_000, outputTokens: 1_000 },
          }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [],
      ]

      const run = yield* session.resume(sessionID).pipe(Effect.exit, Effect.forkChild)
      let pending = yield* questions.list()
      while (pending.length === 0) {
        yield* Effect.yieldNow
        pending = yield* questions.list()
      }
      yield* questions.reject(pending[0]!.id)
      const exit = yield* Fiber.join(run)

      expect(exit._tag).toBe("Failure")
      if (exit._tag === "Failure") expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true)
      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Ask then stop" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-question",
              state: { status: "error", error: { type: "unknown", message: "Tool execution interrupted" } },
            },
          ],
        },
      ])
      // The provider billed the step before the user dismissed the question.
      expect((yield* session.get(sessionID)).cost).toBeCloseTo(0.09)
    }),
  )

  it.effect("awaits started local tools before surfacing provider stream failure", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Settle before failing" }), resume: false })
      const failure = providerUnavailable()
      toolExecutionGate = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-before-failure", name: "echo", input: { text: "settle" } }),
        ]),
        Stream.fail(failure),
      )

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (executions.length === 0) yield* Effect.yieldNow
      yield* Effect.yieldNow
      yield* Deferred.succeed(toolExecutionGate, undefined)
      expect(yield* Fiber.join(run).pipe(Effect.flip)).toBe(failure)
      toolExecutionGate = undefined

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Settle before failing" },
        {
          type: "assistant",
          content: [
            { type: "tool", id: "call-before-failure", state: { status: "completed", structured: { text: "settle" } } },
          ],
        },
      ])
    }),
  )

  it.effect("durably fails blocked local tools when a provider turn is interrupted", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Interrupt blocked tool" }), resume: false })
      executions.length = 0
      toolExecutionGate = yield* Deferred.make<void>()
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-before-interrupt", name: "echo", input: { text: "blocked" } }),
        ]),
        Stream.never,
      )

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      while (executions.length === 0) yield* Effect.yieldNow
      yield* session.interrupt(sessionID)
      toolExecutionGate = undefined

      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      yield* session.interrupt(sessionID)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Interrupt blocked tool" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-before-interrupt",
              state: { status: "error", error: { type: "unknown", message: "Tool execution interrupted" } },
            },
          ],
        },
      ])

      yield* replaySessionProjection(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Interrupt blocked tool" },
        { type: "assistant", content: [{ type: "tool", id: "call-before-interrupt", state: { status: "error" } }] },
      ])
      requests.length = 0
      responseStream = undefined
      response = []
      yield* session.resume(sessionID)
      expect(requests[0]?.messages.map((message) => message.role)).toEqual(["user", "assistant", "tool"])
    }),
  )

  it.effect("interrupts a blocked provider turn without local tool execution", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Interrupt provider" }), resume: false })
      requests.length = 0
      response = []
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.interrupt(sessionID)
      const exit = yield* Fiber.await(run)
      streamGate = undefined
      streamStarted = undefined

      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBeTrue()
      expect(requests).toHaveLength(1)
      yield* session.interrupt(sessionID)
    }),
  )

  it.effect("durably fails blocked local tools when interrupted while awaiting settlement", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Interrupt tool settlement" }), resume: false })
      executions.length = 0
      toolExecutionGate = yield* Deferred.make<void>()
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "call-await-interrupt", name: "echo", input: { text: "blocked" } }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ]

      const runner = yield* SessionRunner.Service
      const run = yield* runner.run({ sessionID, force: true }).pipe(Effect.forkChild)
      while (executions.length === 0) yield* Effect.yieldNow
      yield* Fiber.interrupt(run)
      toolExecutionGate = undefined

      expect(yield* Fiber.await(run)).toMatchObject({ _tag: "Failure" })
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Interrupt tool settlement" },
        {
          type: "assistant",
          content: [
            {
              type: "tool",
              id: "call-await-interrupt",
              state: { status: "error", error: { type: "unknown", message: "Tool execution interrupted" } },
            },
          ],
        },
      ])
    }),
  )

  it.effect("forces a text response on an agent's configured final step", () =>
    Effect.gen(function* () {
      yield* setup
      const agents = yield* AgentV2.Service
      yield* agents.transform((editor) =>
        editor.update(AgentV2.ID.make("build"), (agent) => {
          agent.steps = 2
        }),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Finish at the limit" }), resume: false })

      requests.length = 0
      executions.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-terminal", name: "echo", input: { text: "done" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-forbidden", name: "echo", input: { text: "forbidden" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(requests[0]?.toolChoice).toBeUndefined()
      expect(requests[1]?.toolChoice).toMatchObject({ type: "none" })
      expect(requests[1]?.tools).toEqual([])
      // What each provider is sent, lowered before anything is compared: a matcher is written into what it matched.
      const sent = <Body>(route: { model: (input: { id: string }) => Model }) =>
        LLMClient.prepare<Body>(LLMRequest.update(requests[1]!, { model: route.model({ id: "wire" }) }))
      const endpoint = { endpoint: { baseURL: "https://provider.test/v1" }, auth: Auth.none }
      const anthropic = yield* sent<AnthropicMessages.AnthropicMessagesBody>(AnthropicMessages.route.with(endpoint))
      const openai = yield* sent<OpenAIResponses.OpenAIResponsesBody>(OpenAIResponses.route.with(endpoint))
      const bedrock = yield* sent<BedrockConverse.BedrockConverseBody>(BedrockConverse.route.with(endpoint))
      const words = expect.stringContaining("MAXIMUM STEPS REACHED")
      expect(requests[1]?.messages.at(-1)).toMatchObject({ role: "user", content: [{ type: "text", text: words }] })
      // The result right behind its call, then the instruction. The cache point before it stands on the last step's
      // result, so the steps before stay readable.
      expect(anthropic.body.messages.map((message) => message.role)).toEqual(["user", "assistant", "user", "user"])
      expect(anthropic.body.messages.slice(1)).toMatchObject([
        { content: [{ type: "tool_use", id: "call-terminal" }] },
        { content: [{ type: "tool_result", tool_use_id: "call-terminal", cache_control: { type: "ephemeral" } }] },
        { content: [{ type: "text", text: words, cache_control: { type: "ephemeral" } }] },
      ])
      expect(openai.body.input.slice(-3)).toMatchObject([
        { type: "function_call", call_id: "call-terminal" },
        { type: "function_call_output", call_id: "call-terminal" },
        { role: "user", content: [{ type: "input_text", text: words }] },
      ])
      // Converse wants the two sides to take turns, and a tool result is the user's side.
      expect(bedrock.body.messages.map((message) => message.role)).toEqual(["user", "assistant", "user"])
      expect(JSON.stringify(bedrock.body.messages.at(-1))).toContain("MAXIMUM STEPS REACHED")
      expect(executions).toEqual(["done"])
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Finish at the limit" },
        { type: "assistant", content: [{ type: "tool", id: "call-terminal", state: { status: "completed" } }] },
        { type: "assistant", content: [{ type: "tool", id: "call-forbidden", state: { status: "error" } }] },
      ])
    }),
  )

  it.effect("resets the configured step allowance when steering input promotes", () =>
    Effect.gen(function* () {
      yield* setup
      const agents = yield* AgentV2.Service
      yield* agents.transform((editor) =>
        editor.update(AgentV2.ID.make("build"), (agent) => {
          agent.steps = 2
        }),
      )
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start work" }), resume: false })

      requests.length = 0
      executions.length = 0
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-before-steer", name: "echo", input: { text: "before" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-after-steer", name: "echo", input: { text: "after" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
          LLMEvent.finish({ reason: "tool-calls" }),
        ],
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.stepFinish({ index: 0, reason: "stop" }),
          LLMEvent.finish({ reason: "stop" }),
        ],
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const run = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Change direction" }) })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(run)
      streamGate = undefined
      streamStarted = undefined

      expect(requests).toHaveLength(3)
      expect(requests[1]?.toolChoice).toBeUndefined()
      expect(requests[1]?.tools).not.toEqual([])
      expect(requests[2]?.toolChoice).toMatchObject({ type: "none" })
      expect(executions).toEqual(["before", "after"])
    }),
  )

  it.effect("projects provider errors as terminal assistant step failures", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail durably" }), resume: false })

      requests.length = 0
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [LLMEvent.stepStart({ index: 0 }), LLMEvent.providerError({ message: "Provider unavailable" })]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail durably" },
        { type: "assistant", finish: "error", error: { type: "unknown", message: "Provider unavailable" } },
      ])
    }),
  )

  it.effect("projects provider errors emitted before assistant step start", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail before step" }), resume: false })

      requests.length = 0
      response = [LLMEvent.providerError({ message: "Provider unavailable" })]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail before step" },
        { type: "assistant", finish: "error", error: { type: "unknown", message: "Provider unavailable" } },
      ])
    }),
  )

  it.effect("does not recover context overflow after durable assistant output", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail after output" }), resume: false })

      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "text-partial" }),
        LLMEvent.textDelta({ id: "text-partial", text: "Partial" }),
        LLMEvent.textEnd({ id: "text-partial" }),
        LLMEvent.providerError({ message: "prompt too long", classification: "context-overflow" }),
      ]
      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail after output" },
        {
          type: "assistant",
          finish: "error",
          error: { message: "prompt too long" },
          content: [{ type: "text", text: "Partial" }],
        },
      ])
    }),
  )

  it.effect("replays typed free-model limits and clears only the resumed assistant error", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const events = yield* EventV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Stop at quota" }), resume: false })
      const reason = new FreeModelsLimitReason({
        limit: {
          type: "free_models_limit",
          code: "VECTOR_FREE_MODELS_LIMIT",
          reason: "user_daily",
          resetAt: 1900000000000,
          message: "You've run out of free tokens for today.",
        },
      })
      const failure = new LLMError({ module: "test", method: "stream", reason })
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.textStart({ id: "quota-partial" }),
          LLMEvent.textDelta({ id: "quota-partial", text: "Partial output" }),
        ]),
        Stream.fail(failure),
      )
      requests.length = 0
      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBe(failure)
      expect(requests).toHaveLength(1)
      yield* replaySessionProjection(sessionID)
      const messages = yield* session.context(sessionID)
      expect(messages).toMatchObject([
        { type: "user", text: "Stop at quota" },
        {
          type: "assistant",
          finish: "error",
          error: reason.limit,
          content: [{ type: "text", text: "Partial output" }],
        },
      ])
      const assistant = messages.find((message) => message.type === "assistant")!
      yield* events.publish(SessionEvent.Step.Resumed, {
        sessionID,
        assistantMessageID: assistant.id,
        timestamp: yield* DateTime.now,
      })
      yield* replaySessionProjection(sessionID)
      const resumed = (yield* session.context(sessionID)).find((message) => message.id === assistant.id)
      expect(resumed?.type === "assistant" && resumed.error).toBeUndefined()
      expect(resumed).toMatchObject({ finish: "error", content: [{ type: "text", text: "Partial output" }] })
    }),
  )

  it.effect("projects raw provider stream failures as terminal assistant step failures", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail raw stream durably" }), resume: false })
      const failure = providerUnavailable()
      responseStream = Stream.fail(failure)

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBe(failure)
      yield* replaySessionProjection(sessionID)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail raw stream durably" },
        { type: "assistant", finish: "error", error: { type: "unknown", message: "Provider unavailable" } },
      ])
    }),
  )

  it.effect("does not continue automatically after a provider error follows a local tool call", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Do not continue failed provider" }),
        resume: false,
      })

      requests.length = 0
      const executionCount = executions.length
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({ id: "call-before-provider-error", name: "echo", input: { text: "settled" } }),
        LLMEvent.providerError({ message: "Provider unavailable" }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(executions.slice(executionCount)).toEqual(["settled"])
    }),
  )

  it.effect("durably fails a hosted tool when its provider errors before returning a result", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail hosted tool durably" }), resume: false })

      requests.length = 0
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({
          id: "call-hosted-provider-error",
          name: "web_search",
          input: { query: "effect" },
          providerExecuted: true,
        }),
        LLMEvent.providerError({ message: "Provider unavailable" }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail hosted tool durably" },
        {
          type: "assistant",
          content: [{ type: "tool", id: "call-hosted-provider-error", state: { status: "error" } }],
        },
      ])
    }),
  )

  it.effect("durably fails a hosted tool left unresolved at normal provider EOF", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Fail hosted tool at EOF" }), resume: false })
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolCall({
          id: "call-hosted-eof",
          name: "web_search",
          input: { query: "effect" },
          providerExecuted: true,
        }),
      ]

      yield* session.resume(sessionID)
      yield* replaySessionProjection(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail hosted tool at EOF" },
        { type: "assistant", content: [{ type: "tool", id: "call-hosted-eof", state: { status: "error" } }] },
      ])
    }),
  )

  it.effect("durably fails a hosted tool left unresolved by a raw provider stream failure", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Fail hosted tool on raw failure" }),
        resume: false,
      })
      const failure = providerUnavailable()
      responseStream = Stream.concat(
        Stream.fromIterable([
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({
            id: "call-hosted-raw-failure",
            name: "web_search",
            input: { query: "effect" },
            providerExecuted: true,
          }),
        ]),
        Stream.fail(failure),
      )

      expect(yield* session.resume(sessionID).pipe(Effect.flip)).toBe(failure)
      yield* replaySessionProjection(sessionID)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Fail hosted tool on raw failure" },
        {
          type: "assistant",
          finish: "error",
          error: { type: "unknown", message: "Provider unavailable" },
          content: [{ type: "tool", id: "call-hosted-raw-failure", state: { status: "error" } }],
        },
      ])
    }),
  )

  it.effect("keeps interleaved assistant text blocks separate", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Two blocks" }), resume: false })

      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "text-1" }),
        LLMEvent.textStart({ id: "text-2" }),
        LLMEvent.textDelta({ id: "text-1", text: "First" }),
        LLMEvent.textDelta({ id: "text-2", text: "Second" }),
        LLMEvent.textEnd({ id: "text-1" }),
        LLMEvent.textEnd({ id: "text-2" }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ]

      yield* session.resume(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Two blocks" },
        {
          type: "assistant",
          content: [
            { type: "text", id: "text-1", text: "First" },
            { type: "text", id: "text-2", text: "Second" },
          ],
        },
      ])
    }),
  )

  for (const kind of fragmentKinds) {
    it.effect(`broadcasts provider ${kind} deltas without storing projection rewrites`, () =>
      verifyEphemeralDeltas(kind),
    )

    it.effect(`durably closes partial ${kind} when the provider stream fails`, () => verifyPartialFlushOnFailure(kind))

    it.effect(`durably closes partial ${kind} when the provider stream is interrupted`, () =>
      verifyPartialFlushOnInterruption(kind),
    )
  }

  it.effect("rejects duplicate streamed text starts", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [LLMEvent.textStart({ id: "text-1" }), LLMEvent.textStart({ id: "text-1" })]

      expect(yield* session.resume(sessionID).pipe(Effect.catchDefect(Effect.succeed))).toBe(
        "Duplicate text start: text-1",
      )
    }),
  )

  it.effect("transitions streamed raw tool input to parsed called input", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Call provider tool" }), resume: false })

      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolInputStart({ id: "call-parsed", name: "web_search" }),
        LLMEvent.toolInputDelta({ id: "call-parsed", name: "web_search", text: '{"query":"hello"}' }),
        LLMEvent.toolInputEnd({ id: "call-parsed", name: "web_search" }),
        LLMEvent.toolCall({ id: "call-parsed", name: "web_search", input: { query: "hello" }, providerExecuted: true }),
      ]

      yield* session.resume(sessionID)

      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Call provider tool" },
        {
          type: "assistant",
          content: [{ type: "tool", id: "call-parsed", state: { status: "error", input: { query: "hello" } } }],
        },
      ])
    }),
  )

  // $2 per million input tokens and $10 per million output tokens, with no cache-read price.
  const pricedModel = () =>
    SessionRunnerModel.withPricing(Model.make({ id: "priced-model", provider: "fake", route: OpenAIChat.route }), [
      { input: 2, output: 10, cache: { read: 0, write: 0 } },
    ])
  const pricedTurn = (input: { call?: string; inputTokens: number; outputTokens: number }) => [
    LLMEvent.stepStart({ index: 0 }),
    ...(input.call ? [LLMEvent.toolCall({ id: `call-${input.call}`, name: "echo", input: { text: input.call } })] : []),
    LLMEvent.stepFinish({
      index: 0,
      reason: input.call ? "tool-calls" : "stop",
      usage: {
        inputTokens: input.inputTokens,
        nonCachedInputTokens: input.inputTokens,
        outputTokens: input.outputTokens,
      },
    }),
    LLMEvent.finish({ reason: input.call ? "tool-calls" : "stop" }),
  ]

  const toolTurn = (id: string, name: string, input: Record<string, unknown>) => [
    LLMEvent.stepStart({ index: 0 }),
    LLMEvent.toolCall({ id, name, input }),
    LLMEvent.stepFinish({ index: 0, reason: "tool-calls", usage: { inputTokens: 1, outputTokens: 1 } }),
    LLMEvent.finish({ reason: "tool-calls" }),
  ]

  it.effect("pauses repeated errored V2 calls before another provider request", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Repeat this tool" }), resume: false })
      executions.length = 0
      responses = [
        ...[1, 2, 3, 4].map((index) => toolTurn(`invalid-${index}`, "echo", { text: 17 })),
        pricedTurn({ inputTokens: 1, outputTokens: 1 }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(3)
      expect(executions).toEqual([])
      const snapshot = yield* guard.snapshot(sessionID)
      expect(snapshot).toMatchObject({ steps: 3, stopped: { reason: "loop" } })
      expect(snapshot?.stopped?.message).toBe(
        "Paused a repeating loop: `echo` failed with the same error 3 times in a row.",
      )
      expect((yield* session.context(sessionID)).at(-1)).toMatchObject({
        type: "assistant",
        finish: "error",
        content: [{ type: "tool", state: { status: "error", input: { text: 17 } } }],
      })
    }),
  )

  it.effect("pauses identical successful V2 calls with unchanged results", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Repeat this tool" }), resume: false })
      executions.length = 0
      responses = [
        ...[1, 2, 3, 4].map((index) => toolTurn(`same-${index}`, "echo", { text: "same" })),
        pricedTurn({ inputTokens: 1, outputTokens: 1 }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(3)
      expect(executions).toEqual(["same", "same", "same"])
      expect(yield* guard.snapshot(sessionID)).toMatchObject({
        steps: 3,
        stopped: {
          reason: "loop",
          message:
            "Paused a repeating loop: `echo` returned the same result for the same input 3 times, with no new results or file changes in between.",
        },
      })
    }),
  )

  it.effect("keeps useful repeated V2 calls running when the same input returns new results", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      const registry = yield* ToolRegistry.Service
      let progress = 0
      yield* registry.register({
        progress: Tool.make({
          description: "Observe progress",
          input: Schema.Struct({}),
          output: Schema.Struct({ value: Schema.Number }),
          execute: () => Effect.sync(() => ({ value: ++progress })),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Observe ongoing work" }), resume: false })
      responses = [
        toolTurn("repeat-1", "echo", { text: "same" }),
        toolTurn("progress-1", "progress", {}),
        toolTurn("repeat-2", "echo", { text: "same" }),
        toolTurn("progress-2", "progress", {}),
        toolTurn("repeat-3", "echo", { text: "same" }),
        toolTurn("progress-3", "progress", {}),
        pricedTurn({ inputTokens: 1, outputTokens: 1 }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(7)
      expect(progress).toBe(3)
      expect((yield* guard.snapshot(sessionID))?.stopped).toBeUndefined()
    }),
  )

  it.effect("resets a V2 error streak after a successful call", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Recover from tool errors" }), resume: false })
      responses = [
        toolTurn("error-1", "missing", { attempt: 1 }),
        toolTurn("error-2", "missing", { attempt: 2 }),
        toolTurn("success", "echo", { text: "recovered" }),
        toolTurn("error-3", "missing", { attempt: 3 }),
        toolTurn("error-4", "missing", { attempt: 4 }),
        pricedTurn({ inputTokens: 1, outputTokens: 1 }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(6)
      const snapshot = yield* guard.snapshot(sessionID)
      expect(snapshot?.stopped).toBeUndefined()
      expect(snapshot?.loops.get(sessionID)?.errorStreak).toMatchObject({ tool: "missing", count: 2 })
    }),
  )

  it.effect("clears V2 repeat memory when a successful tool changes files", () =>
    Effect.gen(function* () {
      yield* setup
      snapshotVersion = 0
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      const registry = yield* ToolRegistry.Service
      yield* registry.register({
        write: Tool.make({
          description: "Write progress",
          input: Schema.Struct({}),
          output: Schema.Struct({ text: Schema.String }),
          execute: () =>
            Effect.sync(() => {
              snapshotVersion = (snapshotVersion ?? 0) + 1
              return { text: "written" }
            }),
        }),
      })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Write progress three times" }), resume: false })
      responses = [
        ...[1, 2, 3].map((index) => toolTurn(`write-${index}`, "write", {})),
        pricedTurn({ inputTokens: 1, outputTokens: 1 }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(4)
      expect(snapshotVersion).toBe(3)
      const snapshot = yield* guard.snapshot(sessionID)
      expect(snapshot?.stopped).toBeUndefined()
      expect(snapshot?.loops.get(sessionID)?.ring).toHaveLength(1)
      expect((yield* session.context(sessionID)).filter((message) => message.type === "assistant")).toMatchObject([
        { snapshot: { files: ["progress.txt"] } },
        { snapshot: { files: ["progress.txt"] } },
        { snapshot: { files: ["progress.txt"] } },
        { snapshot: { files: [] } },
      ])
    }),
  )

  it.effect("starts fresh V2 loop memory for a later user prompt", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      for (const text of ["Check this work", "Check this work again"]) {
        yield* session.prompt({ sessionID, prompt: Prompt.make({ text }), resume: false })
        responses = [
          toolTurn(`${text}-1`, "echo", { text: "same" }),
          toolTurn(`${text}-2`, "echo", { text: "same" }),
          pricedTurn({ inputTokens: 1, outputTokens: 1 }),
        ]
        yield* session.resume(sessionID)
        const snapshot = yield* guard.snapshot(sessionID)
        expect(snapshot).toMatchObject({ steps: 3 })
        expect(snapshot?.stopped).toBeUndefined()
        expect(snapshot?.loops.get(sessionID)?.ring).toHaveLength(2)
      }
      expect(requests).toHaveLength(6)
    }),
  )

  it.effect("uses V2 call order when eager tools settle in another order", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Recover between failures" }), resume: false })
      executions.length = 0
      toolExecutionGate = yield* Deferred.make<void>()
      const streamed = yield* Deferred.make<void>()
      responseStream = Stream.fromIterable([
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolInputStart({ id: "success", name: "echo" }),
        LLMEvent.toolCall({ id: "error-1", name: "missing", input: { attempt: 1 } }),
        LLMEvent.toolCall({ id: "success", name: "echo", input: { text: "recovered" } }),
        LLMEvent.toolCall({ id: "error-2", name: "missing", input: { attempt: 2 } }),
        LLMEvent.toolCall({ id: "error-3", name: "missing", input: { attempt: 3 } }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls", usage: { inputTokens: 1, outputTokens: 1 } }),
      ]).pipe(Stream.ensuring(Deferred.succeed(streamed, undefined)))
      responses = [pricedTurn({ inputTokens: 1, outputTokens: 1 })]

      const running = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamed)
      yield* Deferred.succeed(toolExecutionGate, undefined)
      yield* Fiber.join(running)

      expect(requests).toHaveLength(2)
      expect(executions).toEqual(["recovered"])
      const snapshot = yield* guard.snapshot(sessionID)
      expect(snapshot?.stopped).toBeUndefined()
      expect(snapshot?.loops.get(sessionID)?.ring.map((call) => call.tool)).toEqual([
        "missing",
        "echo",
        "missing",
        "missing",
      ])
      expect(snapshot?.loops.get(sessionID)?.errorStreak).toMatchObject({ tool: "missing", count: 2 })
    }),
  )

  it.effect("counts a terminal hosted failure alongside settled local V2 calls", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Settle both tool calls" }), resume: false })
      responses = [
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "hosted", name: "web_search", input: { query: "effect" }, providerExecuted: true }),
          LLMEvent.toolCall({ id: "local", name: "echo", input: { text: "settled" } }),
          LLMEvent.stepFinish({ index: 0, reason: "tool-calls", usage: { inputTokens: 1, outputTokens: 1 } }),
        ],
        pricedTurn({ inputTokens: 1, outputTokens: 1 }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      const snapshot = yield* guard.snapshot(sessionID)
      expect(snapshot?.stopped).toBeUndefined()
      expect(snapshot?.loops.get(sessionID)?.ring).toMatchObject([
        { tool: "web_search", input: '{"query":"effect"}', error: "Provider did not return a tool result" },
        { tool: "echo", input: '{"text":"settled"}', output: expect.any(String) },
      ])
    }),
  )

  for (const delivery of ["steer", "queue"] as const) {
    for (const failed of [false, true]) {
      it.effect(
        `resets V2 ${failed ? "errors" : "repeats"} for promoted ${delivery} without renewing the run cap`,
        () =>
          Effect.gen(function* () {
            yield* setup
            currentModel = pricedModel()
            const session = yield* SessionV2.Service
            const guard = yield* SpendGuard.Service
            const registry = yield* ToolRegistry.Service
            let calls = 0
            yield* registry.register({
              recheck: Tool.make({
                description: "Recheck the work",
                input: Schema.Struct({}),
                output: Schema.Struct({ text: Schema.String }),
                execute: () =>
                  Effect.gen(function* () {
                    calls++
                    if (calls === 2)
                      yield* session
                        .prompt({
                          sessionID,
                          prompt: Prompt.make({ text: "Recheck the same work" }),
                          delivery,
                          resume: false,
                        })
                        .pipe(Effect.orDie)
                    if (failed) return yield* Effect.fail(new Tool.Failure({ message: "same failure" }))
                    return { text: "same result" }
                  }),
              }),
            })
            yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Check this work" }), resume: false })
            const steps = delivery === "steer" ? 5 : 6
            yield* guard.arm(sessionID, { usd: 1, steps })
            responses = [
              toolTurn("before-1", "recheck", {}),
              toolTurn("before-2", "recheck", {}),
              ...(delivery === "queue" ? [pricedTurn({ inputTokens: 1, outputTokens: 1 })] : []),
              toolTurn("after-1", "recheck", {}),
              toolTurn("after-2", "recheck", {}),
              pricedTurn({ inputTokens: 1, outputTokens: 1 }),
            ]

            yield* session.resume(sessionID)

            expect(calls).toBe(4)
            expect(requests).toHaveLength(steps)
            expect(userTexts(requests[delivery === "steer" ? 2 : 3]!)).toEqual([
              "Check this work",
              "Recheck the same work",
            ])
            const snapshot = yield* guard.snapshot(sessionID)
            expect(snapshot).toMatchObject({ steps, budget: { usd: 1, steps }, stopped: { reason: "steps" } })
            expect(snapshot?.spentUsd).toBeCloseTo(steps * 0.000012, 8)
            expect(snapshot?.loops.get(sessionID)?.ring).toHaveLength(2)
            expect(snapshot?.loops.get(sessionID)?.errorStreak.count).toBe(failed ? 2 : 0)
          }),
      )
    }
  }

  it.effect("stops a guarded run at its dollar cap without another provider request", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = pricedModel()
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Keep working" }), resume: false })
      yield* guard.arm(sessionID, { usd: 1 })
      requests.length = 0
      executions.length = 0
      // Each turn costs $0.502 and predicts a $0.014 next step, so the second turn crosses the $1 cap.
      responses = [
        pricedTurn({ call: "first", inputTokens: 1_000, outputTokens: 50_000 }),
        pricedTurn({ call: "second", inputTokens: 1_000, outputTokens: 50_000 }),
        pricedTurn({ call: "third", inputTokens: 1_000, outputTokens: 50_000 }),
        pricedTurn({ inputTokens: 1_000, outputTokens: 1_000 }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      expect(executions).toEqual(["first", "second"])
      const snapshot = yield* guard.snapshot(sessionID)
      expect(snapshot).toMatchObject({ steps: 2, costKind: "priced", stopped: { reason: "cap" } })
      expect(snapshot?.spentUsd).toBeCloseTo(1.004)
      const message =
        "Spend cap reached: $1.00 spent against a $1.00 cap for this run. Vector stopped after the step that crossed it."
      expect(snapshot?.stopped?.message).toBe(message)
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Keep working" },
        { type: "assistant", finish: "tool-calls" },
        { type: "assistant", finish: "error", error: { type: "unknown", message }, cost: 0.502 },
      ])
    }),
  )

  it.effect("stops before a step it predicts would cross the cap, and a resume keeps the cap", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = pricedModel()
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Read everything" }), resume: false })
      yield* guard.arm(sessionID, { usd: 1 })
      requests.length = 0
      // $0.61 spent, and the next step over the same 300k-token context is estimated at $0.612.
      responses = [
        pricedTurn({ call: "first", inputTokens: 300_000, outputTokens: 1_000 }),
        pricedTurn({ inputTokens: 300_000, outputTokens: 1_000 }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      const message =
        "Stopped before the next step: $0.61 spent of a $1.00 cap, and the next step was estimated at $0.61 at catalog list prices."
      expect(yield* guard.snapshot(sessionID)).toMatchObject({ steps: 1, stopped: { reason: "predicted", message } })
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Read everything" },
        { type: "assistant", finish: "error", error: { type: "unknown", message } },
      ])

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(2)
      const next = yield* guard.snapshot(sessionID)
      expect(next).toMatchObject({ steps: 1, budget: { usd: 1 } })
      expect(next?.stopped).toBeUndefined()
    }),
  )

  it.effect("keeps a final answer that crosses the cap", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = pricedModel()
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Answer once" }), resume: false })
      yield* guard.arm(sessionID, { usd: 0.1 })
      requests.length = 0
      response = pricedTurn({ inputTokens: 1_000, outputTokens: 50_000 })

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(yield* guard.snapshot(sessionID)).toMatchObject({
        steps: 1,
        stopped: {
          reason: "cap",
          message:
            "Spend cap reached: $0.50 spent against a $0.10 cap for this run, on a step that ended its turn. Its answer stands, and Vector starts no further step under this cap.",
        },
      })
      const context = yield* session.context(sessionID)
      expect(context).toMatchObject([
        { type: "user", text: "Answer once" },
        { type: "assistant", finish: "stop" },
      ])
      const answer = context.at(-1)
      expect(answer?.type === "assistant" ? answer.error : "not an assistant").toBeUndefined()
    }),
  )

  it.effect("runs steering left by a stop at once under the stopped run's cap", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = pricedModel()
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Start working" }), resume: false })
      yield* guard.arm(sessionID, { usd: 1 })
      requests.length = 0
      executions.length = 0
      responses = [
        pricedTurn({ call: "first", inputTokens: 1_000, outputTokens: 110_000 }),
        pricedTurn({ inputTokens: 1_000, outputTokens: 1_000 }),
      ]
      streamGate = yield* Deferred.make<void>()
      streamStarted = yield* Deferred.make<void>()

      const first = yield* session.resume(sessionID).pipe(Effect.forkChild)
      yield* Deferred.await(streamStarted)
      // The way the server admits a steer with a budget: arm the session, then admit and wake. The wake lands while
      // the drain is active, so the coordinator starts a successor drain as soon as the stopped one returns.
      yield* guard.arm(sessionID, { usd: 1.05 })
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Change direction" }) })
      yield* Deferred.succeed(streamGate, undefined)
      yield* Fiber.join(first)
      streamGate = undefined
      streamStarted = undefined

      // The first step crossed the cap and the stopped drain started no turn for the steer; the successor did.
      expect(requests).toHaveLength(2)
      expect(executions).toEqual(["first"])
      expect(userTexts(requests[1]!)).toEqual(["Start working", "Change direction"])
      const message =
        "Spend cap reached: $1.10 spent against a $1.05 cap for this run. Vector stopped after the step that crossed it."
      expect(yield* session.context(sessionID)).toMatchObject([
        { type: "user", text: "Start working" },
        { type: "assistant", finish: "error", error: { type: "unknown", message } },
        { type: "user", text: "Change direction" },
        { type: "assistant", finish: "stop" },
      ])
      const next = yield* guard.snapshot(sessionID)
      expect(next).toMatchObject({ steps: 1, budget: { usd: 1.05 } })
      expect(next?.stopped).toBeUndefined()
      const db = (yield* Database.Service).db
      expect(yield* SessionInput.hasPending(db, sessionID, "steer")).toBe(false)
    }),
  )

  it.effect("starts the run after a stop under the budget.run of now, and keeps a cap armed for the stopped run", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = pricedModel()
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      // Each prompt costs $0.50, more than the cap it starts under.
      const ask = (text: string) =>
        Effect.gen(function* () {
          response = pricedTurn({ inputTokens: 1_000, outputTokens: 50_000 })
          yield* session.prompt({ sessionID, prompt: Prompt.make({ text }), resume: false })
          yield* session.resume(sessionID)
          return yield* guard.snapshot(sessionID)
        })
      yield* Effect.addFinalizer(() => Effect.sync(() => (budgetRun = undefined)))

      budgetRun = { usd: 0.1 }
      expect(yield* ask("Stops at the cap")).toMatchObject({ budget: { usd: 0.1 }, stopped: { reason: "cap" } })
      budgetRun = { usd: 0.3, steps: 20 }
      expect(yield* ask("After raising it")).toMatchObject({
        budget: { usd: 0.3, steps: 20 },
        stopped: { reason: "cap" },
      })
      budgetRun = { usd: 0.2 }
      expect((yield* ask("After lowering it"))?.budget).toEqual({ usd: 0.2 })
      budgetRun = undefined
      const free = yield* ask("After removing it")
      expect(free?.budget).toEqual({})
      expect(free?.stopped).toBeUndefined()

      // A cap armed for the run itself is not the setting's to change.
      yield* guard.arm(sessionID, { usd: 0.4 })
      expect(yield* ask("Under a cap of its own")).toMatchObject({ budget: { usd: 0.4 }, stopped: { reason: "cap" } })
      budgetRun = { usd: 5 }
      expect((yield* ask("Still under it"))?.budget).toEqual({ usd: 0.4 })
    }),
  )

  // Runs the session until its folder has to open anew, and once more as the folder opened anew does.
  const overReopening = (between: Effect.Effect<unknown, unknown, SessionV2.Service> = Effect.void) =>
    Effect.gen(function* () {
      const runner = yield* SessionRunner.Service
      const outdated = yield* runner.run({ sessionID, force: true }).pipe(Effect.flip)
      if (outdated._tag !== "SessionRunner.OutdatedError") return yield* Effect.die(outdated)
      modelResolveHook = Effect.void
      settingsOutdated = Effect.succeed(false)
      yield* between
      yield* runner.run({ sessionID, force: true, reopened: outdated })
      return outdated.began
    })
  const settingsChanged = new SessionRunnerModel.SettingsChangedError({
    providerID: ProviderV2.ID.make("fake"),
    name: "Fake",
  })

  for (const first of ["queue", "steer"] as const) {
    it.effect(`each waiting message keeps its own turn and agent when the folder opens anew for a ${first}`, () =>
      Effect.gen(function* () {
        yield* setup
        const session = yield* SessionV2.Service
        const agents = yield* AgentV2.Service
        yield* agents.transform((editor) =>
          ["careful", "quick", "third"].forEach((id) =>
            editor.update(AgentV2.ID.make(id), (agent) => {
              agent.system = `I am ${id}`
              agent.mode = "primary"
            }),
          ),
        )
        const say = (text: string, agent: string, delivery: "steer" | "queue") =>
          session.prompt({ sessionID, prompt: Prompt.make({ text, agent }), delivery, resume: false })
        yield* say("One", "careful", first)
        yield* say("Two", "quick", "queue")
        response = pricedTurn({ inputTokens: 1, outputTokens: 1 })
        modelResolveHook = Effect.fail(settingsChanged)

        // One that comes while the folder opens waits for the turn that had begun.
        expect(yield* overReopening(say("Meanwhile", "third", "steer"))).toBe(true)

        expect(requests.map((request) => [userTexts(request), request.system[0]?.text])).toEqual([
          [["One"], "I am careful"],
          [["One", "Meanwhile"], "I am third"],
          [["One", "Meanwhile", "Two"], "I am quick"],
        ])
      }),
    )
  }

  it.effect("a run that goes on in the folder opened anew keeps what it has used of its limits", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = pricedModel()
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Work on it" }), resume: false })
      yield* guard.arm(sessionID, { usd: 5, steps: 4 })
      responses = ["a", "b", "c", "d", "e", "f", "g"].map((call) =>
        pricedTurn({ call, inputTokens: 1_000, outputTokens: 1_000 }),
      )
      // The approval, and a word from the person, come during the third step.
      settingsOutdated = Effect.sync(() => requests.length === 3)
      const speak = session.prompt({
        sessionID,
        prompt: Prompt.make({ text: "Go on" }),
        delivery: "steer",
        resume: false,
      })
      const resolved = { count: 0 }
      modelResolveHook = Effect.suspend(() => (++resolved.count === 3 ? speak.pipe(Effect.orDie) : Effect.void))

      expect(yield* overReopening()).toBe(false)

      expect(requests).toHaveLength(4)
      const run = yield* guard.snapshot(sessionID)
      expect(run).toMatchObject({ steps: 4, budget: { usd: 5, steps: 4 }, stopped: { reason: "steps" } })
      expect(run?.kinds).toEqual({ priced: 4 })
      expect(run?.spentUsd).toBeCloseTo(4 * 0.012, 6)
      expect(yield* guard.running(sessionID)).toBe(false)
    }),
  )

  it.effect("charges a linked session's steps to its root run and leaves that run active", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = pricedModel()
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "Subagent work" }), resume: false })
      yield* guard.begin(otherSessionID, { usd: 5 })
      yield* guard.link(sessionID, otherSessionID)
      response = pricedTurn({ inputTokens: 1_000, outputTokens: 50_000 })

      yield* session.resume(sessionID)

      const root = yield* guard.snapshot(otherSessionID)
      expect(root).toMatchObject({ rootID: otherSessionID, steps: 1 })
      expect(root?.spentUsd).toBeCloseTo(0.502)
      // Arming reaches only an active run's budget, so the root run is still open after the linked drain.
      yield* guard.arm(sessionID, { usd: 10 })
      expect(yield* guard.snapshot(otherSessionID)).toMatchObject({ budget: { usd: 10 }, steps: 1 })
    }),
  )

  it.effect("counts an unpriced V2 step as unknown rather than free", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "No catalog price" }), resume: false })
      yield* guard.arm(sessionID, { usd: 1, unpricedSteps: 1 })
      requests.length = 0
      responses = [
        pricedTurn({ call: "first", inputTokens: 1_000, outputTokens: 1_000 }),
        pricedTurn({ inputTokens: 1_000, outputTokens: 1_000 }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(yield* guard.snapshot(sessionID)).toMatchObject({
        spentUsd: 0,
        unpricedSteps: 1,
        costKind: "unknown",
        stopped: { reason: "unpriced" },
      })
    }),
  )

  it.effect("counts a catalog model with no rates as unknown rather than a priced $0", () =>
    Effect.gen(function* () {
      yield* setup
      currentModel = SessionRunnerModel.withPricing(
        Model.make({ id: "unrated-model", provider: "fake", route: OpenAIChat.route }),
        [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
      )
      const session = yield* SessionV2.Service
      const guard = yield* SpendGuard.Service
      yield* session.prompt({ sessionID, prompt: Prompt.make({ text: "No catalog rates" }), resume: false })
      yield* guard.arm(sessionID, { usd: 1, unpricedSteps: 1 })
      requests.length = 0
      responses = [
        pricedTurn({ call: "first", inputTokens: 1_000, outputTokens: 1_000 }),
        pricedTurn({ inputTokens: 1_000, outputTokens: 1_000 }),
      ]

      yield* session.resume(sessionID)

      expect(requests).toHaveLength(1)
      expect(yield* guard.snapshot(sessionID)).toMatchObject({
        spentUsd: 0,
        unpricedSteps: 1,
        costKind: "unknown",
        stopped: { reason: "unpriced" },
      })
    }),
  )

  it.effect("rejects malformed streamed tool input ordering", () =>
    Effect.gen(function* () {
      yield* setup
      const session = yield* SessionV2.Service
      responses = undefined
      streamGate = undefined
      streamStarted = undefined
      response = [LLMEvent.toolInputDelta({ id: "call-1", name: "read", text: "{}" })]

      expect(yield* session.resume(sessionID).pipe(Effect.catchDefect(Effect.succeed))).toBe(
        "Tool input delta before start: call-1",
      )
    }),
  )
})
