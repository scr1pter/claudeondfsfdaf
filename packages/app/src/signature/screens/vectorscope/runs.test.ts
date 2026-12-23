import { describe, expect, test } from "bun:test"
import type { Selection } from "@vectordevai/core/review/types"
import type { ReviewOutcomeLite } from "@/features/pull-requests/ai-review"
import {
  addRun,
  failedRun,
  finishedRun,
  readRuns,
  RUNS_KEPT,
  runAge,
  runCost,
  runDuration,
  runMoment,
  verdictOf,
  type VectorscopeRun,
} from "./runs"

type Placed = Selection["inline"][number]
const tokens = { input: 1000, output: 200, reasoning: 0, cacheRead: 0, cacheWrite: 0 }

const finding = (id: string, severity: Placed["severity"]): Placed => ({
  id,
  path: "src/list.ts",
  line: 2,
  side: "RIGHT",
  severity,
  category: "bug",
  title: id,
  body: id,
  confidence: 0.9,
  source: "review",
  anchor: { path: "src/list.ts", line: 2, side: "RIGHT", hunk: 0 },
  suggestionAllowed: false,
})

function outcome(findings: Placed[], patch: Partial<ReviewOutcomeLite> = {}): ReviewOutcomeLite {
  return {
    head: "a1c4e02d9b7f",
    baseRef: "main",
    checkout: {
      mode: "in-place",
      trust: "trusted",
      headFiles: [{ path: "src/list.ts", text: "x".repeat(100), exact: true }],
      fromDiff: [],
    },
    label: "Reviewing your checkout",
    report: { summary: "Read.", risk: "low", files: [], findings: [] },
    selection: {
      inline: findings.filter((item) => item.severity !== "nit"),
      outsideDiff: [],
      elsewhere: [],
      nits: findings.filter((item) => item.severity === "nit"),
      overflow: [],
      stillOpen: [],
      fixed: [],
      dismissed: [],
      reappeared: [],
      raised: [],
      dropped: [],
      risk: "low",
    },
    skipped: [],
    files: [{ path: "src/list.ts", additions: 2, deletions: 1 }],
    anchored: {},
    cost: { ...tokens, costUsd: 0, kind: "codium", model: "vector-plan/vector/codium-auto" },
    durationMs: 124_000,
    specialists: [{ name: "review", status: "ok" }],
    sessions: ["ses_1"],
    banners: [],
    notes: [],
    unreviewed: [],
    ...patch,
  }
}

const finish = (result: ReviewOutcomeLite, previous?: ReviewOutcomeLite) =>
  finishedRun({
    outcome: result,
    previous,
    at: 1000,
    names: (name) => (name.endsWith("codium-auto") ? "Codium Auto" : name),
    sends: (name) => (name.startsWith("vector-plan/") ? { to: "codium" } : { to: "this-computer" }),
  })

describe("a finished review's run", () => {
  test("holds the subject, the model, where the diff went and the counts", () => {
    const run = finish(outcome([finding("a", "blocking"), finding("b", "nit")], { pr: 2184 }))
    expect(run).toMatchObject({
      verdict: "blocking",
      pr: { number: 2184, head: "a1c4e02d9b7f" },
      model: "Codium Auto",
      sends: [{ to: "codium" }],
      cost: "Codium",
      durationMs: 124_000,
      counts: { blocking: 1, concern: 0, nit: 1 },
    })
    expect(run.changes).toBeUndefined()
    expect(run.delta).toBeUndefined()
    // The review can be opened again; the files it read are not kept with it.
    expect(run.outcome?.selection.inline).toHaveLength(1)
    expect(run.outcome?.checkout.headFiles).toEqual([])
  })

  test("names a review of the changes by its files, and both models of a pair", () => {
    const run = finish(
      outcome([], {
        skipped: [{ path: "bun.lock", reason: "generated" }] as ReviewOutcomeLite["skipped"],
        cost: { ...tokens, costUsd: 0, kind: "codium", model: "vector-plan/vector/codium-auto + ollama/coder" },
      }),
    )
    expect(run.changes).toEqual({ files: 2 })
    expect(run.model).toBe("Codium Auto + ollama/coder")
    expect(run.sends).toEqual([{ to: "codium" }, { to: "this-computer" }])
  })

  test("counts what a second review fixed, still has and adds", () => {
    const before = outcome([finding("a", "blocking"), finding("b", "concern")])
    const run = finish(outcome([finding("b", "concern"), finding("c", "nit"), finding("d", "nit")]), before)
    expect(run.delta).toEqual({ fixed: 1, open: 1, added: 2 })
  })

  test("does not call a finding fixed when the second review did not look everywhere", () => {
    const before = outcome([finding("a", "blocking")])
    const run = finish(
      outcome([], {
        specialists: [{ name: "review", status: "timeout" }],
        unreviewed: ["src/list.ts"],
        banners: ["**Partial review.** Stopped at the `10-minute` time limit."],
      }),
      before,
    )
    expect(run.verdict).toBe("incomplete")
    expect(run.delta).toBeUndefined()
    expect(run.note).toBe("Stopped at the 10-minute time limit.")
  })

  test("says nothing was sent when no reviewer started", () => {
    const run = finish(outcome([], { sessions: [], specialists: [], partial: "budget-estimate", unreviewed: ["a"] }))
    expect(run.sends).toEqual([])
    expect(run.cost).toBeUndefined()
    expect(run.durationMs).toBeUndefined()
  })

  test("a clean review is clean", () => {
    expect(verdictOf(outcome([]))).toBe("clean")
  })
})

