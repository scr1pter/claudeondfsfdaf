import { SessionV1 } from "@vectordevai/core/v1/session"
import { SpendGuard } from "@vectordevai/core/spend-guard"
import { SessionStatusEvent } from "@vectordevai/schema/session-status-event"
import { Database } from "@vectordevai/core/database/database"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { EventV2Bridge } from "@/event-v2-bridge"
import { expect, spyOn } from "bun:test"
import { tool } from "ai"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import path from "path"
import z from "zod"
import type { Agent } from "../../src/agent/agent"
import { Provider } from "@/provider/provider"

import { Session } from "@/session/session"
import { LLM } from "../../src/session/llm"
import { MessageV2 } from "../../src/session/message-v2"
import { SessionProcessor } from "../../src/session/processor"
import { SessionAdmission } from "../../src/session/admission"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import { SessionStatus } from "../../src/session/status"
import { SessionSummary } from "../../src/session/summary"
import { CrossSpawnSpawner } from "@vectordevai/core/cross-spawn-spawner"
import { provideTmpdirInstance, provideTmpdirServer } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { httpError, raw, reply, TestLLMServer } from "../lib/llm-server"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { ModelSlots } from "@vectordevai/core/local-mode/model-slots"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ModelV2 } from "@vectordevai/core/model"
import { SessionProjector } from "@vectordevai/core/session/projector"
import { LLMEvent, Usage } from "@vectordevai/llm"
import { Snapshot } from "../../src/snapshot"
import { Permission } from "../../src/permission"

const summarized: Parameters<SessionSummary.Interface["summarize"]>[0][] = []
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

function accountingCfg(url: string) {
  const configured = providerCfg(url)
  return {
    ...configured,
    provider: {
      lmstudio: {
        ...configured.provider.lmstudio,
        options: { ...configured.provider.lmstudio.options, concurrency: 1 },
        models: { "test-model": { ...cfg.provider.lmstudio.models["test-model"], cost: { input: 3, output: 15 } } },
      },
    },
  }
}

function agent(): Agent.Info {
  return {
    name: "build",
    mode: "primary",
    options: {},
    permission: [{ permission: "*", pattern: "*", action: "allow" }],
  }
}

function defer<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

// Returns as soon as the check passes; the deadline only bounds a failure, so it is generous for slow CI runners.
const waitFor = <A>(check: Effect.Effect<A | undefined>, message: string) =>
  Effect.gen(function* () {
    const stop = Date.now() + 5000
    while (Date.now() < stop) {
      const value = yield* check
      if (value !== undefined) return value
      yield* Effect.sleep("10 millis")
    }
    return yield* Effect.fail(new Error(message))
  })

const user = Effect.fn("TestSession.user")(function* (sessionID: SessionID, text: string) {
  const session = yield* Session.Service
  const msg = yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "user",
    sessionID,
    agent: "build",
    model: ref,
    time: { created: Date.now() },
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

const assistant = Effect.fn("TestSession.assistant")(function* (
  sessionID: SessionID,
  parentID: MessageID,
  root: string,
) {
  const session = yield* Session.Service
  const msg: SessionV1.Assistant = {
    id: MessageID.ascending(),
    role: "assistant",
    sessionID,
    mode: "build",
    agent: "build",
    path: { cwd: root, root },
    cost: 0,
    tokens: {
      total: 0,
      input: 0,
      output: 0,
      reasoning: 0,
      cache: { read: 0, write: 0 },
    },
    modelID: ref.modelID,
    providerID: ref.providerID,
    parentID,
    time: { created: Date.now() },
    finish: "end_turn",
  }
  yield* session.updateMessage(msg)
  return msg
})

const root = LayerNode.group([
  ModelSlots.node,
  SessionProcessor.node,
  Session.node,
  SessionProjector.node,
  Provider.node,
  Database.node,
  EventV2Bridge.node,
  SessionStatus.node,
  SpendGuard.node,
  CrossSpawnSpawner.node,
])
const replacements = [
  [SessionSummary.node, summary],
  [RuntimeFlags.node, RuntimeFlags.layer({ experimentalEventSystem: true })],
] as const
const env = LayerNode.compile(
  LayerNode.group([root, LayerNode.make({ service: TestLLMServer, layer: TestLLMServer.layer, deps: [] })]),
  replacements,
)

const it = testEffect(env)

const providerErrorLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: () =>
      Stream.make(
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolInputStart({ id: "call-1", name: "lookup" }),
        LLMEvent.toolInputEnd({ id: "call-1", name: "lookup" }),
        LLMEvent.toolCall({ id: "call-1", name: "lookup", input: {}, providerExecuted: true }),
        LLMEvent.toolResult({
          id: "call-1",
          name: "lookup",
          result: { type: "error", value: "provider boom" },
          providerExecuted: true,
        }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      ),
  }),
)
const providerErrorEnv = LayerNode.compile(root, [...replacements, [LLM.node, providerErrorLLM]])
const itProviderError = testEffect(providerErrorEnv)

const overlappingToolCall = testEffect(
  LayerNode.compile(root, [
    ...replacements,
    [
      LLM.node,
      Layer.succeed(
        LLM.Service,
        LLM.Service.of({
          stream: () =>
            Stream.make(
              LLMEvent.stepStart({ index: 0 }),
              LLMEvent.toolInputStart({ id: "call-1", name: "lookup" }),
              LLMEvent.toolCall({ id: "call-1", name: "lookup", input: { query: "weather" } }),
            ).pipe(Stream.concat(Stream.never)),
        }),
      ),
    ],
  ]),
)

const fragmentFailureLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: () =>
      Stream.make(
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.reasoningStart({ id: "reasoning-1" }),
        LLMEvent.reasoningDelta({ id: "reasoning-1", text: "thinking" }),
        LLMEvent.textStart({ id: "text-1" }),
        LLMEvent.textDelta({ id: "text-1", text: "partial" }),
        LLMEvent.providerError({ message: "provider boom" }),
      ),
  }),
)
const fragmentFailureEnv = LayerNode.compile(root, [...replacements, [LLM.node, fragmentFailureLLM]])
const itFragmentFailure = testEffect(fragmentFailureEnv)

// The step-start snapshot returns at once; the one taken after the step waits until the run is interrupted.
const stalledSnapshot = () => {
  let calls = 0
  return Layer.succeed(
    Snapshot.Service,
    Snapshot.Service.of({
      init: () => Effect.void,
      cleanup: () => Effect.void,
      track: () => Effect.suspend(() => (++calls === 1 ? Effect.succeed("start") : Effect.never)),
      patch: () => Effect.succeed({ hash: "start", files: [] }),
      restore: () => Effect.succeed([]),
      undo: () => Effect.succeed({}),
      changed: () => Effect.succeed([]),
      revert: () => Effect.void,
      diff: () => Effect.succeed(""),
      diffFull: () => Effect.succeed([]),
    }),
  )
}
// A step whose tools changed a file: its opening snapshot is "before", the next one "after".
const changedSnapshot = () => {
  let calls = 0
  return Layer.succeed(
    Snapshot.Service,
    Snapshot.Service.of({
      init: () => Effect.void,
      cleanup: () => Effect.void,
      track: () => Effect.sync(() => (++calls === 1 ? "before" : "after")),
      patch: (hash) => Effect.succeed({ hash, files: ["/repo/a.ts"] }),
      restore: () => Effect.succeed([]),
      undo: () => Effect.succeed({}),
      changed: () => Effect.succeed([]),
      revert: () => Effect.void,
      diff: () => Effect.succeed(""),
      diffFull: () => Effect.succeed([]),
    }),
  )
}
const billedLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: () =>
      Stream.make(
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "text-1" }),
        LLMEvent.textDelta({ id: "text-1", text: "done" }),
        LLMEvent.textEnd({ id: "text-1" }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "stop",
          usage: new Usage({ inputTokens: 100_000, outputTokens: 1_000, totalTokens: 101_000 }),
        }),
        LLMEvent.finish({ reason: "stop" }),
      ),
  }),
)
// Reports Anthropic-style usage as the response starts, then either hangs until stopped or fails mid-stream.
const unfinishedLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: (input) =>
      Stream.suspend(() => {
        input.started?.({
          inputTokens: 180_000,
          outputTokens: 1,
          cacheWriteInputTokens: 175_000,
          totalTokens: 180_001,
        })
        return Stream.make(
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "text-1" }),
          LLMEvent.textDelta({ id: "text-1", text: "partial" }),
        ).pipe(
          Stream.concat(input.messages[0]?.content === "fail" ? Stream.fail(new Error("stream broke")) : Stream.never),
        )
      }),
  }),
)
const itStopped = testEffect(
  LayerNode.compile(root, [...replacements, [LLM.node, unfinishedLLM], [Snapshot.node, changedSnapshot()]]),
)
const itUnfinished = testEffect(LayerNode.compile(root, [...replacements, [LLM.node, unfinishedLLM]]))
// As changedSnapshot, with a patch that takes until it is let go.
const slowPatch = Deferred.makeUnsafe<void>()
const itSlowPatch = testEffect(
  LayerNode.compile(root, [
    ...replacements,
    [LLM.node, unfinishedLLM],
    [
      Snapshot.node,
      Layer.effect(
        Snapshot.Service,
        Snapshot.Service.pipe(
          Effect.map((snapshot) =>
            Snapshot.Service.of({
              ...snapshot,
              patch: (hash) => Deferred.await(slowPatch).pipe(Effect.andThen(snapshot.patch(hash))),
            }),
          ),
        ),
      ).pipe(Layer.provide(changedSnapshot())),
    ],
  ]),
)
// A Vector Codium step that settles, reporting an OpenRouter charge that would price any other unpriced model, or one
// that reports its usage as it starts and is then stopped or fails, as unfinishedLLM does.
const codiumLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: (input) =>
      Stream.suspend(() => {
        const prompt = input.messages[0]?.content
        if (prompt === "settled")
          return Stream.make(
            LLMEvent.stepStart({ index: 0 }),
            LLMEvent.textStart({ id: "text-1" }),
            LLMEvent.textDelta({ id: "text-1", text: "done" }),
            LLMEvent.textEnd({ id: "text-1" }),
            LLMEvent.stepFinish({
              index: 0,
              reason: "stop",
              usage: new Usage({ inputTokens: 1_000, outputTokens: 50, totalTokens: 1_050 }),
              providerMetadata: { openrouter: { usage: { cost: 0.05 } } },
            }),
            LLMEvent.finish({ reason: "stop" }),
          )
        input.started?.({ inputTokens: 1_000, outputTokens: 1, totalTokens: 1_001 })
        return Stream.make(
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.textStart({ id: "text-1" }),
          LLMEvent.textDelta({ id: "text-1", text: "partial" }),
        ).pipe(Stream.concat(prompt === "fail" ? Stream.fail(new Error("stream broke")) : Stream.never))
      }),
  }),
)
const itCodium = testEffect(LayerNode.compile(root, [...replacements, [LLM.node, codiumLLM]]))
const gatewayLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: (input) =>
      Stream.make(
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "stop",
          providerMetadata: { openrouter: { usage: { cost: Number(input.messages[0]?.content) } } },
        }),
        LLMEvent.finish({ reason: "stop" }),
      ),
  }),
)
const itGateway = testEffect(LayerNode.compile(root, [...replacements, [LLM.node, gatewayLLM]]))
const itStalledSnapshot = testEffect(
  LayerNode.compile(root, [...replacements, [LLM.node, billedLLM], [Snapshot.node, stalledSnapshot()]]),
)
const itBilled = testEffect(LayerNode.compile(root, [...replacements, [LLM.node, billedLLM]]))
const publicationLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: (input) =>
      Stream.make(
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.reasoningStart({ id: "pending-reasoning" }),
        LLMEvent.reasoningDelta({ id: "pending-reasoning", text: "pending" }),
        LLMEvent.stepFinish({
          index: 0,
          reason: "stop",
          ...(input.messages[0]?.content === "unknown"
            ? {}
            : { usage: new Usage({ inputTokens: 10_000, outputTokens: 1_000, totalTokens: 11_000 }) }),
        }),
        LLMEvent.finish({ reason: "stop" }),
      ),
  }),
)
const itPublication = testEffect(LayerNode.compile(root, [...replacements, [LLM.node, publicationLLM]]))

