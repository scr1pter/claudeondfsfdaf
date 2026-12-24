import { describe, expect, test } from "bun:test"
import type { ReviewRun } from "@vectordevai/schema/review-run"
import { sessionReviews, summaryFact, type ReviewFact } from "./session-reviews-model"

const fact = (runID: string, startedAt: number, input: Partial<ReviewFact> = {}): ReviewFact => ({
  runID,
  startedAt,
  state: "done",
  findings: 0,
  issues: [],
  agents: 0,
  working: 0,
  target: "working-tree:a",
  found: [],
  read: [],
  ...input,
})
const rechecks = (facts: ReviewFact[]) => sessionReviews(facts).map((review) => [review.runID, review.recheck])

describe("session reviews", () => {
  test("only a clean review after one with findings is a re-check", () => {
    const found = { findings: 1, found: ["a.ts"] }
    const clean = { read: ["a.ts", "b.ts"] }
    expect(rechecks([fact("b", 2, clean), fact("a", 1, found)])).toEqual([
      ["a", false],
      ["b", true],
    ])
    expect(rechecks([fact("a", 1), fact("b", 2)])).toEqual([
      ["a", false],
      ["b", false],
    ])
    expect(rechecks([fact("a", 1, found), fact("b", 2, { ...clean, state: "unfinished" })])[1]).toEqual(["b", false])
    // Other changes, another commit, or a file the clean review did not read: it says nothing of the finding.
    expect(rechecks([fact("a", 1, found), fact("b", 2, { ...clean, target: "staged:a" })])[1]).toEqual(["b", false])
    expect(rechecks([fact("a", 1, found), fact("b", 2, { ...clean, target: "working-tree:b" })])[1]).toEqual([
      "b",
      false,
    ])
    expect(rechecks([fact("a", 1, found), fact("b", 2, { read: ["b.ts"] })])[1]).toEqual(["b", false])
  })

  test("no review speaks for an earlier one that nobody could read", () => {
    const facts = [fact("a", 1, { findings: 1, found: ["a.ts"] }), fact("c", 3, { read: ["a.ts"] })]
    const last = (unread: number[]) => sessionReviews(facts, unread).at(-1)?.recheck
    expect(last([])).toBe(true)
    expect(last([2])).toBe(false)
    expect(last([0])).toBe(false)
    expect(last([4])).toBe(true)
  })

  test("a run is never called finished from its record alone, and a lost one is not shown", () => {
    const run = (status: ReviewRun.Status) =>
      summaryFact({
        runID: "r",
        startedAt: 1,
        status,
        request: { requestID: "q", target: { kind: "working-tree", head: "a" } },
      } as unknown as ReviewRun.Summary)?.state
    expect(run("running")).toBe("running")
    expect(run("completed")).toBe("unfinished")
    expect(run("cancelled")).toBe("stopped")
    expect(run("unknown")).toBeUndefined()
  })
})