test("a review that failed keeps its reason, and a time only when something was sent", () => {
  const failed = { subject: { changes: { files: 3 } }, at: 5, durationMs: 900, reason: "The model did not answer." }
  expect(failedRun({ ...failed, sends: [] })).toEqual({
    id: "5-changes",
    at: 5,
    verdict: "not-reviewed",
    changes: { files: 3 },
    sends: [],
    note: "The model did not answer.",
  })
  expect(failedRun({ ...failed, sends: [{ to: "codium" }] }).durationMs).toBe(900)
  expect(failedRun({ ...failed, sends: [], reason: "x".repeat(400) }).note).toHaveLength(200)
})

test("a repository keeps its newest runs", () => {
  const runs = Array.from({ length: RUNS_KEPT + 3 }, (_, index) => index).reduce<VectorscopeRun[]>(
    (list, index) => addRun(list, { id: String(index), at: index, verdict: "clean", sends: [] }),
    [],
  )
  expect(runs).toHaveLength(RUNS_KEPT)
  expect(runs[0]!.id).toBe(String(RUNS_KEPT + 2))
})

test("the cost in words", () => {
  const cost = { ...tokens, costUsd: 0, model: "m" }
  expect(runCost(undefined, [])).toBeUndefined()
  expect(runCost({ ...cost, kind: "codium" }, [{ to: "codium" }])).toBe("Codium")
  expect(runCost({ ...cost, kind: "unknown" }, [{ to: "your-network", server: "gpu-box" }])).toBe(
    "no charge (local model)",
  )
  expect(runCost({ ...cost, kind: "free" }, [{ to: "provider", name: "A" }])).toBe("free")
  expect(runCost({ ...cost, kind: "plan" }, [{ to: "provider", name: "A" }])).toBe("subscription sign-in")
  expect(runCost({ ...cost, costUsd: 0.42, kind: "priced" }, [{ to: "provider", name: "A" }])).toBe("$0.42")
  expect(runCost({ ...cost, costUsd: 0.42, kind: "priced", partial: true }, [{ to: "provider", name: "A" }])).toBe(
    "at least $0.42",
  )
  expect(runCost({ ...cost, kind: "priced", usageMissing: true }, [{ to: "provider", name: "A" }])).toBe("cost unknown")
})

test("durations and ages", () => {
  expect(runDuration(124_000)).toBe("2m 04s")
  expect(runDuration(600_000)).toBe("10m 00s")
  const now = new Date(2026, 11, 9, 17, 0).getTime()
  const ago = (minutes: number) => now - minutes * 60_000
  expect(runAge(ago(0), now)).toBe("just now")
  expect(runAge(now + 60_000, now)).toBe("just now")
  expect(runAge(ago(4), now)).toBe("4m ago")
  expect(runAge(ago(15 * 60), now)).toBe("15h ago")
  expect(runAge(ago(23 * 60), now)).toBe("yesterday")
  expect(runAge(ago(3 * 24 * 60), now)).toBe("3d ago")
  expect(runMoment(ago(4), now)).toMatch(/^Today at 4:56\sPM$/)
  expect(runMoment(ago(23 * 60), now)).toMatch(/^Yesterday at 6:00\sPM$/)
})