const confirmationGate = { started: defer<void>(), release: defer<void>(), tracks: 0, changed: false }
const confirmationSnapshot = Layer.succeed(
  Snapshot.Service,
  Snapshot.Service.of({
    init: () => Effect.void,
    cleanup: () => Effect.void,
    track: () =>
      Effect.suspend(() => {
        if (++confirmationGate.tracks < 6) return Effect.succeed("start")
        confirmationGate.started.resolve()
        return Effect.promise(() => confirmationGate.release.promise).pipe(Effect.as("end"))
      }),
    patch: () =>
      Effect.succeed({
        hash: "start",
        files: confirmationGate.changed && confirmationGate.tracks >= 6 ? ["/changed.txt"] : [],
      }),
    restore: () => Effect.succeed([]),
    undo: () => Effect.succeed({}),
    changed: () => Effect.succeed([]),
    revert: () => Effect.void,
    diff: () => Effect.succeed(""),
    diffFull: () => Effect.succeed([]),
  }),
)
const repeatingBilledLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: () =>
      Stream.make(
        LLMEvent.stepStart({ index: 0 }),
        ...["call-1"].flatMap((id) => [
          LLMEvent.toolInputStart({ id, name: "lookup" }),
          LLMEvent.toolInputEnd({ id, name: "lookup" }),
          LLMEvent.toolCall({ id, name: "lookup", input: {}, providerExecuted: true }),
          LLMEvent.toolResult({
            id,
            name: "lookup",
            result: { type: "text", value: "unchanged" },
            providerExecuted: true,
          }),
        ]),
        LLMEvent.stepFinish({
          index: 0,
          reason: "tool-calls",
          usage: new Usage({ inputTokens: 10_000, outputTokens: 1_000, totalTokens: 11_000 }),
        }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ),
  }),
)
const itConfirmation = testEffect(
  LayerNode.compile(root, [...replacements, [LLM.node, repeatingBilledLLM], [Snapshot.node, confirmationSnapshot]]),
)

// The opening snapshot lands only when the test releases it; the closing one returns at once. Each landing is logged
// next to what the test and the tool record, so the log is the order things happened in.
const snapshotGate = { log: [] as string[], release: defer<void>(), tracks: 0 }
const gatedSnapshot = Layer.succeed(
  Snapshot.Service,
  Snapshot.Service.of({
    init: () => Effect.void,
    cleanup: () => Effect.void,
    track: () =>
      Effect.suspend(() =>
        ++snapshotGate.tracks === 1
          ? Effect.promise(() => snapshotGate.release.promise).pipe(
              Effect.map(() => {
                snapshotGate.log.push("opening snapshot")
                return "opening"
              }),
            )
          : Effect.sync(() => {
              snapshotGate.log.push("closing snapshot")
              return "closing"
            }),
      ),
    patch: (hash) =>
      Effect.sync(() => {
        snapshotGate.log.push(`patch from ${hash}`)
        return { hash, files: ["/changed.txt"] }
      }),
    restore: () => Effect.succeed([]),
    undo: () => Effect.succeed({}),
    changed: () => Effect.succeed([]),
    revert: () => Effect.void,
    diff: () => Effect.succeed(""),
    diffFull: () => Effect.succeed([]),
  }),
)
const itGatedSnapshot = testEffect(
  LayerNode.compile(
    LayerNode.group([root, LayerNode.make({ service: TestLLMServer, layer: TestLLMServer.layer, deps: [] })]),
    [...replacements, [Snapshot.node, gatedSnapshot]],
  ),
)

const boot = Effect.fn("test.boot")(function* () {
  const processors = yield* SessionProcessor.Service
  const session = yield* Session.Service
  const provider = yield* Provider.Service
  return { processors, session, provider }
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

it.live("session.processor effect tests capture llm input cleanly", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const { processors, session, provider } = yield* boot()

        yield* llm.text("hello")

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "hi")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const input = {
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "hi" }],
          tools: {},
        } satisfies LLM.StreamInput

        const value = yield* handle.process(input)
        const parts = yield* MessageV2.parts(msg.id)
        const calls = yield* llm.calls

        expect(value).toBe("continue")
        expect(calls).toBe(1)
        expect(parts.some((part) => part.type === "text" && part.text === "hello")).toBe(true)
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests preserve text start time", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const gate = defer<void>()
        const { processors, session, provider } = yield* boot()

        yield* llm.push(
          raw({
            head: [
              {
                id: "chatcmpl-test",
                object: "chat.completion.chunk",
                choices: [{ delta: { role: "assistant" } }],
              },
              {
                id: "chatcmpl-test",
                object: "chat.completion.chunk",
                choices: [{ delta: { content: "hello" } }],
              },
            ],
            wait: gate.promise,
            tail: [
              {
                id: "chatcmpl-test",
                object: "chat.completion.chunk",
                choices: [{ delta: {}, finish_reason: "stop" }],
              },
            ],
          }),
        )

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "hi")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const run = yield* handle
          .process({
            user: {
              id: parent.id,
              sessionID: chat.id,
              role: "user",
              time: parent.time,
              agent: parent.agent,
              model: { providerID: ref.providerID, modelID: ref.modelID },
            } satisfies SessionV1.User,
            sessionID: chat.id,
            model: mdl,
            agent: agent(),
            system: [],
            messages: [{ role: "user", content: "hi" }],
            tools: {},
          })
          .pipe(Effect.forkChild)

        yield* waitFor(
          MessageV2.parts(msg.id).pipe(
            Effect.map((parts) => parts.find((part): part is SessionV1.TextPart => part.type === "text")),
            Effect.provideService(Database.Service, database),
          ),
          "timed out waiting for text part",
        )
        yield* Effect.sleep("20 millis")
        gate.resolve()

        const exit = yield* Fiber.await(run)
        const text = (yield* MessageV2.parts(msg.id)).find((part): part is SessionV1.TextPart => part.type === "text")

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(text?.text).toBe("hello")
        expect(text?.time?.start).toBeDefined()
        expect(text?.time?.end).toBeDefined()
        if (!text?.time?.start || !text.time.end) return
        expect(text.time.start).toBeLessThan(text.time.end)
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

// Only one that was cut off needs a compaction now. After a finished answer it comes with the next message.
for (const finish of ["stop", "length"])
  it.live(`session.processor effect tests token overflow of a reply that ends with ${finish}`, () =>
    provideTmpdirServer(
      ({ dir, llm }) =>
        Effect.gen(function* () {
          const database = yield* Database.Service
          const { processors, session, provider } = yield* boot()

          yield* llm.push(reply().text("after").usage({ input: 100, output: 0 }).finish(finish))

          const chat = yield* session.create({})
          const parent = yield* user(chat.id, "compact")
          const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
          const base = yield* provider.getModel(ref.providerID, ref.modelID)
          const mdl = { ...base, limit: { context: 20, output: 10 } }
          const handle = yield* processors.create({
            assistantMessage: msg,
            sessionID: chat.id,
            model: mdl,
          })

          const value = yield* handle.process({
            user: {
              id: parent.id,
              sessionID: chat.id,
              role: "user",
              time: parent.time,
              agent: parent.agent,
              model: { providerID: ref.providerID, modelID: ref.modelID },
            } satisfies SessionV1.User,
            sessionID: chat.id,
            model: mdl,
            agent: agent(),
            system: [],
            messages: [{ role: "user", content: "compact" }],
            tools: {},
          })

          const parts = yield* MessageV2.parts(msg.id)

          expect(value).toBe(finish === "length" ? "compact" : "continue")
          expect(parts.some((part) => part.type === "text" && part.text === "after")).toBe(true)
          expect(parts.some((part) => part.type === "step-finish")).toBe(true)
        }),
      { trusted: true, config: (url) => providerCfg(url) },
    ),
  )

