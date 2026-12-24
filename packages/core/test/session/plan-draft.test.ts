import { describe, expect, test } from "bun:test"
import { PlanDraft } from "@vectordevai/core/session/plan-draft"
import { SessionPlan } from "@vectordevai/schema/session-plan"
import { Option } from "effect"

const input = {
  title: 'Say "hi" \\ {[ to 👋 é',
  goal: "Lines\nand ]} brackets",
  steps: [
    {
      id: "x",
      title: "One",
      description: 'With "quotes" }',
      files: [{ path: "a.ts", isNew: true }, { path: "../b.ts" }],
    },
    { title: "Two ]}", substeps: [{ text: "bun test", command: true }, { text: "read {" }] },
    { title: "Three" },
  ],
}
const all = [
  {
    id: "draft_1",
    title: "One",
    description: 'With "quotes" }',
    files: [{ path: "a.ts", isNew: true }],
    substeps: [],
  },
  {
    id: "draft_2",
    title: "Two ]}",
    description: "",
    files: [],
    substeps: [{ text: "bun test", command: true }, { text: "read {" }],
  },
  { id: "draft_3", title: "Three", description: "", files: [], substeps: [] },
]
const inside = (path: string) => (path.startsWith("..") ? undefined : path)

/** What must be known after the first `at` characters: a value counts once its own closing mark is there. */
const expected = (text: string, at: number) => {
  const has = (piece: string) => text.indexOf(piece) >= 0 && text.indexOf(piece) + piece.length <= at
  const title = has(JSON.stringify(input.title))
  const goal = has(JSON.stringify(input.goal))
  const steps = all.filter((_, index) => has(JSON.stringify(input.steps[index], null, text.includes("\n") ? 2 : 0)))
  if (!title && !goal && !steps.length) return undefined
  return { ...(title ? { title: input.title } : {}), ...(goal ? { goal: input.goal } : {}), steps }
}

describe("a plan read while it is written", () => {
  const text = JSON.stringify(input)

  test("cut at every place, only what is finished is shown", () => {
    for (const at of Array.from({ length: text.length + 1 }, (_, index) => index))
      expect(PlanDraft.reader(inside)(text.slice(0, at))).toEqual(expected(text, at))
  })

  test("in two pieces split at every place, the end is the whole plan", () => {
    for (const at of Array.from({ length: text.length + 1 }, (_, index) => index)) {
      const read = PlanDraft.reader(inside)
      const seen = [read(text.slice(0, at)), read(text.slice(at))].findLast((item) => item)
      expect(seen).toEqual({ title: input.title, goal: input.goal, steps: all })
    }
  })

  test("one character at a time, it answers only when something is finished", () => {
    const read = PlanDraft.reader(inside)
    const seen = [...text].flatMap((char) => read(char) ?? [])
    expect(seen.map((item) => [!!item.title, !!item.goal, item.steps.length])).toEqual([
      [true, false, 0],
      [true, true, 0],
      [true, true, 1],
      [true, true, 2],
      [true, true, 3],
      [true, true, 3],
      [true, true, 3],
    ])
    // What the engine sends is what the app can read.
    for (const item of seen) expect(Option.getOrThrow(SessionPlan.decodeDraft(JSON.stringify(item)))).toEqual(item)
  })

  test("spaces, line breaks and another order of the keys change nothing", () => {
    const other = JSON.stringify({ steps: input.steps, goal: input.goal, title: input.title }, null, 2)
    const read = PlanDraft.reader(inside)
    expect([...other].flatMap((char) => read(char) ?? []).at(-1)).toEqual({
      title: input.title,
      goal: input.goal,
      steps: all,
    })
  })

  test("what is no plan shows nothing and breaks nothing", () => {
    for (const other of [
      "",
      "no",
      '"title"',
      "[1,2]",
      "}}]]",
      '{"title":1}',
      '{"steps":{}}',
      '{"steps":[1,"a",{}]}',
      "{,}",
      '"{\\"title\\":\\"A\\"}"',
    ])
      expect(PlanDraft.reader(inside)(other)).toBeUndefined()
    expect(PlanDraft.reader(inside)('{"title":"A","steps":[null,{"title":2},{"title":"B","files":"x"}]}')).toEqual({
      title: "A",
      steps: [{ id: "draft_1", title: "B", description: "", files: [], substeps: [] }],
    })
  })

  test("a call that never ends is read no further than a plan can go", () => {
    const step = '{"title":"s"},'
    const read = PlanDraft.reader(inside)
    const seen = [...('{"title":"A","steps":[' + step.repeat(200))].flatMap((char) => read(char) ?? [])
    expect(seen).toHaveLength(1 + SessionPlan.LIMITS.steps)

    const long = PlanDraft.reader(inside)
    expect(long('{"title":"A","goal":"')).toBeDefined()
    expect(long("x".repeat(100_000))).toBeUndefined()
    // What comes after the part that was not read is not joined to what came before it.
    expect(long('","steps":[{"title":"B"}]}')).toBeUndefined()
  })

  test("more than the limits is cut to them, so the app can read it", () => {
    const seen = PlanDraft.reader(inside)(
      JSON.stringify({ title: "t".repeat(500), steps: Array.from({ length: 30 }, () => ({ title: "s" })) }),
    )
    expect(seen?.title).toHaveLength(SessionPlan.LIMITS.title)
    expect(seen?.steps).toHaveLength(SessionPlan.LIMITS.steps)
    expect(Option.isSome(SessionPlan.decodeDraft(JSON.stringify(seen)))).toBe(true)
  })
})
