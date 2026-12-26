import { describe, expect, test } from "bun:test"
import type { Computer } from "@vectordevai/schema/computer"
import type { QuestionRequest } from "@vectordevai/sdk/v2"
import type { TaskAgent, TaskCard } from "@/features/background-tasks/subagent-model"
import {
  countsOf,
  duration,
  handsCard,
  handsOutcome,
  inlineQuestion,
  kindOf,
  segments,
  size,
  withSample,
} from "./model"

const agent = (input: Partial<TaskAgent> = {}): TaskAgent => ({
  key: "a",
  agent: "general",
  kind: "subagent",
  custom: false,
  label: "Subagent",
  title: "Task",
  status: "running",
  background: true,
  ...input,
})
const card = (agents: TaskAgent[], input: Partial<TaskCard> = {}): TaskCard => ({
  key: "batch:one",
  title: "Task",
  description: "",
  kindLabel: "Subagent",
  status: "running",
  live: true,
  agents,
  phases: [],
  ...input,
})

describe("figures", () => {
  test("a whole minute or hour drops its empty seconds or minutes", () => {
    expect([60_000, 108_000, 150_000, 38_000, 3_600_000, 3_840_000].map(duration)).toEqual([
      "1m",
      "1m 48s",
      "2m 30s",
      "38s",
      "1h",
      "1h 04m",
    ])
    expect(duration(undefined)).toBe("—")
  })

  test("sizes carry a decimal only when it is not zero", () => {
    expect([512, 18 * 1024, 1536, 2.1 * 1024 * 1024].map(size)).toEqual(["512 B", "18 KB", "1.5 KB", "2.1 MB"])
  })
})

describe("kindOf", () => {
  test("specialists only when every agent is one", () => {
    const specialist = agent({ kind: "specialist" })
    expect(kindOf(card([specialist, specialist]))).toBe("Subagent specialist")
    expect(kindOf(card([specialist, agent()]))).toBe("Subagent")
    expect(kindOf(card([]))).toBe("Subagent")
  })

  test("a workflow and an outside agent keep their label", () => {
    expect(kindOf(card([agent()], { runID: "wfr", kindLabel: "Workflow" }))).toBe("Workflow")
    expect(kindOf(card([agent()], { kindLabel: "External agent" }))).toBe("External agent")
    // The app never says "Team".
    expect(kindOf(card([agent()], { kindLabel: "Team" }))).toBe("Subagent")
  })
})

test("one agent has no helper count", () => {
  expect(countsOf(card([agent()]))).toBeUndefined()
  expect(countsOf(card([agent(), agent({ key: "b" })]))?.count).toBe(2)
})

describe("segments", () => {
  const stage = { done: 2, failed: 0, skipped: 0, running: 1, waiting: 0 }
  test("one mark per agent while they fit", () => {
    expect(segments({ ...stage, total: 4 }).map((item) => item.kind)).toEqual(["done", "done", "running", "pending"])
  })
  test("a long stage draws shares instead", () => {
    expect(segments({ ...stage, total: 40 })).toEqual([
      { kind: "done", grow: 2 },
      { kind: "running", grow: 1 },
      { kind: "pending", grow: 37 },
    ])
  })
  test("counts past a too small total still show", () => {
    expect(segments({ ...stage, total: 1 })).toHaveLength(3)
  })
})