it.live("session.processor effect tests capture reasoning from http mock", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const { processors, session, provider } = yield* boot()

        yield* llm.push(reply().reason("think").text("done").stop())

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "reason")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const value = yield* handle.process({
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "reason" }],
          tools: {},
        })

        const parts = yield* MessageV2.parts(msg.id)
        const reasoning = parts.find((part): part is SessionV1.ReasoningPart => part.type === "reasoning")
        const text = parts.find((part): part is SessionV1.TextPart => part.type === "text")

        expect(value).toBe("continue")
        expect(yield* llm.calls).toBe(1)
        expect(reasoning?.text).toBe("think")
        expect(text?.text).toBe("done")
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests reset reasoning state across retries", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()

        yield* llm.push(reply().reason("one").reset(), reply().reason("two").stop())

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "reason")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const value = yield* handle.process({
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "reason" }],
          tools: {},
        })

        const parts = yield* MessageV2.parts(msg.id)
        const reasoning = parts.filter((part): part is SessionV1.ReasoningPart => part.type === "reasoning")

        expect(value).toBe("continue")
        expect(yield* llm.calls).toBe(2)
        expect(reasoning.some((part) => part.text === "two")).toBe(true)
        expect(reasoning.some((part) => part.text === "onetwo")).toBe(false)
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests do not retry unknown json errors", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()

        yield* llm.error(400, { error: { message: "no_kv_space" } })

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "json")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const value = yield* handle.process({
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "json" }],
          tools: {},
        })

        expect(value).toBe("stop")
        expect(yield* llm.calls).toBe(1)
        expect(handle.message.error?.name).toBe("APIError")
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests retry recognized structured json errors", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()

        yield* llm.error(429, { type: "error", error: { type: "too_many_requests" } })
        yield* llm.text("after")

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "retry json")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const value = yield* handle.process({
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "retry json" }],
          tools: {},
        })

        const parts = yield* MessageV2.parts(msg.id)

        expect(value).toBe("continue")
        expect(yield* llm.calls).toBe(2)
        expect(parts.some((part) => part.type === "text" && part.text === "after")).toBe(true)
        expect(handle.message.error).toBeUndefined()
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests publish retry status updates", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()
        const events = yield* EventV2Bridge.Service

        yield* llm.error(503, { error: "boom" })
        yield* llm.text("")

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "retry")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const states: number[] = []
        const off = yield* events.listen((evt) => {
          if (evt.type !== SessionStatus.Event.Status.type) return Effect.void
          const data = evt.data as typeof SessionStatus.Event.Status.data.Type
          if (data.sessionID === chat.id && data.status.type === "retry") states.push(data.status.attempt)
          return Effect.void
        })
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const value = yield* handle.process({
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "retry" }],
          tools: {},
        })

        yield* off

        expect(value).toBe("continue")
        expect(yield* llm.calls).toBe(2)
        expect(states).toStrictEqual([1])
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests send nothing more once a retry finds the messages withheld", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()
        yield* llm.error(503, { error: "boom" })
        yield* llm.text("never asked for")
        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "retry")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model: mdl })
        const answers = [undefined, "The screen stays here."]

        const value = yield* handle.process({
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "retry" }],
          tools: {},
          withheld: Effect.sync(() => answers.shift()),
        })

        expect(value).toBe("stop")
        expect(yield* llm.calls).toBe(1)
        expect(answers).toEqual([])
        expect(handle.message.error).toMatchObject({
          name: "APIError",
          data: { message: "The screen stays here.", isRetryable: false, metadata: { code: "Withheld" } },
        })
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests send nothing again without its thoughts once the messages are withheld", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()
        yield* llm.error(400, {
          error: {
            message:
              "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation.",
          },
        })
        yield* llm.text("never asked for")
        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "retry")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model: mdl })
        const answers = [undefined, "The screen stays here."]

        const value = yield* handle.process({
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "retry" }],
          tools: {},
          withheld: Effect.sync(() => answers.shift()),
        })

        expect(value).toBe("stop")
        expect(yield* llm.calls).toBe(1)
        expect(answers).toEqual([])
        expect(handle.message.error).toMatchObject({
          name: "APIError",
          data: { message: "The screen stays here.", isRetryable: false, metadata: { code: "Withheld" } },
        })
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests compact on structured context overflow", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()

        yield* llm.error(400, { type: "error", error: { code: "context_length_exceeded" } })

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "compact json")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const value = yield* handle.process({
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "compact json" }],
          tools: {},
        })

        expect(value).toBe("compact")
        expect(yield* llm.calls).toBe(1)
        expect(handle.message.error).toBeUndefined()
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests complete AI SDK tool calls when native flag is off", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()

        yield* llm.tool("lookup", { query: "weather" })

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "tool")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const value = yield* handle.process({
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "tool" }],
          tools: {
            lookup: tool({
              description: "Look up information",
              inputSchema: z.object({ query: z.string() }),
              execute: async (input) => ({
                title: "Weather lookup",
                output: `result:${input.query}`,
                metadata: { source: "test" },
              }),
            }),
          },
        })

        const parts = yield* MessageV2.parts(msg.id)
        const call = parts.find((part): part is SessionV1.ToolPart => part.type === "tool")

        expect(value).toBe("continue")
        expect(yield* llm.calls).toBe(1)
        expect(call?.callID).toBe("call_1")
        expect(call?.tool).toBe("lookup")
        expect(call?.state.status).toBe("completed")
        if (call?.state.status !== "completed") return
        expect(call.state.input).toEqual({ query: "weather" })
        expect(call.state.output).toBe("result:weather")
        expect(call.state.title).toBe("Weather lookup")
        expect(call.state.metadata).toEqual({ source: "test" })
        expect(call.state.time.start).toBeDefined()
        expect(call.state.time.end).toBeDefined()
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

overlappingToolCall.effect("a tool annotation survives an overlapping provider transition", () =>
  provideTmpdirInstance(
    (dir) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()
        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "tool")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const model = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model })
        const reading = yield* Deferred.make<SessionV1.ToolPart>()
        const transitioned = yield* Deferred.make<void>()
        const updatePart = session.updatePart
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            spyOn(session, "updatePart").mockImplementation(<T extends SessionV1.Part>(part: T) => {
              if (
                part.type !== "tool" ||
                part.callID !== "call-1" ||
                part.state.status !== "running" ||
                part.state.metadata
              )
                return updatePart(part)
              // The provider read its previous state. Hold its write while the independent executor records metadata.
              return Deferred.succeed(reading, part).pipe(
                Effect.andThen(Effect.sleep("1 millis")),
                Effect.andThen(updatePart(part)),
                Effect.tap(() => Deferred.succeed(transitioned, undefined)),
              )
            }),
          ),
          (spy) => Effect.sync(() => spy.mockRestore()).pipe(Effect.asVoid),
        )
        const run = yield* handle
          .process({
            user: {
              id: parent.id,
              sessionID: chat.id,
              role: "user",
              time: parent.time,
              agent: parent.agent,
              model: ref,
            },
            sessionID: chat.id,
            model,
            agent: agent(),
            system: [],
            messages: [{ role: "user", content: "tool" }],
            tools: {},
          })
          .pipe(Effect.forkChild)
        const part = yield* Deferred.await(reading)
        const annotation = yield* handle
          .updateToolCall(part.callID, (current) => ({
            ...current,
            state: {
              status: "running",
              title: "Weather lookup",
              metadata: { sessionId: "child-session" },
              input: { query: "weather" },
              time: { start: 1 },
            },
          }))
          .pipe(Effect.forkChild({ startImmediately: true }))
        yield* TestClock.adjust("1 millis")
        yield* Fiber.join(annotation)
        yield* Deferred.await(transitioned)
        const key = { sessionID: chat.id, messageID: msg.id, partID: part.id }
        const running = yield* session.getPart(key)
        yield* handle.completeToolCall(part.callID, {
          title: "Weather lookup finished",
          metadata: { source: "test" },
          output: "result:weather",
        })
        yield* Fiber.interrupt(run)
        expect(running).toMatchObject({
          state: { status: "running", title: "Weather lookup", metadata: { sessionId: "child-session" } },
        })
        expect(yield* session.getPart(key)).toMatchObject({
          state: {
            status: "completed",
            title: "Weather lookup finished",
            output: "result:weather",
            metadata: { source: "test" },
          },
        })
      }),
    { trusted: true, config: cfg },
  ),
)

itGatedSnapshot.live(
  "session.processor effect tests send the request before the opening snapshot lands and hold tools until it does",
  () =>
    provideTmpdirServer(
      ({ dir, llm }) =>
        Effect.gen(function* () {
          const { processors, session, provider } = yield* boot()
          yield* llm.tool("lookup", { query: "weather" })

          const chat = yield* session.create({})
          const parent = yield* user(chat.id, "tool")
          const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
          const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
          const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model: mdl })

          const run = yield* handle
            .process({
              user: {
                id: parent.id,
                sessionID: chat.id,
                role: "user",
                time: parent.time,
                agent: parent.agent,
                model: { providerID: ref.providerID, modelID: ref.modelID },
              } satisfies SessionV1.User,
              sessionID: chat.id,
              model: mdl,
              agent: agent(),
              system: [],
              messages: [{ role: "user", content: "tool" }],
              tools: {
                lookup: tool({
                  description: "Look up information",
                  inputSchema: z.object({ query: z.string() }),
                  execute: async (input) => {
                    snapshotGate.log.push("tool")
                    return { title: "Weather lookup", output: `result:${input.query}`, metadata: {} }
                  },
                }),
              },
            })
            .pipe(Effect.forkChild)

          // The provider has the request while the opening snapshot is still being taken.
          yield* llm.wait(1)
          snapshotGate.log.push("request")
          snapshotGate.release.resolve()
          expect(yield* Fiber.join(run)).toBe("continue")
          yield* processors.settle(chat.id)

          expect(snapshotGate.log).toEqual([
            "request",
            "opening snapshot",
            "tool",
            "closing snapshot",
            "patch from opening",
          ])
          const parts = yield* MessageV2.parts(msg.id)
          expect(parts.find((part) => part.type === "step-start")).toMatchObject({ snapshot: "opening" })
          expect(parts.find((part) => part.type === "step-finish")).toMatchObject({ snapshot: "closing" })
          expect(parts.find((part) => part.type === "patch")).toMatchObject({
            hash: "opening",
            files: ["/changed.txt"],
          })
          const call = parts.find((part): part is SessionV1.ToolPart => part.type === "tool")
          expect(call?.state.status).toBe("completed")
        }),
      { trusted: true, config: (url) => providerCfg(url) },
    ),
)

