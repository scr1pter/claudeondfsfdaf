import { afterEach, describe, expect } from "bun:test"
import { LayerNode } from "@vectordevai/core/effect/layer-node"
import { ProviderV2 } from "@vectordevai/core/provider"
import { ModelV2 } from "@vectordevai/core/model"
import { Effect, Exit, Fiber, Layer, Queue } from "effect"
import { PlanEnterTool } from "../../src/tool/plan"
import { Question } from "../../src/question"
import { Session } from "@/session/session"
import { Provider } from "@/provider/provider"
import { Agent } from "../../src/agent/agent"
import { Truncate } from "@/tool/truncate"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { MessageID, PartID, type SessionID } from "../../src/session/schema"
import { SessionMemory } from "../../src/session/memory"
import { testEffect } from "../lib/effect"
import { disposeAllInstances } from "../fixture/fixture"

afterEach(async () => {
  await disposeAllInstances()
})

const chosen = { providerID: ProviderV2.ID.make("anthropic"), modelID: ModelV2.ID.make("claude-sonnet-4-20250514") }
const fallback = { providerID: ProviderV2.ID.make("openai"), modelID: ModelV2.ID.make("gpt-5") }

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([Question.node, Session.node, Provider.node, EventV2Bridge.node, Truncate.node, Agent.node]),
    [[Provider.node, Layer.mock(Provider.Service)({ defaultModel: () => Effect.succeed(fallback) })]],
  ),
)

const context = (sessionID: SessionID) => ({
  sessionID,
  messageID: MessageID.make("msg_plan-enter-call"),
  callID: "plan-enter-call",
  agent: "build",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.void,
})

const pending = Effect.fn("PlanEnterTest.pending")(function* (question: Question.Interface) {
  const events = yield* EventV2Bridge.Service
  const asked = yield* Queue.unbounded<void>()
  const off = yield* events.listen((event) => {
    if (event.type === Question.Event.Asked.type) Queue.offerUnsafe(asked, undefined)
    return Effect.void
  })
  yield* Effect.addFinalizer(() => off)

  for (;;) {
    const item = (yield* question.list())[0]
    if (item) return item
    yield* Queue.take(asked).pipe(Effect.timeout("2 seconds"))
  }
})

/** A session whose last user message ran on `chosen`, with the model the user picked. */
const started = Effect.fn("PlanEnterTest.started")(function* () {
  const sessions = yield* Session.Service
  const session = yield* sessions.create({ title: "Plan enter" })
  const id = MessageID.ascending()
  yield* sessions.updateMessage({
    id,
    sessionID: session.id,
    role: "user",
    time: { created: Date.now() },
    agent: "build",
    model: chosen,
    selected: chosen,
  })
  yield* sessions.updatePart({
    id: PartID.ascending(),
    messageID: id,
    sessionID: session.id,
    type: "text",
    text: "Rework the storage layer",
  })
  return session
})

describe("tool.plan_enter", () => {
  it.instance("on Yes, hands the session to the plan agent with the last user's model", () =>
    Effect.gen(function* () {
      const question = yield* Question.Service
      const sessions = yield* Session.Service
      const session = yield* started()
      const tool = yield* (yield* PlanEnterTool).init()

      const fiber = yield* tool.execute({}, context(session.id)).pipe(Effect.forkScoped)
      const item = yield* pending(question)
      expect(item.questions[0]?.question).toStartWith(
        "Would you like to switch to the plan agent and create a plan saved to ",
      )
      expect(item.questions[0]?.custom).toBe(false)
      expect(item.questions[0]?.options.map((option) => option.label)).toEqual(["Yes", "No"])
      yield* question.reply({ requestID: item.id, answers: [["Yes"]] })
      const result = yield* Fiber.join(fiber)
      expect(result.title).toBe("Switching to plan agent")

      const last = (yield* sessions.messages({ sessionID: session.id })).at(-1)
      expect(last?.info.role).toBe("user")
      expect(last?.info.role === "user" && last.info.agent).toBe("plan")
      expect(last?.info.role === "user" && last.info.model).toEqual(chosen)
      expect(last?.info.role === "user" && last.info.selected).toEqual(chosen)
      expect(last?.parts).toHaveLength(1)
      expect(last?.parts[0]?.type === "text" && last.parts[0].synthetic).toBe(true)
      expect(last?.parts[0]?.type === "text" && last.parts[0].text).toContain("plan mode")
    }),
  )

  it.instance("on No, fails as a dismissed question and leaves the session as it was", () =>
    Effect.gen(function* () {
      const question = yield* Question.Service
      const sessions = yield* Session.Service
      const session = yield* started()
      const tool = yield* (yield* PlanEnterTool).init()

      const fiber = yield* tool.execute({}, context(session.id)).pipe(Effect.exit, Effect.forkScoped)
      const item = yield* pending(question)
      yield* question.reply({ requestID: item.id, answers: [["No"]] })
      const exit = yield* Fiber.join(fiber)
      expect(Exit.isFailure(exit)).toBe(true)
      expect(String(Exit.isFailure(exit) && exit.cause)).toContain("QuestionRejectedError")

      const messages = yield* sessions.messages({ sessionID: session.id })
      expect(messages).toHaveLength(1)
      expect(messages[0]?.info.role === "user" && messages[0].info.agent).toBe("build")
    }),
  )

  it.instance("when the question times out, says so and leaves the session as it was", () =>
    Effect.gen(function* () {
      const question = yield* Question.Service
      const sessions = yield* Session.Service
      const session = yield* started()
      const tool = yield* (yield* PlanEnterTool).init()

      const fiber = yield* tool.execute({}, context(session.id)).pipe(Effect.forkScoped)
      const item = yield* pending(question)
      expect(yield* question.expire(item.id)).toBe(true)
      const result = yield* Fiber.join(fiber)
      expect(result.output).toBe(Question.TIMED_OUT)

      expect(yield* sessions.messages({ sessionID: session.id })).toHaveLength(1)
    }),
  )

  it.instance("a plan_enter call brings nothing from outside into the session", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const session = yield* started()
      const user = (yield* sessions.messages({ sessionID: session.id }))[0]!.info.id
      const assistant = MessageID.ascending()
      yield* sessions.updateMessage({
        id: assistant,
        sessionID: session.id,
        role: "assistant",
        parentID: user,
        mode: "build",
        agent: "build",
        path: { cwd: "/", root: "/" },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        modelID: chosen.modelID,
        providerID: chosen.providerID,
        time: { created: Date.now() },
      })
      yield* sessions.updatePart({
        id: PartID.ascending(),
        messageID: assistant,
        sessionID: session.id,
        type: "tool",
        callID: "plan-enter-call",
        tool: "plan_enter",
        state: {
          status: "completed",
          input: {},
          output: "User approved switching to plan agent. Wait for further instructions.",
          title: "Switching to plan agent",
          metadata: {},
          time: { start: 0, end: 1 },
        },
      })

      expect(SessionMemory.taint(yield* sessions.messages({ sessionID: session.id }))).toBeUndefined()
    }),
  )
})
