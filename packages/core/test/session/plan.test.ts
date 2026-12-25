import { describe, expect, test } from "bun:test"
import { Plan } from "@vectordevai/core/session/plan"
import { SessionPlan } from "@vectordevai/schema/session-plan"

type Messages = Parameters<typeof Plan.fold>[0]["messages"]
type Message = Messages[number]

const step = (id: string, input: Partial<SessionPlan.Step> = {}): SessionPlan.Step => ({
  id,
  title: `Step ${id}`,
  description: "",
  files: [],
  substeps: [],
  ...input,
})
const plan = (version: string, steps = [step("a"), step("b"), step("c")]): SessionPlan.Plan => ({
  version,
  title: "A plan",
  goal: "The goal",
  steps,
})
const says = (id: string, op?: unknown, text = "hello"): Message => ({
  info: { id, role: "user", time: { created: Number(id.slice(1)) } },
  parts: [{ id: `${id}p`, type: "text", text, ...(op ? { metadata: { [SessionPlan.KEY]: op } } : {}) }],
})
const calls = (
  id: string,
  ...tools: { tool: string; input?: unknown; metadata?: unknown; status?: string }[]
): Message => ({
  info: { id, role: "assistant", time: { created: Number(id.slice(1)) } },
  parts: tools.map((item, index) => ({
    id: `${id}t${index}`,
    type: "tool",
    tool: item.tool,
    state: { status: item.status ?? "completed", input: item.input ?? {}, metadata: item.metadata ?? {} },
  })),
})
const writes = (id: string, value: SessionPlan.Plan) =>
  calls(id, { tool: "plan_write", metadata: { plan: value, file: ".vector/plans/one.md" } })
const steps = (version: string, name: string, status: string, substep?: number) => ({
  tool: "plan_step",
  metadata: { planStep: { version, step: name, status, ...(substep === undefined ? {} : { substep }) } },
})
const fold = (messages: Messages, working = false, rest: Partial<Parameters<typeof Plan.fold>[0]> = {}) =>
  Plan.fold({ messages, working, ...rest })

const request = says("m1", { op: "request" })
const ready = [request, writes("m2", plan("v1"))]
const approve = (id: string, version = "v1") => says(id, { op: "approve", version, mode: "manual" })
const approved = [...ready, approve("m3")]

describe("Plan.fold states", () => {
  test("empty with no messages, and when a request ends in prose", () => {
    expect(fold([]).state).toBe("empty")
    expect(fold([request, calls("m2")]).state).toBe("empty")
  })

  test("drafting while the newest request has no saved plan and the session works", () => {
    expect(fold([request], true)).toMatchObject({ state: "drafting", request: "m1" })
    expect(fold([request, calls("m2", { tool: "plan_write", status: "running" })], true).state).toBe("drafting")
  })

  test("ready as soon as the plan is saved", () => {
    expect(fold(ready, true)).toMatchObject({ state: "ready", file: ".vector/plans/one.md", plan: { version: "v1" } })
    expect(fold(ready).current).toBeUndefined()
  })

  test("drafting again after comments, and back to the held plan when no new version comes", () => {
    const again = [...ready, says("m3", { op: "request" })]
    expect(fold(again, true).state).toBe("drafting")
    expect(fold(again)).toMatchObject({ state: "ready", plan: { version: "v1" } })
  })

  test("running, then stopped at the step it reached", () => {
    const run = [
      ...approved,
      calls("m4", steps("v1", "a", "running"), steps("v1", "a", "done"), steps("v1", "b", "running", 1)),
    ]
    expect(fold(run, true)).toMatchObject({
      state: "running",
      current: "b",
      status: { a: "done", b: "running" },
      reached: { b: 1 },
      approved: { messageID: "m3", at: 3, mode: "manual" },
    })
    expect(fold(run)).toMatchObject({ state: "stopped", current: "b" })
  })

  test("a run that ends early is stopped, never done", () => {
    expect(fold([...approved, calls("m4", steps("v1", "a", "done"))])).toMatchObject({ state: "stopped", current: "b" })
    const failed = [steps("v1", "a", "done"), steps("v1", "b", "failed"), steps("v1", "c", "done")]
    expect(fold([...approved, calls("m4", ...failed)])).toMatchObject({ state: "stopped", current: "b" })
  })

  test("done when every step is done or skipped", () => {
    const all = [steps("v1", "a", "done"), steps("v1", "b", "skipped"), steps("v1", "c", "done")]
    const view = fold([...approved, calls("m4", ...all)], true)
    expect(view.state).toBe("done")
    expect(view.current).toBeUndefined()
    expect(Plan.done(view)).toBe(3)
  })

  test("continue keeps the approval and the finished steps", () => {
    const messages = [...approved, calls("m4", steps("v1", "a", "done")), says("m5", { op: "continue", step: "b" })]
    expect(fold(messages, true)).toMatchObject({
      state: "running",
      status: { a: "done" },
      approved: { messageID: "m3" },
    })
  })

  test("discard empties the pane", () => {
    expect(fold([...approved, says("m4", { op: "discard" })], true)).toEqual({
      state: "empty",
      status: {},
      reached: {},
      changed: [],
      versions: [],
    })
  })
})