it.live("session.processor effect tests mark pending tools as aborted on cleanup", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const database = yield* Database.Service
        const { processors, session, provider } = yield* boot()

        yield* llm.toolHang("bash", { cmd: "pwd" })

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "tool abort")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const run = yield* handle
          .process({
            user: {
              id: parent.id,
              sessionID: chat.id,
              role: "user",
              time: parent.time,
              agent: parent.agent,
              model: { providerID: ref.providerID, modelID: ref.modelID },
            } satisfies SessionV1.User,
            sessionID: chat.id,
            model: mdl,
            agent: agent(),
            system: [],
            messages: [{ role: "user", content: "tool abort" }],
            tools: {},
          })
          .pipe(Effect.forkChild)

        yield* llm.wait(1)
        yield* waitFor(
          MessageV2.parts(msg.id).pipe(
            Effect.map((parts) => parts.find((part): part is SessionV1.ToolPart => part.type === "tool")),
            Effect.provideService(Database.Service, database),
          ),
          "timed out waiting for tool part",
        )
        yield* Fiber.interrupt(run)

        const exit = yield* Fiber.await(run)
        const parts = yield* MessageV2.parts(msg.id)
        const call = parts.find((part): part is SessionV1.ToolPart => part.type === "tool")

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
          expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        }
        expect(yield* llm.calls).toBe(1)
        expect(call?.state.status).toBe("error")
        if (call?.state.status === "error") {
          expect(call.state.error).toBe("Tool execution aborted")
          expect(call.state.metadata?.interrupted).toBe(true)
          expect(call.state.time.end).toBeDefined()
        }
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests record aborted errors and idle state", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const seen = defer<void>()
        const { processors, session, provider } = yield* boot()
        const events = yield* EventV2Bridge.Service
        const sts = yield* SessionStatus.Service

        yield* llm.hang

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "abort")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const errs: string[] = []
        const off = yield* events.listen((evt) => {
          if (evt.type !== Session.Event.Error.type) return Effect.void
          const data = evt.data as typeof Session.Event.Error.data.Type
          if (data.sessionID !== chat.id || !data.error) return Effect.void
          errs.push(data.error.name)
          seen.resolve()
          return Effect.void
        })
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const run = yield* handle
          .process({
            user: {
              id: parent.id,
              sessionID: chat.id,
              role: "user",
              time: parent.time,
              agent: parent.agent,
              model: { providerID: ref.providerID, modelID: ref.modelID },
            } satisfies SessionV1.User,
            sessionID: chat.id,
            model: mdl,
            agent: agent(),
            system: [],
            messages: [{ role: "user", content: "abort" }],
            tools: {},
          })
          .pipe(Effect.forkChild)

        yield* llm.wait(1)
        yield* Fiber.interrupt(run)

        const exit = yield* Fiber.await(run)
        yield* Effect.promise(() => seen.promise)
        const stored = yield* MessageV2.get({ sessionID: chat.id, messageID: msg.id })
        const state = yield* sts.get(chat.id)
        yield* off

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
          expect(Cause.hasInterruptsOnly(exit.cause)).toBe(true)
        }
        expect(handle.message.error?.name).toBe("MessageAbortedError")
        expect(stored.info.role).toBe("assistant")
        if (stored.info.role === "assistant") {
          expect(stored.info.error?.name).toBe("MessageAbortedError")
        }
        expect(state).toMatchObject({ type: "idle" })
        expect(errs).toContain("MessageAbortedError")
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session.processor effect tests mark interruptions aborted without manual abort", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()
        const sts = yield* SessionStatus.Service

        yield* llm.hang

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "interrupt")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({
          assistantMessage: msg,
          sessionID: chat.id,
          model: mdl,
        })

        const run = yield* handle
          .process({
            user: {
              id: parent.id,
              sessionID: chat.id,
              role: "user",
              time: parent.time,
              agent: parent.agent,
              model: { providerID: ref.providerID, modelID: ref.modelID },
            } satisfies SessionV1.User,
            sessionID: chat.id,
            model: mdl,
            agent: agent(),
            system: [],
            messages: [{ role: "user", content: "interrupt" }],
            tools: {},
          })
          .pipe(Effect.forkChild)

        yield* llm.wait(1)
        yield* Fiber.interrupt(run)

        const exit = yield* Fiber.await(run)
        const stored = yield* MessageV2.get({ sessionID: chat.id, messageID: msg.id })
        const state = yield* sts.get(chat.id)

        expect(Exit.isFailure(exit)).toBe(true)
        expect(handle.message.error?.name).toBe("MessageAbortedError")
        expect(stored.info.role).toBe("assistant")
        if (stored.info.role === "assistant") {
          expect(stored.info.error?.name).toBe("MessageAbortedError")
        }
        expect(state).toMatchObject({ type: "idle" })
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

itProviderError.live("session.processor effect tests fail provider-executed error results", () =>
  provideTmpdirInstance(
    (dir) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()
        const events = yield* EventV2Bridge.Service

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "provider tool error")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const seen: string[] = []
        const off = yield* events.listen((event) => {
          seen.push(event.type)
          return Effect.void
        })
        const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model: mdl })

        yield* handle.process({
          user: {
            id: parent.id,
            sessionID: chat.id,
            role: "user",
            time: parent.time,
            agent: parent.agent,
            model: { providerID: ref.providerID, modelID: ref.modelID },
          } satisfies SessionV1.User,
          sessionID: chat.id,
          model: mdl,
          agent: agent(),
          system: [],
          messages: [{ role: "user", content: "provider tool error" }],
          tools: {},
        })
        yield* off

        const parts = yield* MessageV2.parts(msg.id)
        const call = parts.find((part): part is SessionV1.ToolPart => part.type === "tool")
        expect(call?.state.status).toBe("error")
        if (call?.state.status === "error") expect(call.state.error).toBe("provider boom")
        expect(seen).toContain(MessageV2.Event.PartUpdated.type)
        expect(seen).toContain(MessageV2.Event.Updated.type)
        expect(seen.filter((type) => type.startsWith("session.next."))).toEqual([])
      }),
    { trusted: true, config: cfg },
  ),
)

itFragmentFailure.live("session.processor effect tests retain partial legacy parts without v2 events", () =>
  provideTmpdirInstance(
    (dir) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()
        const events = yield* EventV2Bridge.Service

        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "provider failure")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
        const seen: string[] = []
        const off = yield* events.listen((event) => {
          seen.push(event.type)
          return Effect.void
        })
        const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model: mdl })

        expect(
          yield* handle.process({
            user: {
              id: parent.id,
              sessionID: chat.id,
              role: "user",
              time: parent.time,
              agent: parent.agent,
              model: { providerID: ref.providerID, modelID: ref.modelID },
            } satisfies SessionV1.User,
            sessionID: chat.id,
            model: mdl,
            agent: agent(),
            system: [],
            messages: [{ role: "user", content: "provider failure" }],
            tools: {},
          }),
        ).toBe("stop")
        yield* off

        const parts = yield* MessageV2.parts(msg.id)
        expect(parts).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ type: "text", text: "partial" }),
            expect.objectContaining({ type: "reasoning", text: "thinking" }),
          ]),
        )
        expect(seen).toContain(MessageV2.Event.PartUpdated.type)
        expect(seen).toContain(Session.Event.Error.type)
        expect(seen.filter((type) => type.startsWith("session.next."))).toEqual([])
      }),
    { trusted: true, config: cfg },
  ),
)

itStopped.live("session.processor effect tests count what a stopped step changed", () =>
  provideTmpdirInstance(
    (dir) =>
      Effect.gen(function* () {
        const { processors, session, provider } = yield* boot()
        const chat = yield* session.create({})
        const parent = yield* user(chat.id, "stop")
        const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
        const model = yield* provider.getModel(ref.providerID, ref.modelID)
        const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model })
        const run = yield* handle
          .process({
            user: {
              id: parent.id,
              sessionID: chat.id,
              role: "user",
              time: parent.time,
              agent: parent.agent,
              model: ref,
            },
            sessionID: chat.id,
            model,
            agent: agent(),
            system: [],
            messages: [{ role: "user", content: "stop" }],
            tools: {},
          })
          .pipe(Effect.forkChild)
        yield* waitFor(
          session.messages({ sessionID: chat.id }).pipe(
            Effect.map((messages) =>
              messages.find((message) => message.info.id === msg.id)?.parts.find((part) => part.type === "text"),
            ),
            Effect.orDie,
          ),
          "the step never began",
        )
        yield* Fiber.interrupt(run)
        expect(summarized.filter((item) => item.sessionID === chat.id)).toEqual([
          { sessionID: chat.id, messageID: parent.id, to: "after" },
        ])
      }),
    { trusted: true, config: cfg },
  ),
)

itSlowPatch.live(
  "session.processor effect tests stop a summary at once, and record what changed meanwhile behind it",
  () =>
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const { processors, session, provider } = yield* boot()
          const chat = yield* session.create({})
          const parent = yield* user(chat.id, "sum it up")
          const msg = { ...(yield* assistant(chat.id, parent.id, path.resolve(dir))), summary: true }
          const model = yield* provider.getModel(ref.providerID, ref.modelID)
          const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model })
          const run = yield* handle
            .process({
              user: { ...parent, model: ref },
              sessionID: chat.id,
              model,
              agent: agent(),
              system: [],
              messages: [{ role: "user", content: "sum it up" }],
              tools: {},
            })
            .pipe(Effect.forkChild)
          const kinds = session.messages({ sessionID: chat.id }).pipe(
            Effect.map((messages) =>
              messages.flatMap((message) => (message.info.id === msg.id ? message.parts.map((part) => part.type) : [])),
            ),
            Effect.orDie,
          )
          yield* waitFor(
            kinds.pipe(Effect.map((found) => (found.includes("text") ? found : undefined))),
            "the summary never began",
          )
          yield* Fiber.interrupt(run).pipe(Effect.timeout("5 seconds"))
          expect(yield* kinds).not.toContain("patch")
          // A helper that worked on in the background changed a file: an undo finds it once the run has settled.
          yield* Deferred.succeed(slowPatch, undefined)
          yield* processors.settle(chat.id)
          expect(yield* kinds).toContain("patch")
        }),
      { trusted: true, config: cfg },
    ),
)