describe("the runs that were kept", () => {
  const kept: VectorscopeRun = {
    id: "1",
    at: 1,
    verdict: "blocking",
    pr: { number: 7, head: "a1c4e02d9b7f" },
    sends: [{ to: "codium" }],
    outcome: outcome([finding("one", "blocking")]),
    done: { dismissed: { one: "Not a bug" }, posted: {} },
  }

  test("come back as they were, with what was done to them", () => {
    expect(readRuns(JSON.parse(JSON.stringify({ list: [kept] })))).toEqual({ list: [kept] })
  })

  test("a line that cannot be drawn is left out, and the others stay", () => {
    const { pr, ...nameless } = kept
    const broken = [
      null,
      "run",
      {},
      { ...kept, verdict: "toString" },
      { ...kept, sends: "codium" },
      { ...kept, at: "1" },
      nameless,
    ]
    expect(readRuns({ list: [...broken, kept] }).list).toEqual([kept])
  })

  test("a run whose review cannot be read keeps its line", () => {
    const [run] = readRuns({ list: [{ ...kept, outcome: { report: {} } }] }).list
    expect(run).toMatchObject({ id: "1", verdict: "blocking" })
    expect(run!.outcome).toBeUndefined()
  })

  // The screen reads all of these without asking whether they are there.
  test.each([
    "head",
    "baseRef",
    "label",
    "checkout",
    "report",
    "selection",
    "skipped",
    "files",
    "anchored",
    "durationMs",
    "sessions",
    "specialists",
    "banners",
    "notes",
  ])("a review without its %s is not opened", (field) => {
    const { [field]: _, ...damaged } = kept.outcome as unknown as Record<string, unknown>
    const [run] = readRuns({ list: [{ ...kept, outcome: damaged }] }).list
    expect(run!.outcome).toBeUndefined()
    expect(run!.unread).toBe(true)
    // It says so for good: the line is written back without the review.
    expect(readRuns({ list: [run] }).list[0]!.unread).toBe(true)
  })

  test("a run that was too long to keep is not called unreadable", () => {
    expect(readRuns({ list: [{ ...kept, outcome: undefined }] }).list[0]!.unread).toBeUndefined()
  })

  test.each(["inline", "outsideDiff", "elsewhere", "nits", "overflow", "risk"])(
    "a review whose selection lost its %s is not opened",
    (field) => {
      const { [field]: _, ...selection } = kept.outcome!.selection as unknown as Record<string, unknown>
      const [run] = readRuns({ list: [{ ...kept, outcome: { ...kept.outcome, selection } }] }).list
      expect(run!.outcome).toBeUndefined()
    },
  )

  test("a finding, a skipped file or a fix of another shape closes its review", () => {
    const damaged = [
      { selection: { ...kept.outcome!.selection, nits: [{ id: "one" }] } },
      { selection: { ...kept.outcome!.selection, inline: [{ ...finding("one", "nit"), severity: "worst" }] } },
      { selection: { ...kept.outcome!.selection, nits: [{ ...finding("one", "nit"), confidence: undefined }] } },
      { report: { ...kept.outcome!.report, files: [{ path: "src/list.ts" }] } },
      { selection: { ...kept.outcome!.selection, dropped: ["nit"] } },
      { skipped: [{ path: "bun.lock", reason: "a new reason" }] },
      { fixes: { one: { path: "src/list.ts" } } },
      { verification: { checked: "1" } },
      { context: { callers: 1 } },
      { passes: [{ name: "review" }] },
    ]
    const { list } = readRuns({ list: damaged.map((patch) => ({ ...kept, outcome: { ...kept.outcome, ...patch } })) })
    expect(list.map((run) => run.outcome)).toEqual(damaged.map(() => undefined))
  })

  test("a line whose parts have another shape is left out", () => {
    const damaged = [
      { pr: { number: 7, head: 7 } },
      { changes: {} },
      { sends: [{ to: "your-network" }] },
      { sends: [{ to: "the moon" }] },
      { counts: { blocking: 1 } },
      { delta: {} },
      { durationMs: "2m" },
      { origin: {} },
      { done: {} },
      { done: { dismissed: { one: 1 } } },
      { code: { one: { from: 1 } } },
      { note: ["x"] },
    ]
    expect(readRuns({ list: damaged.map((patch) => ({ ...kept, ...patch })) }).list).toEqual([])
  })

  test("anything else is an empty list", () => {
    expect([undefined, null, [], {}, { list: {} }, "x"].map(readRuns)).toEqual(Array(6).fill({ list: [] }))
  })
})