describe("handsCard", () => {
  const state = (
    phase: Computer.ComputerPhase,
    queue: Computer.ComputerState["queue"] = [],
  ): Computer.ComputerState => ({
    phase,
    backend: "local-macos",
    mode: "foreground",
    holder: { sessionID: "ses_other", directory: "/repo", title: "Other task", startedAt: 1, actions: 2 },
    apps: [],
    queue,
    escStops: true,
    stopChord: "Esc",
    lease: 1,
    reduceMotion: false,
  })

  test("another conversation's live run is named; its own is not", () => {
    expect(handsCard(state("working"), "ses_mine")).toMatchObject({ from: "Other task", card: { kind: "holder" } })
    expect(handsCard(state("working"), "ses_other")?.from).toBeUndefined()
  })
  test("another conversation's ended run is not shown", () => {
    expect(handsCard(state("done"), "ses_mine")).toBeUndefined()
    expect(handsCard(state("done"), "ses_other")?.card.kind).toBe("holder")
  })
  test("a conversation that waits for the computer sees that it waits", () => {
    expect(handsCard(state("working", [{ sessionID: "ses_mine", title: "Mine" }]), "ses_mine")?.card.kind).toBe(
      "queued",
    )
  })
  test("nothing holds the computer", () => {
    expect(handsCard(undefined, "ses_mine")).toBeUndefined()
    expect(handsCard({ ...state("ready"), holder: undefined }, "ses_mine")).toBeUndefined()
  })

  // The desktop forgets the holder as it says how the run ended.
  const gone = (phase: Computer.ComputerPhase) => ({ ...state(phase), holder: undefined })
  const press = (app?: string) => {
    const shown = handsCard(state("working"), "ses_mine")
    if (shown?.card.kind !== "holder") throw new Error("no holder")
    return { card: shown.card, at: 5, app }
  }
  const acted = (actions: number) => ({ ...state("working"), holder: { ...state("working").holder!, actions } })
  test("a run is over by the person's Stop only if it did not finish by itself first", () => {
    expect(handsOutcome(acted(3), press())).toBe("running")
    expect(handsOutcome(gone("stopped"), press())).toBe("over")
    expect(handsOutcome(gone("off"), press())).toBe("over")
    expect(handsOutcome(gone("done"), press())).toBe("none")
  })
  test("a run that goes on after Deny did not stop because of it", () => {
    expect(handsOutcome(state("working"), press("Notes"))).toBe("running")
    expect(handsOutcome(gone("done"), press("Notes"))).toBe("over")
    expect(handsOutcome(acted(3), press("Notes"))).toBe("none")
  })
  test("another run is not the one that was stopped", () => {
    const next = { ...state("working"), holder: { ...state("working").holder!, startedAt: 9 } }
    expect(handsOutcome(next, press())).toBe("none")
    expect(handsOutcome(next, press("Notes"))).toBe("none")
  })
})

describe("inlineQuestion", () => {
  const request = (input: Partial<QuestionRequest["questions"][number]> = {}): QuestionRequest => ({
    id: "que_1",
    sessionID: "ses_1",
    questions: [{ question: "Which?", header: "Pick", options: [{ label: "A", description: "" }], ...input }],
  })
  const waiting = agent({ status: "waiting", waiting: { kind: "question", since: 1 } })

  test("one plain choice is answered on the card", () => {
    expect(inlineQuestion(waiting, [request()])).toEqual({
      id: "que_1",
      text: "Which?",
      options: [{ label: "A", description: "" }],
    })
  })
  test("anything else is answered in the conversation", () => {
    expect(inlineQuestion(waiting, [request({ multiple: true })])).toBeUndefined()
    expect(inlineQuestion(waiting, [request({ options: [] })])).toBeUndefined()
    expect(inlineQuestion(waiting, [request(), { ...request(), id: "que_2" }])).toBeUndefined()
    const two = request()
    expect(inlineQuestion(waiting, [{ ...two, questions: [...two.questions, ...two.questions] }])).toBeUndefined()
    expect(inlineQuestion(waiting, undefined)).toBeUndefined()
  })
  test("a permission is never offered as a question", () => {
    const asks = agent({ status: "waiting", waiting: { kind: "permission", since: 1 } })
    expect(inlineQuestion(asks, [request()])).toBeUndefined()
  })
})

test("without the dev sample a card is the engine's own", () => {
  const own = card([agent()])
  expect(withSample(own, undefined)).toBe(own)
  expect(withSample(own, { cards: { "batch:other": { title: "x", description: "", phases: [] } } })).toBe(own)
})