itStalledSnapshot.live(
  "session.processor effect tests keep a billed step's cost when cancelled during its snapshot",
  () =>
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const { processors, session, provider } = yield* boot()
          const chat = yield* session.create({})
          const parent = yield* user(chat.id, "billed step")
          const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
          const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
          const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model: mdl })

          const run = yield* handle
            .process({
              user: {
                id: parent.id,
                sessionID: chat.id,
                role: "user",
                time: parent.time,
                agent: parent.agent,
                model: { providerID: ref.providerID, modelID: ref.modelID },
              } satisfies SessionV1.User,
              sessionID: chat.id,
              model: mdl,
              agent: agent(),
              system: [],
              messages: [{ role: "user", content: "billed step" }],
              tools: {},
            })
            .pipe(Effect.forkChild)
          yield* waitFor(
            session.messages({ sessionID: chat.id }).pipe(
              Effect.map((messages) =>
                messages.flatMap((message) => message.parts).find((part) => part.type === "step-finish"),
              ),
              Effect.orDie,
            ),
            "the step was never recorded",
          )
          yield* Fiber.interrupt(run)

          // 100K input and 1K output at $3 and $15 per million tokens.
          const saved = yield* MessageV2.get({ sessionID: chat.id, messageID: msg.id })
          expect(saved.info.role === "assistant" && saved.info.cost).toBeCloseTo(0.315)
          expect((yield* session.get(chat.id)).cost).toBeCloseTo(0.315)
        }),
      {
        trusted: true,
        config: {
          provider: {
            lmstudio: {
              ...cfg.provider.lmstudio,
              models: {
                "test-model": { ...cfg.provider.lmstudio.models["test-model"], cost: { input: 3, output: 15 } },
              },
            },
          },
        },
      },
    ),
)

for (const unknown of [false, true]) {
  for (const linked of [false, true]) {
    const suite = unknown ? itProviderError : itBilled
    suite.live(
      `session.processor accounting retains a completed bill in the guard when cancelled during publication (${unknown ? "unknown" : "priced"}, ${linked ? "linked child" : "root"})`,
      () =>
        provideTmpdirInstance(
          (dir) =>
            Effect.gen(function* () {
              const { processors, session, provider } = yield* boot()
              const events = yield* EventV2Bridge.Service
              const guard = yield* SpendGuard.Service
              const owner = yield* session.create({})
              yield* guard.begin(owner.id, { usd: 0.3, unpricedSteps: 1 })
              const chat = linked ? yield* session.create({ parentID: owner.id }) : owner
              if (linked) yield* guard.link(chat.id, owner.id)
              const cost = unknown ? 0 : 0.315
              const parent = yield* user(chat.id, "cancel billed publication")
              const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
              const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
              const published = defer<void>()
              const release = defer<void>()
              let gated = false
              const off = yield* events.listen((event) => {
                if (event.type !== SessionV1.Event.MessageUpdated.type || gated) return Effect.void
                const data = Schema.decodeUnknownSync(SessionV1.Event.MessageUpdated.data)(event.data)
                if (data.info.id !== msg.id || data.info.role !== "assistant" || data.info.finish !== "stop")
                  return Effect.void
                gated = true
                published.resolve()
                return Effect.promise(() => release.promise)
              })
              const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model: mdl })
              const run = yield* handle
                .process({
                  user: {
                    id: parent.id,
                    sessionID: chat.id,
                    role: "user",
                    time: parent.time,
                    agent: "build",
                    model: ref,
                  },
                  sessionID: chat.id,
                  model: mdl,
                  agent: agent(),
                  system: [],
                  messages: [{ role: "user", content: "cancel billed publication" }],
                  tools: {},
                })
                .pipe(Effect.forkChild)
              yield* Effect.promise(() => published.promise)
              const cancelling = yield* Fiber.interrupt(run).pipe(Effect.forkChild({ startImmediately: true }))
              release.resolve()
              yield* Fiber.join(cancelling)
              const exit = yield* Fiber.await(run)
              yield* off
              expect(Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)).toBe(true)
              const saved = yield* MessageV2.get({ sessionID: chat.id, messageID: msg.id })
              expect(saved.parts.filter((part) => part.type === "step-finish")).toHaveLength(1)
              expect(saved.info).toMatchObject({ cost, error: { name: "MessageAbortedError" } })
              expect((yield* session.get(chat.id)).cost).toBeCloseTo(cost)
              expect((yield* session.usage({ directory: dir })).lifetimeCost).toBeCloseTo(cost)
              expect(yield* guard.snapshot(chat.id)).toMatchObject({
                spentUsd: cost,
                steps: 1,
                unpricedSteps: Number(unknown),
              })
              expect(yield* guard.snapshot(owner.id)).toMatchObject({
                spentUsd: cost,
                steps: 1,
                unpricedSteps: Number(unknown),
              })
              expect((yield* guard.stopped(owner.id))?.reason).toBe(unknown ? "unpriced" : "cap")
            }),
          { trusted: true, config: accountingCfg("http://localhost:1/v1") },
        ),
    )
  }
}

for (const publication of ["part", "message", "reasoning", "spend", "message-spend", "interrupt-part"] as const) {
  for (const unknown of [false, true]) {
    for (const linked of [false, true]) {
      itPublication.live(
        `session.processor publication defect retains terminal accounting (${publication}, ${unknown ? "unknown" : "priced"}, ${linked ? "linked child" : "root"})`,
        () =>
          provideTmpdirInstance(
            (dir) =>
              Effect.gen(function* () {
                const { processors, session, provider } = yield* boot()
                const events = yield* EventV2Bridge.Service
                const guard = yield* SpendGuard.Service
                const owner = yield* session.create({})
                yield* guard.begin(owner.id, { usd: 0.04, unpricedSteps: 1 })
                const chat = linked ? yield* session.create({ parentID: owner.id }) : owner
                if (linked) yield* guard.link(chat.id, owner.id)
                const parent = yield* user(chat.id, "terminal publication")
                const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
                const model = yield* provider.getModel(ref.providerID, ref.modelID)
                const defect = new Error("terminal publication defect")
                const interrupted = publication === "interrupt-part"
                let failed = false
                let secondarySpendFailed = false
                const fail = Effect.gen(function* () {
                  failed = true
                  if (linked) {
                    yield* guard.end(owner.id)
                    yield* guard.begin(owner.id, { usd: 1 })
                  }
                  if (interrupted) yield* Effect.interrupt
                  yield* Effect.die(defect)
                })
                yield* events.project(SessionV1.Event.PartUpdated, (event) => {
                  const part = event.data.part
                  if (failed || part.messageID !== msg.id) return Effect.void
                  return ((publication === "part" || interrupted) && part.type === "step-finish") ||
                    (publication === "reasoning" && part.type === "reasoning" && part.time.end !== undefined)
                    ? fail
                    : Effect.void
                })
                yield* events.project(SessionV1.Event.MessageUpdated, (event) =>
                  !failed &&
                  (publication === "message" || publication === "message-spend") &&
                  event.data.info.id === msg.id &&
                  event.data.info.role === "assistant" &&
                  event.data.info.finish === "stop"
                    ? fail
                    : Effect.void,
                )
                const off = yield* events.listen((event) => {
                  if (event.type !== SessionStatusEvent.Spend.type) return Effect.void
                  const data = Schema.decodeUnknownSync(Schema.Struct({ sessionID: SessionID }))(event.data)
                  if (data.sessionID !== chat.id && data.sessionID !== owner.id) return Effect.void
                  if (publication === "message-spend" && failed && !secondarySpendFailed) {
                    secondarySpendFailed = true
                    return Effect.die(new Error("secondary spend notification defect"))
                  }
                  return !failed && publication === "spend" ? fail : Effect.void
                })
                const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model })
                const exit = yield* handle
                  .process({
                    user: {
                      id: parent.id,
                      sessionID: chat.id,
                      role: "user",
                      time: parent.time,
                      agent: "build",
                      model: ref,
                    },
                    sessionID: chat.id,
                    model,
                    agent: agent(),
                    system: [],
                    messages: [{ role: "user", content: unknown ? "unknown" : "priced" }],
                    tools: {},
                  })
                  .pipe(Effect.exit)
                expect(
                  interrupted
                    ? Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)
                    : Exit.isSuccess(exit) && exit.value === "stop",
                ).toBe(true)
                yield* off
                const cost = unknown ? 0 : 0.045
                const saved = yield* MessageV2.get({ sessionID: chat.id, messageID: msg.id })
                expect(saved.info).toMatchObject({
                  cost,
                  ...(unknown ? { unpriced: true } : {}),
                  error: interrupted
                    ? { name: "MessageAbortedError" }
                    : { name: "UnknownError", data: { message: defect.message } },
                })
                expect(failed).toBe(true)
                expect(saved.parts.filter((part) => part.type === "step-start")).toHaveLength(1)
                expect(saved.parts.filter((part) => part.type === "step-finish")).toHaveLength(
                  publication === "part" || interrupted ? 0 : 1,
                )
                // A rolled-back terminal part is absent; financial fallback does not invent a successful write.
                expect((yield* session.get(chat.id)).cost).toBeCloseTo(publication === "part" || interrupted ? 0 : cost)
                expect((yield* session.usage({ directory: dir })).lifetimeCost).toBeCloseTo(cost)
                expect(yield* guard.snapshot(chat.id)).toMatchObject({
                  spentUsd: cost,
                  steps: 1,
                  unpricedSteps: Number(unknown),
                })
                expect((yield* guard.stopped(chat.id))?.reason).toBe(unknown ? "unpriced" : "cap")
                expect(secondarySpendFailed).toBe(publication === "message-spend")
                if (linked) expect(yield* guard.snapshot(owner.id)).toMatchObject({ spentUsd: 0, steps: 0 })
              }),
            { trusted: true, config: accountingCfg("http://localhost:1/v1") },
          ),
      )
    }
  }
}

