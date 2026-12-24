import { describe, expect } from "bun:test"
import { Effect, Fiber, Schedule } from "effect"
import { SessionV1 } from "@vectordevai/schema/session-v1"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { EventV2Bridge } from "@/event-v2-bridge"
import { SessionPrompt } from "@/session/prompt"
import type { SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { testEffect } from "../lib/effect"
import { raw, TestLLMServer } from "../lib/llm-server"
import { layer, planned, project, say, tools, view } from "../lib/plan"

const it = testEffect(layer)
const request = { op: { op: "request" }, agent: "plan" }
const PLAN = {
  title: 'Warn "early"',
  goal: "Say so",
  steps: [
    { title: "Find it", files: [{ path: "kept.txt" }, { path: "../outside.txt" }] },
    { title: "Fix it", description: "In } one place" },
  ],
}
const text = JSON.stringify(PLAN)

const call = (name: string, pieces: string[]) => [
  { choices: [{ delta: { role: "assistant" } }] },
  {
    choices: [
      { delta: { tool_calls: [{ index: 0, id: "call_p", type: "function", function: { name, arguments: "" } }] } },
    ],
  },
  ...pieces.map((piece) => ({
    choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: piece } }] } }],
  })),
]
const pieces = (value: string, size: number) =>
  Array.from({ length: Math.ceil(value.length / size) }, (_, index) => value.slice(index * size, (index + 1) * size))

/** The drafts of one session, in the order a window gets them. */
const watched = Effect.fnUntraced(function* (sessionID: SessionID) {
  const events = yield* EventV2Bridge.Service
  const lines: string[] = []
  const stop = yield* events.listen((event) =>
    Effect.sync(() => {
      if (event.type !== SessionV1.Event.PartDelta.type) return
      const data = event.data as { sessionID: string; field: string; delta: string }
      if (data.sessionID === sessionID && data.field === SessionPlan.DRAFT_FIELD) lines.push(data.delta)
    }),
  )
  yield* Effect.addFinalizer(() => stop)
  return lines
})
const parsed = (lines: string[]): SessionPlan.Draft[] => lines.map((line) => JSON.parse(line))

