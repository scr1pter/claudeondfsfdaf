import { describe, expect, test } from "bun:test"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import {
  addFile,
  alsoChanged,
  dragPlace,
  finishEdit,
  moveStep,
  placeOf,
  projectPath,
  sameSteps,
  stepLook,
  substepLook,
  writing,
} from "./plan-model"

const step = (id: string, input: Partial<SessionPlan.Step> = {}): SessionPlan.Step => ({
  id,
  title: `Step ${id}`,
  description: "",
  files: [],
  substeps: [],
  ...input,
})
const plan = { version: "v1", title: "A plan", goal: "The goal", steps: [step("a"), step("b"), step("c")] }

describe("markers", () => {
  test("a stopped run marks the step it ended at, and no other", () => {
    const view = { state: "stopped" as const, current: "b", status: { a: "done" as const, b: "running" as const } }
    expect(["a", "b", "c"].map((id) => stepLook(view, id))).toEqual(["done", "stopped", "pending"])
  })

  test("a failed step stays failed after the run stops", () => {
    expect(stepLook({ state: "stopped", current: "a", status: { a: "failed" } }, "a")).toBe("failed")
  })

  test("an approved run whose first step has not begun shows no running step", () => {
    expect(stepLook({ state: "running", current: "a", status: {} }, "a")).toBe("pending")
  })

  test("sub-steps follow their step", () => {
    const looks = (look: Parameters<typeof substepLook>[0], reached?: number) =>
      [0, 1, 2].map((index) => substepLook(look, index, reached))
    expect(looks("pending")).toEqual(["pending", "pending", "pending"])
    expect(looks("running")).toEqual(["running", "pending", "pending"])
    expect(looks("running", 1)).toEqual(["done", "running", "pending"])
    expect(looks("stopped", 1)).toEqual(["done", "pending", "pending"])
    expect(looks("done", 1)).toEqual(["done", "done", "done"])
    expect(looks("skipped")).toEqual(["pending", "pending", "pending"])
  })
})

test("alsoChanged leaves out the files the plan names", () => {
  const named = { ...plan, steps: [step("a", { files: [{ path: "src/a.ts", isNew: false }] })] }
  expect(alsoChanged({ plan: named, changed: ["src/a.ts", "src/b.ts"] })).toEqual(["src/b.ts"])
})

describe("files", () => {
  test("a path inside the project is written the plan's way", () => {
    expect(projectPath(" ./src//app.ts ")).toBe("src/app.ts")
    expect(projectPath("src\\app.ts")).toBe("src/app.ts")
    expect(projectPath("src/..name.ts")).toBe("src/..name.ts")
  })

  test("a path that leaves the project, or names no file, is refused", () => {
    for (const path of [
      "",
      "  ",
      ".",
      "/etc/hosts",
      "~/notes",
      "C:\\a.ts",
      "file:///a",
      "../a.ts",
      "a/../../b",
      "a\\..\\b",
      "src/",
      "a\nb",
    ])
      expect(projectPath(path)).toBeUndefined()
    expect(projectPath("a".repeat(SessionPlan.LIMITS.text + 1))).toBeUndefined()
  })

  test("adds once, up to the limit", () => {
    const one = addFile(step("a"), "src/a.ts")
    expect(one).toMatchObject({ files: [{ path: "src/a.ts", isNew: false }] })
    if (typeof one === "string") throw new Error(one)
    expect(addFile(one, "./src/a.ts")).toBe("twice")
    expect(addFile(one, "../a.ts")).toBe("outside")
    const full = step("a", {
      files: Array.from({ length: SessionPlan.LIMITS.files }, (_, index) => ({ path: `${index}.ts`, isNew: false })),
    })
    expect(addFile(full, "more.ts")).toBe("filesFull")
  })
})

describe("order", () => {
  test("moves a step and keeps it inside the list", () => {
    const ids = (from: number, to: number) =>
      moveStep(plan.steps, from, to)
        .map((item) => item.id)
        .join("")
    expect(ids(0, 1)).toBe("bac")
    expect(ids(0, 9)).toBe("bca")
    expect(ids(2, -1)).toBe("cab")
    expect(moveStep(plan.steps, 1, 1)).toBe(plan.steps)
  })

  test("a drag passes a neighbour at its middle, and holds between two", () => {
    const middles = [50, 150, 250]
    expect(dragPlace(middles, 1, 160)).toBe(1)
    expect(dragPlace(middles, 1, 251)).toBe(2)
    expect(dragPlace(middles, 1, 49)).toBe(0)
    expect(dragPlace(middles, 0, 400)).toBe(2)
    expect(dragPlace(middles, 2, 100)).toBe(1)
  })
})

describe("finishEdit", () => {
  test("refuses a plan with no step or a step with no title", () => {
    expect(finishEdit(plan, [])).toEqual({ problem: "none" })
    expect(finishEdit(plan, [step("a"), step("b", { title: "  " })])).toEqual({ problem: "untitled", step: "b" })
  })

  test("trims, keeps the goal, and reads as a plan", () => {
    const result = finishEdit(plan, [step("a", { title: " New ", description: " Text " })])
    if (!("plan" in result)) throw new Error("no plan")
    expect(result.plan).toMatchObject({
      title: "A plan",
      goal: "The goal",
      steps: [{ title: "New", description: "Text" }],
    })
    expect(SessionPlan.decodePlan({ ...result.plan, version: "v2" })._tag).toBe("Some")
  })
})

test("a comment follows its step to its new place and title, and finds none once the step is gone", () => {
  const moved = [step("c"), step("a", { title: "Renamed" })]
  expect(placeOf(moved, "a")).toEqual({ step: "a", number: 2, title: "Renamed" })
  expect(placeOf(moved, "b")).toBeUndefined()
})

test("only a real change is a change", () => {
  const steps = [step("a", { files: [{ path: "a.ts", isNew: false }] }), step("b")]
  expect(sameSteps(steps, [{ ...steps[0]!, title: "Step a " }, steps[1]!])).toBe(true)
  expect(sameSteps(steps, steps.toReversed())).toBe(false)
  expect(sameSteps(steps, [{ ...steps[0]!, description: "New" }, steps[1]!])).toBe(false)
  expect(sameSteps(steps, [{ ...steps[0]!, files: [] }, steps[1]!])).toBe(false)
  expect(sameSteps(steps, [...steps, step("c")])).toBe(false)
})

describe("the plan that is being written", () => {
  const call = (id: string, status: string) => ({ id, type: "tool", tool: "plan_write", state: { status } })
  const read = (parts: Record<string, ReturnType<typeof call>[]>, drafts: Record<string, string> = {}) =>
    writing([{ id: "old" }, { id: "ask" }, { id: "a" }, { id: "b" }], (id) => parts[id] ?? [], drafts, "ask")

  test("is the newest unfinished call after the request, with its newest line", () => {
    expect(read({ a: [call("1", "pending")] }, { "1": "one\ntwo\n" })).toEqual({ id: "1", line: "two" })
    expect(read({ a: [call("1", "error")], b: [call("2", "running")] }, { "1": "one\n" })).toEqual({
      id: "2",
      line: undefined,
    })
  })

  test("is not a call that ended, nor one from before the request", () => {
    expect(read({ a: [call("1", "completed")] }, { "1": "one\n" })).toBeUndefined()
    expect(read({ a: [call("1", "pending")], b: [call("2", "error")] }, { "1": "one\n" })).toBeUndefined()
    expect(read({ old: [call("1", "pending")] }, { "1": "one\n" })).toBeUndefined()
  })
})