for (const outcome of ["cancelled", "cancelled_at_cap", "changed", "unchanged"] as const) {
  itConfirmation.live(
    `session.processor accounting settles a billed loop candidate when its snapshot is ${outcome}`,
    () =>
      provideTmpdirInstance(
        (dir) =>
          Effect.gen(function* () {
            const cancelled = outcome === "cancelled" || outcome === "cancelled_at_cap"
            confirmationGate.started = defer<void>()
            confirmationGate.release = defer<void>()
            confirmationGate.tracks = 0
            confirmationGate.changed = outcome === "changed"
            const session = yield* Session.Service
            const guard = yield* SpendGuard.Service
            const owner = yield* session.create({})
            yield* guard.begin(owner.id, { usd: 5 })
            const chat = yield* session.create({ parentID: owner.id })
            yield* guard.link(chat.id, owner.id)
            // Two real provider steps establish the loop history before the third needs snapshot confirmation.
            for (let index = 0; index < 2; index++) {
              const previous = yield* admissionTurn(dir, chat.id)
              expect(yield* previous.run).toBe("continue")
            }
            const turn = yield* admissionTurn(dir, chat.id)
            const run = yield* turn.run.pipe(Effect.forkChild)
            yield* Effect.promise(() => confirmationGate.started.promise)
            if (cancelled) {
              // Tighten while the snapshot is pending; the final record must still apply the latest cap.
              if (outcome === "cancelled_at_cap") yield* guard.tighten(owner.id, { usd: 0.1 })
              // The already-launched child keeps charging its original run even while its owner starts another.
              yield* guard.end(owner.id)
              yield* guard.begin(owner.id, { usd: 5 })
              const cancelling = yield* Fiber.interrupt(run).pipe(Effect.forkChild({ startImmediately: true }))
              yield* Fiber.join(cancelling).pipe(
                Effect.timeout("5 seconds"),
                Effect.ensuring(Effect.sync(() => confirmationGate.release.resolve())),
              )
              const exit = yield* Fiber.await(run)
              expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true)
              expect(yield* guard.snapshot(owner.id)).toMatchObject({ spentUsd: 0, steps: 0 })
              expect((yield* guard.stopped(chat.id))?.reason).toBe(outcome === "cancelled_at_cap" ? "cap" : "loop")
            } else {
              confirmationGate.release.resolve()
              expect(yield* Fiber.join(run)).toBe(outcome === "changed" ? "continue" : "stop")
              expect((yield* guard.stopped(owner.id))?.reason).toBe(outcome === "changed" ? undefined : "loop")
            }
            const saved = yield* MessageV2.get({ sessionID: chat.id, messageID: turn.handle.message.id })
            expect(saved.parts.filter((part) => part.type === "step-finish")).toHaveLength(1)
            expect(saved.info).toMatchObject({ cost: 0.045 })
            if (cancelled) expect(saved.info).toMatchObject({ error: { name: "MessageAbortedError" } })
            expect((yield* session.get(chat.id)).cost).toBeCloseTo(0.135)
            expect((yield* session.usage({ directory: dir })).lifetimeCost).toBeCloseTo(0.135)
            expect(yield* guard.snapshot(chat.id)).toMatchObject({ spentUsd: 0.135, steps: 3, unpricedSteps: 0 })
          }),
        {
          trusted: true,
          config: { ...accountingCfg("http://localhost:1/v1"), permission: { doom_loop: "allow" } },
        },
      ),
  )
}

for (const guarded of [false, true]) {
  for (const outcome of ["stopped", "fail"] as const) {
    itUnfinished.live(
      `session.processor effect tests record what a ${outcome === "fail" ? "failed" : "stopped"} step was billed as it started${guarded ? " with admission observations" : ""}`,
      () =>
        provideTmpdirInstance(
          (dir) =>
            Effect.gen(function* () {
              const database = yield* Database.Service
              const { processors, session, provider } = yield* boot()
              const chat = yield* session.create({})
              const parent = yield* user(chat.id, outcome)
              const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
              const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
              const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model: mdl })

              const observed: number[] = []
              const settled: SessionAdmission.Settlement[] = []
              const run = yield* handle
                .process({
                  user: {
                    id: parent.id,
                    sessionID: chat.id,
                    role: "user",
                    time: parent.time,
                    agent: parent.agent,
                    model: { providerID: ref.providerID, modelID: ref.modelID },
                  } satisfies SessionV1.User,
                  sessionID: chat.id,
                  model: mdl,
                  agent: agent(),
                  system: [],
                  messages: [{ role: "user", content: outcome }],
                  tools: {},
                })
                .pipe(
                  Effect.provideService(
                    SessionAdmission.Current,
                    guarded
                      ? {
                          sessionID: chat.id,
                          admit: () => ({
                            observe: (cost) => observed.push(cost),
                            settle: (result) => settled.push(result),
                          }),
                        }
                      : undefined,
                  ),
                  Effect.forkChild,
                )
              if (outcome === "stopped") {
                yield* waitFor(
                  MessageV2.parts(msg.id).pipe(
                    Effect.map((parts) => parts.find((part) => part.type === "text")),
                    Effect.provideService(Database.Service, database),
                  ),
                  "the step never streamed",
                )
                yield* Fiber.interrupt(run)
                yield* Fiber.await(run)
              }
              if (outcome === "fail") yield* Fiber.join(run)

              // 5K input and 175K cache write at $3 and $3.75 per million tokens, plus one output token at $15.
              const expected = (5_000 * 3 + 175_000 * 3.75 + 15) / 1_000_000
              const saved = yield* MessageV2.get({ sessionID: chat.id, messageID: msg.id })
              const finished = saved.parts.filter((part) => part.type === "step-finish")
              expect(finished).toHaveLength(1)
              expect(finished[0]).toMatchObject({
                reason: outcome === "fail" ? "error" : "abort",
                tokens: { input: 5_000, cache: { write: 175_000 } },
              })
              expect(saved.info.role === "assistant" && saved.info.cost).toBeCloseTo(expected)
              expect((yield* session.get(chat.id)).cost).toBeCloseTo(expected)
              if (guarded) {
                expect(observed).toHaveLength(2)
                expect(observed[0]).toBeCloseTo(expected)
                expect(observed[1]).toBeCloseTo(expected)
                expect(settled).toHaveLength(1)
                expect(settled[0]?.cost).toBeCloseTo(expected)
                expect(settled[0]?.complete).toBe(false)
              }
              if (!guarded) {
                expect(observed).toEqual([])
                expect(settled).toEqual([])
              }
            }),
          {
            trusted: true,
            config: {
              provider: {
                lmstudio: {
                  ...cfg.provider.lmstudio,
                  models: {
                    "test-model": {
                      ...cfg.provider.lmstudio.models["test-model"],
                      cost: { input: 3, output: 15, cache_write: 3.75 },
                    },
                  },
                },
              },
            },
          },
        ),
    )
  }
}

for (const outcome of ["settled", "stopped", "fail"] as const) {
  itCodium.live(
    `session.processor effect tests record a ${outcome === "fail" ? "failed" : outcome} Vector Codium step as a Codium step with no tokens in the totals`,
    () =>
      provideTmpdirInstance(
        (dir) =>
          Effect.gen(function* () {
            const database = yield* Database.Service
            const { processors, session, provider } = yield* boot()
            const chat = yield* session.create({})
            const guard = yield* SpendGuard.Service
            yield* guard.begin(chat.id, { usd: 1 })
            const parent = yield* user(chat.id, outcome)
            // As Provider.fromModelPlans lists a Codium model: no dollar price.
            const listed = yield* provider.getModel(ref.providerID, ref.modelID)
            const mdl: Provider.Model = {
              ...listed,
              providerID: ProviderV2.ID.make("vector-plan"),
              cost: { ...listed.cost, unpriced: true },
            }
            const msg: SessionV1.Assistant = {
              id: MessageID.ascending(),
              role: "assistant",
              sessionID: chat.id,
              mode: "build",
              agent: "build",
              path: { cwd: path.resolve(dir), root: path.resolve(dir) },
              cost: 0,
              tokens: { total: 0, input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              modelID: mdl.id,
              providerID: mdl.providerID,
              parentID: parent.id,
              time: { created: Date.now() },
            }
            yield* session.updateMessage(msg)
            const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model: mdl })
            const run = yield* handle
              .process({
                user: {
                  id: parent.id,
                  sessionID: chat.id,
                  role: "user",
                  time: parent.time,
                  agent: parent.agent,
                  model: { providerID: mdl.providerID, modelID: mdl.id },
                } satisfies SessionV1.User,
                sessionID: chat.id,
                model: mdl,
                agent: agent(),
                system: [],
                messages: [{ role: "user", content: outcome }],
                tools: {},
              })
              .pipe(Effect.forkChild)
            if (outcome === "stopped") {
              yield* waitFor(
                MessageV2.parts(msg.id).pipe(
                  Effect.map((parts) => parts.find((part) => part.type === "text")),
                  Effect.provideService(Database.Service, database),
                ),
                "the step never streamed",
              )
              yield* Fiber.interrupt(run)
              yield* Fiber.await(run)
            }
            if (outcome !== "stopped") yield* Fiber.join(run)

            const saved = yield* MessageV2.get({ sessionID: chat.id, messageID: msg.id })
            const finished = saved.parts.filter((part) => part.type === "step-finish")
            expect(finished).toHaveLength(1)
            // The step keeps its tokens, for compaction and the context meter, beside the flag; it is never priced.
            expect(finished[0]).toMatchObject({
              reason: outcome === "settled" ? "stop" : outcome === "fail" ? "error" : "abort",
              cost: 0,
              unpriced: true,
              billing: "codium",
              tokens: { input: 1_000 },
            })
            expect(saved.info).toMatchObject({ role: "assistant", cost: 0, unpriced: true, billing: "codium" })
            expect(yield* guard.snapshot(chat.id)).toMatchObject({
              costKind: "codium",
              codiumSteps: 1,
              unpricedSteps: 0,
              spentUsd: 0,
            })
            expect(yield* session.get(chat.id)).toMatchObject({
              cost: 0,
              unpricedSteps: 1,
              codiumSteps: 1,
              tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            })
          }),
        { trusted: true, config: cfg },
      ),
  )
}

// The transport is the real AI SDK against the local HTTP fixture. These tests count provider requests, not just
// admission callbacks, and deliberately request SDK retries to verify guarded attempts cannot hide another call.
const admissionTurn = Effect.fn("test.admissionTurn")(function* (
  dir: string,
  sessionID: SessionID,
  accepted?: () => void,
) {
  const { processors, provider } = yield* boot()
  const parent = yield* user(sessionID, "admission")
  const msg = yield* assistant(sessionID, parent.id, path.resolve(dir))
  const model = yield* provider.getModel(ref.providerID, ref.modelID)
  const handle = yield* processors.create({ assistantMessage: msg, sessionID, model })
  return {
    handle,
    model,
    run: handle.process({
      user: {
        id: parent.id,
        sessionID,
        role: "user",
        time: parent.time,
        agent: "build",
        model: ref,
      },
      sessionID,
      model,
      agent: agent(),
      system: [],
      messages: [{ role: "user", content: "admission" }],
      tools: {},
      retries: 3,
      accepted,
    }),
  }
})

