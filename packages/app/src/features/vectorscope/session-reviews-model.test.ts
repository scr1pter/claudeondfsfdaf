import { describe, expect, test } from "bun:test"
import type { ReviewRun } from "@vectordevai/schema/review-run"
import { quotedFix } from "@/features/pull-requests/ai-review"
import { resultFact, sessionReviews, summaryFact, type ReviewFact } from "./session-reviews-model"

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

  type Finding = Parameters<typeof quotedFix>[0]
  const finding = (id: string, input: Partial<Finding> = {}): Finding => ({
    id,
    path: "src/a.ts",
    line: 3,
    side: "RIGHT",
    severity: "concern",
    category: "bug",
    title: id,
    body: "It breaks.",
    confidence: 0.9,
    source: "review",
    ...input,
  })

  test("what a review found is listed gravest first, with a fix only where the replaced lines are quoted", () => {
    const quotes = [{ path: "src/a.ts", side: "RIGHT" as const, line: 3, code: "const a = 1\n" }]
    const anchor = { path: "src/a.ts", line: 3, side: "RIGHT" as const }
    const outcome = {
      report: { files: [{ path: "src/a.ts" }] },
      selection: {
        inline: [
          { ...finding("nit", { severity: "nit" }), anchor },
          { ...finding("quoted", { suggestion: "const a = 2", quotes }), anchor },
        ],
        outsideDiff: [finding("unquoted", { suggestion: "const a = 2" })],
        elsewhere: [finding("grave", { severity: "blocking" })],
        nits: [],
        overflow: [],
      },
    }
    const decoded = (verdict: string) =>
      ({ result: { outcome }, verdict: { verdict } }) as unknown as Parameters<typeof resultFact>[1]
    const done = resultFact(fact("a", 1, { state: "unfinished" }), decoded("findings"))
    expect(done.state).toBe("done")
    expect(done.findings).toBe(4)
    expect(done.issues.map((issue) => [issue.id, !!issue.apply])).toEqual([
      ["grave", false],
      ["quoted", true],
      ["unquoted", false],
      ["nit", false],
    ])
    // A result that does not verify adds nothing.
    const unread = fact("a", 1, { state: "unfinished" })
    expect(resultFact(unread, decoded("incomplete"))).toEqual(unread)
  })

  test("a quoted fix replaces exactly the quoted lines, and is none when one of them is missing", () => {
    const path = "src/a.ts"
    const code = "zero\r\none\r\ntwo\r\n"
    expect(
      quotedFix(finding("a", { endLine: 4, suggestion: "new", quotes: [{ path, side: "RIGHT", line: 2, code }] })),
    ).toEqual({
      path: "src/a.ts",
      line: 3,
      endLine: 4,
      above: ["zero"],
      before: ["one", "two"],
      below: [],
      after: ["new"],
    })
    const none = (input: Partial<Finding>) => quotedFix(finding("a", { suggestion: "new", ...input }))
    expect(none({ endLine: 5, quotes: [{ path, side: "RIGHT", line: 2, code }] })).toBeUndefined()
    // The old side of the change, or another file, is not what the suggestion replaces.
    expect(none({ quotes: [{ path, side: "LEFT", line: 2, code }] })).toBeUndefined()
    expect(none({ quotes: [{ path: "src/b.ts", side: "RIGHT", line: 2, code }] })).toBeUndefined()
    expect(none({})).toBeUndefined()
  })
})