describe("Plan.fold approval", () => {
  test("an approval of another version starts nothing", () => {
    const messages = [...ready, writes("m3", plan("v2")), approve("m4", "v1")]
    expect(fold(messages, true)).toMatchObject({ state: "ready", plan: { version: "v2" } })
    expect(fold(messages, true).approved).toBeUndefined()
  })

  test("a step without an approval moves nothing", () => {
    expect(fold([...ready, calls("m3", steps("v1", "a", "running"))], true)).toMatchObject({
      state: "ready",
      status: {},
    })
    expect(fold([...ready, says("m3"), calls("m4", steps("v1", "a", "running"))], true).state).toBe("ready")
  })

  test("a typed go-ahead starts the run at the first step call only", () => {
    const typed = [...ready, says("m3", { op: "typed", version: "v1" }, "ok, go")]
    expect(fold(typed, true).state).toBe("ready")
    expect(fold([...typed, calls("m4", steps("v1", "a", "running"))], true)).toMatchObject({
      state: "running",
      approved: { messageID: "m3", at: 3 },
    })
  })

  test("a typed go-ahead for an older version, or followed by another message, starts nothing", () => {
    const old = [...ready, writes("m3", plan("v2")), says("m4", { op: "typed", version: "v1" })]
    expect(fold([...old, calls("m5", steps("v2", "a", "running"))], true).state).toBe("ready")
    const later = [...ready, says("m3", { op: "typed", version: "v1" }), says("m4", undefined, "wait")]
    expect(fold([...later, calls("m5", steps("v1", "a", "running"))], true).state).toBe("ready")
  })

  test("a new version needs its own approval", () => {
    const view = fold([...approved, calls("m4", steps("v1", "a", "done")), writes("m5", plan("v2"))])
    expect(view).toMatchObject({ state: "ready", status: {}, changed: [] })
    expect(view.versions.map((item) => item.version)).toEqual(["v1", "v2"])
  })
})

describe("Plan.fold steps and files", () => {
  test("starting a step closes the one before it, and leaves skipped-over steps pending", () => {
    const view = fold([...approved, calls("m4", steps("v1", "a", "running"), steps("v1", "c", "running"))], true)
    expect(view.status).toEqual({ a: "done", c: "running" })
    expect(view.current).toBe("c")
  })

  test("steps of another version or an unknown id are skipped", () => {
    const view = fold([...approved, calls("m4", steps("v0", "a", "done"), steps("v1", "zz", "done"))], true)
    expect(view.status).toEqual({})
  })

  test("counts distinct files changed since the approval, relative to the project", () => {
    const before = calls("m2a", { tool: "write", input: { filePath: "/repo/early.ts" } })
    const after = calls(
      "m4",
      { tool: "edit", input: { filePath: "/repo/src/a.ts" } },
      { tool: "write", input: { filePath: "/repo/src/a.ts" } },
      { tool: "edit", input: { filePath: "/repo/src/failed.ts" }, status: "error" },
      {
        tool: "apply_patch",
        metadata: { files: [{ filePath: "/repo/b.ts" }, { filePath: "/repo/c.ts", movePath: "/repo/d.ts" }] },
      },
      { tool: "bash", input: { command: "touch e.ts" } },
    )
    const view = fold([...ready, before, approve("m3"), after], true, { root: "/repo" })
    expect(view.changed).toEqual(["src/a.ts", "b.ts", "d.ts"])
  })
})