for (const scenario of [
  { label: "a terminal step missing usage", runner: itProviderError },
  { label: "a failed streaming step missing usage", runner: itFragmentFailure },
]) {
  scenario.runner.live(`session.processor accounting keeps ${scenario.label} uncertain on a priced model`, () =>
    provideTmpdirInstance(
      (dir) =>
        Effect.gen(function* () {
          const session = yield* Session.Service
          const guard = yield* SpendGuard.Service
          const chat = yield* session.create({})
          yield* guard.begin(chat.id, { usd: 1, unpricedSteps: 1 })
          const turn = yield* admissionTurn(dir, chat.id)
          yield* turn.run
          const stored = yield* MessageV2.get({ sessionID: chat.id, messageID: turn.handle.message.id })
          const steps = stored.parts.filter((part) => part.type === "step-finish")
          expect(steps).toHaveLength(1)
          expect(steps[0]).toMatchObject({ cost: 0, unpriced: true })
          expect(stored.info).toMatchObject({ cost: 0, unpriced: true })
          expect((yield* session.get(chat.id)).unpricedSteps).toBe(1)
          expect(yield* guard.snapshot(chat.id)).toMatchObject({
            costKind: "priced",
            spentUsd: 0,
            steps: 1,
            unpricedSteps: 1,
          })
          expect((yield* guard.stopped(chat.id))?.reason).toBe("unpriced")
        }),
      {
        trusted: true,
        config: {
          provider: {
            lmstudio: {
              ...cfg.provider.lmstudio,
              models: {
                "test-model": { ...cfg.provider.lmstudio.models["test-model"], cost: { input: 3, output: 15 } },
              },
            },
          },
        },
      },
    ),
  )
}

for (const selected of [
  { cost: 0, catalog: false },
  { cost: 0.03, catalog: false },
  { cost: 0, catalog: true },
  { cost: 0.03, catalog: true },
]) {
  const cost = selected.cost
  itGateway.live(
    `session.processor accounting preserves a metadata-only gateway bill of $${cost} with catalog=${selected.catalog}`,
    () =>
      provideTmpdirInstance(
        (dir) =>
          Effect.gen(function* () {
            const { session, processors, provider } = yield* boot()
            const guard = yield* SpendGuard.Service
            const chat = yield* session.create({})
            const parent = yield* user(chat.id, String(cost))
            const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
            const listed = yield* provider.getModel(ref.providerID, ref.modelID)
            const model = {
              ...listed,
              cost: selected.catalog
                ? { input: 2, output: 10, cache: { read: 0.1, write: 2.5 } }
                : { ...listed.cost, unpriced: true },
            }
            const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model })
            yield* guard.begin(chat.id, { usd: 1, unpricedSteps: 1 })
            yield* handle.process({
              user: { ...parent, model: ref },
              sessionID: chat.id,
              model,
              agent: agent(),
              system: [],
              messages: [{ role: "user", content: String(cost) }],
              tools: {},
            })
            const stored = yield* MessageV2.get({ sessionID: chat.id, messageID: msg.id })
            expect(stored.info).toMatchObject({ cost, unpriced: true })
            expect(stored.parts.find((part) => part.type === "step-finish")).toMatchObject({ cost, unpriced: true })
            expect(yield* guard.snapshot(chat.id)).toMatchObject({
              costKind: "priced",
              spentUsd: cost,
              steps: 1,
              unpricedSteps: 0,
            })
            expect(yield* guard.stopped(chat.id)).toBeUndefined()
          }),
        {
          trusted: true,
          config: {
            provider: {
              lmstudio: {
                ...cfg.provider.lmstudio,
                options: { ...cfg.provider.lmstudio.options, baseURL: "https://example.invalid/v1" },
              },
            },
          },
        },
      ),
  )
}

it.live("unsettled accounting: accepted ordinary HTTP cancellation before a chunk remains durably unknown", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session, processors } = yield* boot()
        const guard = yield* SpendGuard.Service
        yield* llm.push(raw({ head: [], hang: true }))
        const chat = yield* session.create({})
        yield* guard.begin(chat.id, { usd: 1, unpricedSteps: 1 })
        const accepted = defer<void>()
        const turn = yield* admissionTurn(dir, chat.id, () => accepted.resolve())
        const fiber = yield* turn.run.pipe(Effect.forkChild)
        yield* Effect.promise(() => accepted.promise).pipe(Effect.timeout("5 seconds"))
        yield* Fiber.interrupt(fiber)
        yield* Fiber.await(fiber)
        yield* processors.settle(chat.id)
        expect(yield* llm.calls).toBe(1)
        const stored = yield* MessageV2.get({ sessionID: chat.id, messageID: turn.handle.message.id })
        expect(stored.info).toMatchObject({ cost: 0, unpriced: true })
        expect(stored.parts.filter((part) => part.type === "step-finish")).toMatchObject([
          { cost: 0, unpriced: true, reason: "abort" },
        ])
        expect(yield* session.get(chat.id)).toMatchObject({ cost: 0, unpricedSteps: 1 })
        expect(yield* guard.snapshot(chat.id)).toMatchObject({ spentUsd: 0, steps: 1, unpricedSteps: 1 })
        expect((yield* guard.stopped(chat.id))?.reason).toBe("unpriced")
        yield* processors.settle(chat.id)
        expect(
          (yield* MessageV2.parts(turn.handle.message.id)).filter((part) => part.type === "step-finish"),
        ).toHaveLength(1)
        expect(yield* session.get(chat.id)).toMatchObject({ cost: 0, unpricedSteps: 1 })
      }),
    { trusted: true, config: accountingCfg },
  ),
)

it.live("unsettled accounting: cancellation while queued before transport creates no billed or unknown attempt", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session } = yield* boot()
        const guard = yield* SpendGuard.Service
        const slots = yield* ModelSlots.Service
        const origin = new URL(llm.url).origin
        const chat = yield* session.create({})
        yield* guard.begin(chat.id, { usd: 1, unpricedSteps: 1 })
        const turn = yield* admissionTurn(dir, chat.id)
        yield* Effect.acquireUseRelease(
          Effect.promise(() => slots.acquire({ origin, permits: 1, priority: "user" })),
          () =>
            Effect.gen(function* () {
              const fiber = yield* turn.run.pipe(Effect.forkChild)
              yield* waitFor(
                Effect.sync(() => (slots.queue(origin).waiting === 1 ? true : undefined)),
                "request never entered the local model queue",
              )
              expect(yield* llm.calls).toBe(0)
              yield* Fiber.interrupt(fiber)
              yield* Fiber.await(fiber)
              const stored = yield* MessageV2.get({ sessionID: chat.id, messageID: turn.handle.message.id })
              expect(stored.info.role === "assistant" && stored.info.cost).toBe(0)
              expect(stored.info.role === "assistant" && stored.info.unpriced).not.toBe(true)
              expect(stored.parts.filter((part) => part.type === "step-finish")).toHaveLength(0)
              expect((yield* session.get(chat.id)).unpricedSteps ?? 0).toBe(0)
              expect((yield* guard.snapshot(chat.id))?.steps).toBe(0)
              expect(yield* llm.calls).toBe(0)
            }),
          (release) => Effect.sync(release),
        )
      }),
    { trusted: true, config: accountingCfg },
  ),
)

it.live("a turn that waits for a model server says so, and no longer once it is served", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session } = yield* boot()
        const slots = yield* ModelSlots.Service
        const status = yield* SessionStatus.Service
        const origin = new URL(llm.url).origin
        const chat = yield* session.create({})
        const turn = yield* admissionTurn(dir, chat.id)
        yield* llm.text("served")
        const release = yield* Effect.promise(() => slots.acquire({ origin, permits: 1, priority: "user" }))
        const fiber = yield* turn.run.pipe(Effect.forkChild)
        yield* waitFor(
          Effect.sync(() => (slots.queue(origin).waiting === 1 ? true : undefined)),
          "request never entered the local model queue",
        )
        // A wait that ends at once is never told.
        expect(yield* status.get(chat.id)).toEqual({ type: "busy" })
        const waiting = yield* waitFor(
          status.get(chat.id).pipe(Effect.map((item) => (item.type === "busy" ? item.waiting : undefined))),
          "the wait was never told",
        )
        expect(waiting).toEqual({ model: turn.model.name })
        release()
        yield* waitFor(
          status.get(chat.id).pipe(Effect.map((item) => (item.type === "busy" && item.waiting ? undefined : true))),
          "the wait never ended",
        )
        yield* Fiber.join(fiber)
        expect(yield* llm.calls).toBe(1)
      }),
    { trusted: true, config: accountingCfg },
  ),
)

it.live("unsettled accounting: rejected HTTP does not invent a charge or streamed step", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session } = yield* boot()
        const guard = yield* SpendGuard.Service
        yield* llm.error(400, { error: { message: "Rejected before generation", type: "invalid_request_error" } })
        const chat = yield* session.create({})
        yield* guard.begin(chat.id, { usd: 1, unpricedSteps: 1 })
        const turn = yield* admissionTurn(dir, chat.id)
        expect(yield* turn.run).toBe("stop")
        const stored = yield* MessageV2.get({ sessionID: chat.id, messageID: turn.handle.message.id })
        expect(stored.info.role === "assistant" && stored.info.cost).toBe(0)
        expect(stored.parts.filter((part) => part.type === "step-finish")).toHaveLength(0)
        expect((yield* session.get(chat.id)).unpricedSteps ?? 0).toBe(0)
        expect((yield* guard.snapshot(chat.id))?.steps).toBe(0)
        expect(yield* llm.calls).toBe(1)
      }),
    { trusted: true, config: accountingCfg },
  ),
)

