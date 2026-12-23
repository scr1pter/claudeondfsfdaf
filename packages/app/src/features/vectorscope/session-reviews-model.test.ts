import { describe, expect, test } from "bun:test"
import type { ReviewRun } from "@vectordevai/schema/review-run"
import { sessionReviews, summaryFact, type ReviewFact } from "./session-reviews-model"

const fact = (runID: string, startedAt: number, input: Partial<ReviewFact> = {}): ReviewFact => ({
  runID,
  startedAt,
  state: "done",
  findings: 0,
  agents: 0,
  working: 0,
  kind: "working-tree",
  ...input,
})
const rechecks = (facts: ReviewFact[]) => sessionReviews(facts).map((review) => [review.runID, review.recheck])

describe("session reviews", () => {
  test("only a clean review after one with findings is a re-check", () => {
    expect(rechecks([fact("b", 2), fact("a", 1, { findings: 1 })])).toEqual([
      ["a", false],
      ["b", true],
    ])
    expect(rechecks([fact("a", 1), fact("b", 2)])).toEqual([
      ["a", false],
      ["b", false],
    ])
    expect(rechecks([fact("a", 1, { findings: 1 }), fact("b", 2, { state: "unfinished" })])[1]).toEqual(["b", false])
    expect(rechecks([fact("a", 1, { findings: 1, kind: "staged" }), fact("b", 2)])[1]).toEqual(["b", false])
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