describe("a plan while it is written", () => {
  it.instance(
    "each finished title, goal and step is sent once it is whole, and nothing of it is stored",
    () =>
      Effect.gen(function* () {
        const { llm } = yield* project()
        const chat = yield* (yield* Session.Service).create({ title: "Draft" })
        const lines = yield* watched(chat.id)
        yield* llm.push(
          raw({
            chunks: call("plan_write", pieces(text, 3)),
            tail: [{ choices: [{ delta: {}, finish_reason: "tool_calls" }] }],
          }),
        )
        yield* llm.text("The plan is ready.")
        yield* say(chat.id, "Plan the change", request)

        const drafts = parsed(lines)
        expect(lines.every((line) => line.endsWith("\n"))).toBe(true)
        expect(drafts[0]).toEqual({ title: PLAN.title, steps: [] })
        expect(drafts[1]).toEqual({ title: PLAN.title, goal: PLAN.goal, steps: [] })
        expect(drafts[2]?.steps).toEqual([
          {
            id: "draft_1",
            title: "Find it",
            description: "",
            files: [{ path: "kept.txt", isNew: false }],
            substeps: [],
          },
        ])
        expect(drafts.at(-1)?.steps.map((step) => step.title)).toEqual(["Find it", "Fix it"])
        // Far fewer than the pieces it came in.
        expect(drafts.length).toBeLessThanOrEqual(6)
        const stored = yield* (yield* Session.Service).messages({ sessionID: chat.id })
        expect(JSON.stringify(stored)).not.toContain("draft_1")
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "stopped at every kind of place, no plan is saved and nothing waits for approval",
    () =>
      Effect.gen(function* () {
        const { llm } = yield* project()
        const sessions = yield* Session.Service
        const prompts = yield* SessionPrompt.Service
        const places = [
          { at: 1, title: undefined, steps: 0 },
          { at: text.indexOf("early"), title: undefined, steps: 0 },
          { at: text.indexOf(',"goal"'), title: PLAN.title, steps: 0 },
          { at: text.indexOf("kept"), title: PLAN.title, steps: 0 },
          { at: text.indexOf(',{"title":"Fix it"'), title: PLAN.title, steps: 1 },
          { at: text.length - 3, title: PLAN.title, steps: 1 },
          { at: text.length - 1, title: PLAN.title, steps: 2 },
        ]
        for (const place of places) {
          const chat = yield* sessions.create({ title: "Stop" })
          const lines = yield* watched(chat.id)
          yield* llm.push(raw({ chunks: call("plan_write", [text.slice(0, place.at)]), hang: true }))
          const run = yield* say(chat.id, "Plan the change", request).pipe(Effect.forkChild)
          const written = sessions
            .messages({ sessionID: chat.id })
            .pipe(Effect.map((list) => tools(list).some((part) => part.tool === "plan_write")))
          yield* written.pipe(
            Effect.repeat({ until: (value) => value, schedule: Schedule.spaced("10 millis") }),
            Effect.timeout("10 seconds"),
          )
          yield* Effect.suspend(() => Effect.succeed(!!parsed(lines).at(-1))).pipe(
            Effect.repeat({ until: (value) => value === !!place.title, schedule: Schedule.spaced("10 millis") }),
            Effect.timeout("10 seconds"),
          )
          yield* prompts.cancel(chat.id)
          yield* Fiber.await(run)

          const last = parsed(lines).at(-1)
          expect([last?.title, last?.steps.length ?? 0]).toEqual([place.title, place.steps])
          const after = yield* view(chat.id)
          expect([after.state, after.plan]).toEqual(["empty", undefined])
          expect(tools(yield* sessions.messages({ sessionID: chat.id })).map((part) => part.state.status)).toEqual([
            "error",
          ])
        }
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a stream that breaks off and is tried again starts a new draft, and only the whole plan is saved",
    () =>
      Effect.gen(function* () {
        const { llm } = yield* project()
        const chat = yield* (yield* Session.Service).create({ title: "Retry" })
        const lines = yield* watched(chat.id)
        // The connection breaks once the first half has arrived.
        const arrived = async (): Promise<void> => {
          if (lines.length >= 3) return
          await Bun.sleep(10)
          return arrived()
        }
        yield* llm.push(
          raw({
            chunks: call("plan_write", pieces(text.slice(0, text.indexOf("Fix it")), 20)),
            wait: arrived(),
            error: new Error("connection lost"),
          }),
        )
        const plan = yield* planned(chat.id)
        expect(plan.title).toBe("A plan")
        expect(parsed(lines).map((item) => item.title)).toContain(PLAN.title)
        expect(parsed(lines).at(-1)).toMatchObject({ title: "A plan", goal: "The goal", steps: [{}, {}] })
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "a stopped draft leaves the plan that waited as it was",
    () =>
      Effect.gen(function* () {
        const { llm } = yield* project()
        const chat = yield* (yield* Session.Service).create({ title: "Again" })
        const plan = yield* planned(chat.id)
        const lines = yield* watched(chat.id)
        yield* llm.push(raw({ chunks: call("plan_write", [text.slice(0, -4)]), hang: true }))
        const run = yield* say(chat.id, "Another way", request).pipe(Effect.forkChild)
        yield* Effect.suspend(() => Effect.succeed(lines.length)).pipe(
          Effect.repeat({ until: (value) => value > 0, schedule: Schedule.spaced("10 millis") }),
          Effect.timeout("10 seconds"),
        )
        yield* (yield* SessionPrompt.Service).cancel(chat.id)
        yield* Fiber.await(run)
        const after = yield* view(chat.id)
        expect([after.state, after.plan?.version]).toEqual(["ready", plan.version])
      }),
    { git: true },
    60_000,
  )

  it.instance(
    "outside Plan mode a call of that name sends no draft",
    () =>
      Effect.gen(function* () {
        const { llm } = yield* project()
        const chat = yield* (yield* Session.Service).create({ title: "Build" })
        const lines = yield* watched(chat.id)
        yield* llm.tool("plan_write", PLAN)
        yield* llm.text("done")
        yield* say(chat.id, "Do it")
        expect(lines).toEqual([])
      }),
    { git: true },
    60_000,
  )
})