it.live("unsettled accounting: explicit zero usage remains measured zero without duplicate projection", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session } = yield* boot()
        const guard = yield* SpendGuard.Service
        yield* llm.push(reply().text("Measured zero").usage({ input: 0, output: 0 }).stop())
        const chat = yield* session.create({})
        yield* guard.begin(chat.id, { usd: 1, unpricedSteps: 1 })
        const turn = yield* admissionTurn(dir, chat.id)
        expect(yield* turn.run).toBe("continue")
        const stored = yield* MessageV2.get({ sessionID: chat.id, messageID: turn.handle.message.id })
        expect(stored.info.role === "assistant" && stored.info.cost).toBe(0)
        expect(stored.info.role === "assistant" && stored.info.unpriced).not.toBe(true)
        const finished = stored.parts.find((part) => part.type === "step-finish")
        expect(finished).toBeDefined()
        if (finished) yield* session.updatePart(finished)
        expect((yield* session.get(chat.id)).unpricedSteps ?? 0).toBe(0)
        expect(yield* guard.snapshot(chat.id)).toMatchObject({ spentUsd: 0, steps: 1, unpricedSteps: 0 })
        expect(
          (yield* MessageV2.parts(turn.handle.message.id)).filter((part) => part.type === "step-finish"),
        ).toHaveLength(1)
        expect(yield* llm.calls).toBe(1)
      }),
    { trusted: true, config: accountingCfg },
  ),
)

it.live("session admission refusal stops before the provider without a retryable error", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session } = yield* boot()
        const chat = yield* session.create({})
        const turn = yield* admissionTurn(dir, chat.id)
        const calls: string[] = []
        expect(
          yield* turn.run.pipe(
            Effect.provideService(SessionAdmission.Current, {
              sessionID: chat.id,
              admit: () => {
                calls.push("admit")
                return undefined
              },
            }),
          ),
        ).toBe("stop")
        expect(calls).toEqual(["admit"])
        expect(yield* llm.calls).toBe(0)
        expect(turn.handle.message.error).toBeUndefined()
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session admission that is not decided yet is asked again, and sends nothing before that", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session } = yield* boot()
        yield* llm.push(reply().text("admitted").usage({ input: 10, output: 1 }).stop())
        const chat = yield* session.create({})
        const turn = yield* admissionTurn(dir, chat.id)
        const waiting = yield* Deferred.make<void>()
        const decided = yield* Deferred.make<void>()
        const order: string[] = []
        const fiber = yield* turn.run.pipe(
          Effect.provideService(SessionAdmission.Current, {
            sessionID: chat.id,
            admit: () => {
              order.push("admit")
              if (order.length === 1)
                return Deferred.succeed(waiting, undefined).pipe(Effect.andThen(Deferred.await(decided)))
              return { settle: () => order.push("settle") }
            },
          }),
          Effect.forkChild,
        )
        yield* Deferred.await(waiting)
        expect(yield* llm.calls).toBe(0)
        yield* Deferred.succeed(decided, undefined)
        expect(yield* Fiber.join(fiber)).toBe("continue")
        expect(order).toEqual(["admit", "admit", "settle"])
        expect(yield* llm.calls).toBe(1)
        expect(turn.handle.message.error).toBeUndefined()
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session admission hears of a retry pause when it starts, after the failed attempt is settled", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session } = yield* boot()
        yield* llm.push(httpError(503, { error: "temporary" }, { "retry-after": "20" }))
        const chat = yield* session.create({})
        const turn = yield* admissionTurn(dir, chat.id)
        const paused = yield* Deferred.make<void>()
        const order: string[] = []
        const fiber = yield* turn.run.pipe(
          Effect.provideService(SessionAdmission.Current, {
            sessionID: chat.id,
            admit: () => {
              order.push("admit")
              return { settle: () => order.push("settle") }
            },
            retrying: () => {
              order.push("retrying")
              Deferred.doneUnsafe(paused, Exit.void)
            },
          }),
          Effect.forkChild,
        )
        yield* Deferred.await(paused).pipe(Effect.timeout("10 seconds"))
        expect(order).toEqual(["admit", "settle", "retrying"])
        yield* Fiber.interrupt(fiber)
        expect(order).toEqual(["admit", "settle", "retrying"])
        expect(yield* llm.calls).toBe(1)
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session admission settles a failed attempt before retry and disables hidden SDK retries", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session } = yield* boot()
        yield* llm.error(503, { error: "temporary" })
        yield* llm.text("must remain unused")
        const chat = yield* session.create({})
        const turn = yield* admissionTurn(dir, chat.id)
        const order: string[] = []
        const settled: SessionAdmission.Settlement[] = []
        expect(
          yield* turn.run.pipe(
            Effect.provideService(SessionAdmission.Current, {
              sessionID: chat.id,
              admit: () => {
                order.push("admit")
                if (settled.length) return
                return {
                  settle: (result) => {
                    order.push("settle")
                    settled.push(result)
                  },
                }
              },
            }),
          ),
        ).toBe("stop")
        expect(order).toEqual(["admit", "settle", "admit"])
        expect(settled).toEqual([{ cost: 0, context: 0, cached: 0, complete: false }])
        expect(yield* llm.calls).toBe(1)
        expect(turn.handle.message.error).toBeUndefined()
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session admission settles interrupted HTTP work exactly once and isolates unrelated sessions", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session } = yield* boot()
        yield* llm.push(raw({ head: [], hang: true }))
        yield* llm.push(reply().text("unrelated").usage({ input: 10, output: 1 }).stop())
        const chat = yield* session.create({})
        const other = yield* session.create({})
        const turn = yield* admissionTurn(dir, chat.id)
        const unrelated = yield* admissionTurn(dir, other.id)
        const settled: SessionAdmission.Settlement[] = []
        const admitted: string[] = []
        const policy: SessionAdmission.Policy = {
          sessionID: chat.id,
          admit: (request) => {
            admitted.push(request.messageID)
            return { settle: (result) => settled.push(result) }
          },
        }
        const fiber = yield* turn.run.pipe(Effect.provideService(SessionAdmission.Current, policy), Effect.forkChild)
        yield* llm.wait(1)
        expect(yield* unrelated.run.pipe(Effect.provideService(SessionAdmission.Current, policy))).toBe("continue")
        yield* Fiber.interrupt(fiber)
        expect(admitted).toHaveLength(1)
        expect(settled).toHaveLength(1)
        expect(settled[0]).toMatchObject({ cost: 0, complete: false })
        expect(yield* llm.calls).toBe(2)
        yield* llm.push(reply().text("ordinary").usage({ input: 10, output: 1 }).stop())
        const ordinary = yield* admissionTurn(dir, chat.id)
        expect(yield* ordinary.run).toBe("continue")
        expect(admitted).toHaveLength(1)
        expect(settled).toHaveLength(1)
        expect(yield* llm.calls).toBe(3)
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

it.live("session admission settles reported complete usage once despite persisted snapshot updates", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const { session } = yield* boot()
        yield* llm.push(reply().text("complete").usage({ input: 10, output: 1 }).stop())
        const chat = yield* session.create({})
        const turn = yield* admissionTurn(dir, chat.id)
        const settled: SessionAdmission.Settlement[] = []
        expect(
          yield* turn.run.pipe(
            Effect.provideService(SessionAdmission.Current, {
              sessionID: chat.id,
              admit: () => ({ settle: (result) => settled.push(result) }),
            }),
          ),
        ).toBe("continue")
        expect(settled).toHaveLength(1)
        expect(settled[0]).toMatchObject({ complete: true, context: 10, cost: 0, usage: { totalTokens: 11 } })
        expect(yield* llm.calls).toBe(1)
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)

// The doom-loop check asks the session's agent (build's defaults ask doom_loop), so the pending asks show it.
const itAsks = testEffect(
  LayerNode.compile(
    LayerNode.group([
      root,
      Permission.node,
      LayerNode.make({ service: TestLLMServer, layer: TestLLMServer.layer, deps: [] }),
    ]),
    replacements,
  ),
)

// One assistant step that makes the same terminal call three times, answered by a stand-in terminal tool.
const repeatTerminal = Effect.fn("test.repeatTerminal")(function* (
  dir: string,
  llm: TestLLMServer["Service"],
  input: Record<string, string>,
) {
  const { processors, session, provider } = yield* boot()
  yield* llm.push(reply().tool("terminal", input).tool("terminal", input).tool("terminal", input))
  const chat = yield* session.create({})
  const parent = yield* user(chat.id, "terminal")
  const msg = yield* assistant(chat.id, parent.id, path.resolve(dir))
  const mdl = yield* provider.getModel(ref.providerID, ref.modelID)
  const handle = yield* processors.create({ assistantMessage: msg, sessionID: chat.id, model: mdl })
  const run = yield* handle
    .process({
      user: {
        id: parent.id,
        sessionID: chat.id,
        role: "user",
        time: parent.time,
        agent: parent.agent,
        model: { providerID: ref.providerID, modelID: ref.modelID },
      } satisfies SessionV1.User,
      sessionID: chat.id,
      model: mdl,
      agent: agent(),
      system: [],
      messages: [{ role: "user", content: "terminal" }],
      tools: {
        terminal: tool({
          description: "Terminal",
          inputSchema: z.object({ action: z.string(), id: z.string(), text: z.string().optional() }),
          execute: async () => ({ title: "Terminal", output: "cursor=0", metadata: {} }),
        }),
      },
    })
    .pipe(Effect.forkChild)
  return { run, msg }
})

itAsks.live("session.processor polling a terminal with the same call is progress, not a doom loop", () =>
  provideTmpdirServer(
    ({ dir, llm }) =>
      Effect.gen(function* () {
        const permission = yield* Permission.Service
        const polled = yield* repeatTerminal(dir, llm, { action: "read", id: "pty_1" })
        expect(yield* Fiber.join(polled.run)).toBe("continue")
        expect(yield* permission.list()).toEqual([])
        const parts = yield* MessageV2.parts(polled.msg.id)
        expect(parts.filter((part) => part.type === "tool" && part.state.status === "completed")).toHaveLength(3)

        // The same input typed three times is not polling: it still asks.
        const typed = yield* repeatTerminal(dir, llm, { action: "type", id: "pty_1", text: "y" })
        const asked = yield* waitFor(
          permission.list().pipe(Effect.map((list) => list.find((item) => item.permission === "doom_loop"))),
          "doom_loop was not asked",
        )
        expect(asked.patterns).toEqual(["terminal"])
        yield* permission.reply({ requestID: asked.id, reply: "once" })
        yield* Fiber.join(typed.run)
      }),
    { trusted: true, config: (url) => providerCfg(url) },
  ),
)