describe("Plan.fold edits, undo and bad data", () => {
  test("an edit replaces the plan it was based on, and nothing else", () => {
    const edited = plan("v2", [step("a", { title: "Renamed" })])
    const messages = [...ready, says("m3", { op: "edit", base: "v1", plan: edited })]
    expect(fold(messages)).toMatchObject({ state: "ready", plan: { version: "v2" }, file: ".vector/plans/one.md" })
    expect(fold([...ready, says("m3", { op: "edit", base: "v0", plan: edited })]).plan?.version).toBe("v1")
    expect(fold([...approved, says("m4", { op: "edit", base: "v1", plan: edited })]).plan?.version).toBe("v1")
  })

  test("undo hides what follows, and redo brings it back", () => {
    expect(fold(approved, false, { revert: { messageID: "m3" } }).state).toBe("ready")
    expect(fold(approved, false, { revert: { messageID: "m1" } }).state).toBe("empty")
    expect(fold(approved).state).toBe("stopped")
  })

  test("undo hides what follows, also where the later messages have the lower ids", () => {
    // The time in an id starts over every 795 days, last on 14 August 2026: the plan is of July, its approval of December.
    const approval = approve("m0")
    const run = [...ready, { ...approval, info: { ...approval.info, time: { created: 9 } } }]
    expect(fold(run).state).toBe("stopped")
    expect(fold(run, false, { revert: { messageID: "m0" } }).state).toBe("ready")
    expect(Plan.visible(run, { messageID: "m2" }).map((message) => message.info.id)).toEqual(["m1"])
  })

  test("undo to a part keeps the parts before it", () => {
    const run = [...approved, calls("m4", steps("v1", "a", "done"), steps("v1", "b", "done"))]
    expect(fold(run, false, { revert: { messageID: "m4", partID: "m4t1" } }).status).toEqual({ a: "done" })
  })

  test("a quick thanks or a file beside the request does not end drafting, words to another agent do", () => {
    const beside = (agent: string) => {
      const message = says("m2")
      return { ...message, info: { ...message.info, agent } }
    }
    expect(fold([request, beside("quick")], true).state).toBe("drafting")
    expect(fold([request, beside("plan")], true).state).toBe("drafting")
    expect(fold([request, beside("build")], true).state).toBe("empty")
  })

  test("Vector's own notes do not end drafting", () => {
    const note: Message = {
      info: { id: "m2", role: "user", time: { created: 2 } },
      parts: [{ id: "p", type: "text", text: "a helper finished", synthetic: true }],
    }
    expect(fold([request, note], true).state).toBe("drafting")
    const compaction: Message = {
      info: { id: "m2", role: "user", time: { created: 2 } },
      parts: [{ id: "p", type: "compaction" }],
    }
    expect(fold([request, compaction], true).state).toBe("drafting")
  })

  test("skips what it cannot read", () => {
    const long = plan(
      "v2",
      Array.from({ length: SessionPlan.LIMITS.steps + 1 }, (_, index) => step(`s${index}`)),
    )
    const twice = plan("v3", [step("a"), step("a")])
    const messages = [
      ...ready,
      says("m3", { op: "approve" }),
      says("m4", { op: "launch" }),
      says("m5", "text"),
      writes("m6", long),
      writes("m7", twice),
      calls("m8", { tool: "plan_write", metadata: { plan: null } }, { tool: "plan_step", metadata: { planStep: 4 } }),
    ]
    expect(fold(messages)).toMatchObject({ state: "ready", plan: { version: "v1" } })
  })
})

describe("Plan.summary", () => {
  test("names the message that holds the plan", () => {
    const files = [{ path: "a.ts", isNew: false }]
    const held = plan("v1", [step("a", { files }), step("b", { files: [...files, { path: "b.ts", isNew: true }] })])
    const messages = [request, writes("m2", held), approve("m3"), calls("m4", steps("v1", "a", "done"))]
    expect(Plan.summary(fold(messages))).toEqual({
      state: "running",
      version: "v1",
      title: "A plan",
      steps: 2,
      files: 2,
      done: 1,
      messageID: "m2",
      file: ".vector/plans/one.md",
    })
  })

  test("an edited plan names the message it was written in, so a reader that starts there sees all of it", () => {
    const edit = (id: string, base: string, version: string) =>
      says(id, { op: "edit", base, plan: plan(version, [step("a")]) })
    const edited = [...ready, calls("m3"), edit("m4", "v1", "v2"), edit("m5", "v2", "v3")]
    const run = [...edited, approve("m6", "v3"), calls("m7", steps("v3", "a", "running"))]
    for (const messages of [edited, run, [...run, says("m8", { op: "request" })]]) {
      const view = fold(messages, true)
      const pointer = Plan.summary(view)?.messageID
      expect(pointer).toBe("m2")
      const from = messages.findIndex((message) => message.info.id === pointer)
      expect(fold(messages.slice(from), true)).toMatchObject({ state: view.state, plan: { version: "v3" } })
    }
  })

  test("drafting names the request, and no plan has none", () => {
    expect(Plan.summary(fold([request], true))).toMatchObject({ state: "drafting", messageID: "m1" })
    expect(Plan.summary(fold([]))).toBeUndefined()
  })

  test("drafting over a plan that waits names that plan, and over an approved one only its message", () => {
    const again = { ...request, info: { ...request.info, id: "m9" } }
    const over = Plan.summary(fold([...ready, again], true))
    expect(over).toMatchObject({ state: "drafting", version: "v1", messageID: "m2" })
    expect(fold([...ready, again]).state).toBe("ready")
    const after = Plan.summary(fold([...approved, again], true))
    expect(after).toMatchObject({ state: "drafting", messageID: "m2" })
    expect(after?.version).toBeUndefined()
  })

  test("every summary passes its own schema", () => {
    for (const view of [fold([request], true), fold(ready), fold(approved)])
      expect(SessionPlan.decodeSummary(Plan.summary(view))._tag).toBe("Some")
  })
})

describe("Plan.planning", () => {
  const by = (agent: string, message: Message) => ({ ...message, info: { ...message.info, agent } })
  const asked = by("plan", request)
  const note = (id: string) => {
    const said = says(id)
    return by("build", { ...said, parts: said.parts.map((part) => ({ ...part, synthetic: true })) })
  }

  test("follows what the person wrote last, once they asked for a plan", () => {
    expect(Plan.planning([])).toBe(false)
    expect(Plan.planning([by("plan", says("m1"))])).toBe(false)
    expect(Plan.planning([asked])).toBe(true)
    expect(Plan.planning([asked, note("m2"), note("m3")])).toBe(true)
    expect(Plan.planning([asked, by("quick", says("m2"))])).toBe(true)
    expect(Plan.planning([asked, by("build", says("m2"))])).toBe(false)
    expect(Plan.planning([asked, by("build", says("m2")), by("plan", says("m3"))])).toBe(true)
  })
})

describe("Plan.describeEdit", () => {
  const before = plan("v1", [step("a"), step("b"), step("c"), step("d")])
  const after = (list: SessionPlan.Step[]) => Plan.describeEdit(before, plan("v2", list))

  test("says what the person did, by the numbers they saw", () => {
    expect(after([step("a"), step("b"), step("c", { title: "New name" }), step("e")])).toBe(
      "Edited the plan: renamed step 3, removed step 4, added 1 step.",
    )
    expect(after([step("d"), step("x"), step("y")])).toBe("Edited the plan: removed steps 1, 2 and 3, added 2 steps.")
    expect(after([step("b"), step("a"), step("c"), step("d", { description: "More" })])).toBe(
      "Edited the plan: changed step 4, reordered the steps.",
    )
    expect(after([...before.steps])).toBe("Edited the plan.")
  })
})

test("Plan.markdown writes every part of a step", () => {
  const text = Plan.markdown(
    plan("v1", [
      step("a", {
        title: "Do\nit",
        description: "Carefully.",
        files: [{ path: "a.ts", isNew: true }],
        substeps: [{ text: "Look" }, { text: "bun test", command: true }],
      }),
    ]),
  )
  expect(text).toBe(
    "# A plan\n\n## Goal\n\nThe goal\n\n## Steps\n\n1. **Do it**\n   Carefully.\n   Files: `a.ts` (new)\n   - Look\n   - `bun test`\n",
  )
})
