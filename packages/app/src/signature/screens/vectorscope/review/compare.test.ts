import { describe, expect, test } from "bun:test"
import type { Selection } from "@vectordevai/core/review/types"
import { findingGroups, type ReviewOutcomeLite } from "@/features/pull-requests/ai-review"
import { codeAround, codeRead, compareRun, type Reviewed } from "./compare"

type Placed = Selection["inline"][number]

const finding = (id: string, path: string, verified = true): Placed => ({
  id,
  path,
  line: 2,
  side: "RIGHT",
  severity: "concern",
  category: "bug",
  title: id,
  body: id,
  confidence: 0.9,
  source: "review",
  ...(verified ? { verified } : {}),
  anchor: { path, line: 2, side: "RIGHT", hunk: 0 },
  suggestionAllowed: false,
})

const outcome = (head: string, inline: Placed[], patch: Partial<ReviewOutcomeLite> = {}): ReviewOutcomeLite => ({
  pr: 7,
  head,
  baseRef: "main",
  checkout: { mode: "in-place", trust: "trusted", headFiles: [], fromDiff: [] },
  label: "Reviewing your checkout",
  report: { summary: "Read.", risk: "low", files: [], findings: [] },
  selection: {
    inline,
    outsideDiff: [],
    elsewhere: [],
    nits: [],
    overflow: [],
    stillOpen: [],
    fixed: [],
    dismissed: [],
    reappeared: [],
    raised: [],
    dropped: [],
    risk: "low",
  },
  anchored: {},
  specialists: [{ name: "review", status: "ok" }],
  unreviewed: [],
  sessions: ["ses_1"],
  files: [],
  skipped: [],
  banners: [],
  notes: [],
  durationMs: 1000,
  ...patch,
})

/** The comparison of the last of these reviews, by the names of its findings. */
function compare(runs: Reviewed[], head?: string) {
  const run = runs.at(-1)!
  const compared = compareRun(run, (id) => runs.find((item) => item.id === id), head)
  const of = (id: string) =>
    findingGroups(run.outcome)
      .flatMap((group) => group.findings)
      .find((item) => item.title === id)!
  return { ...compared, of, fixedNames: compared.fixed.map((item) => item.title) }
}

describe("a review beside the one before it", () => {
  const before: Reviewed = {
    id: "one",
    outcome: outcome("aaaaaaa", [finding("gone", "a.ts"), finding("again", "a.ts"), finding("kept", "b.ts")], {
      fileKeys: { "a.ts": "a1", "b.ts": "b1" },
    }),
  }
  const after: Reviewed = {
    id: "two",
    after: "one",
    outcome: outcome("bbbbbbb", [finding("again", "a.ts"), finding("fresh", "a.ts", false), finding("kept", "b.ts")], {
      fileKeys: { "a.ts": "a2", "b.ts": "b1" },
      carried: 1,
    }),
  }

  test("a first review calls nothing new, open or fixed", () => {
    const first = compare([before])
    expect(first.tag(first.of("gone"))).toBeUndefined()
    expect(first.fixedNames).toEqual([])
    expect(first.before).toBeUndefined()
  })

  test("says which findings are new, which are still there and which are gone", () => {
    const second = compare([before, after])
    expect(second.tag(second.of("fresh"))).toBe("new")
    expect(second.tag(second.of("again"))).toBe("still")
    expect(second.fixedNames).toEqual(["gone"])
    expect(second.before).toBe("aaaaaaa")
  })

  test("a finding of a file that was not read again keeps the commit it was read at, and its evidence is old", () => {
    const second = compare([before, after])
    expect(second.carried(second.of("kept"))).toBe(true)
    expect(second.readAt(second.of("kept"))).toBe("aaaaaaa")
    expect(second.evidence(second.of("kept"))).toBe("stale")
    // Found again in a file that did change: read anew.
    expect(second.carried(second.of("again"))).toBe(false)
    expect(second.evidence(second.of("again"))).toBe("checked")
    expect(second.evidence(second.of("fresh"))).toBe("missing")
  })

  test("it is followed back through every review that took it over", () => {
    const third: Reviewed = {
      id: "three",
      after: "two",
      outcome: { ...after.outcome, head: "ccccccc", unchanged: true, carried: undefined },
    }
    const last = compare([before, after, third])
    expect(last.readAt(last.of("kept"))).toBe("aaaaaaa")
    expect(last.readAt(last.of("again"))).toBe("bbbbbbb")
    expect(last.fixedNames).toEqual([])
  })

  test("commits pushed since make what was checked old", () => {
    const second = compare([before, after], "ddddddd")
    expect(second.evidence(second.of("again"))).toBe("stale")
    expect(second.evidence(second.of("fresh"))).toBe("missing")
  })

  test("uncommitted changes are not compared by commit", () => {
    const changes = [before, after].map((run) => ({ ...run, outcome: { ...run.outcome, pr: undefined } }))
    const second = compare(changes, "ddddddd")
    expect(second.evidence(second.of("again"))).toBe("checked")
    expect(second.evidence(second.of("kept"))).toBe("stale")
  })

  test("a review that was stopped did not see anything fixed", () => {
    const stopped = compare([
      before,
      { ...after, outcome: { ...after.outcome, specialists: [{ name: "review", status: "stopped" }] } },
    ])
    expect(stopped.fixedNames).toEqual([])
    expect(stopped.tag(stopped.of("fresh"))).toBe("new")
  })

  test("without the review before it, nothing is compared", () => {
    const alone = compare([after])
    expect(alone.tag(alone.of("again"))).toBeUndefined()
    expect(alone.evidence(alone.of("kept"))).toBe("checked")
  })
})

describe("the code a finding is about", () => {
  const file = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"].join("\n")

  test("comes with the lines around it, whether what was read ends at its line or starts there", () => {
    expect(codeAround(file, 5, "four\nfive")).toEqual({
      from: 1,
      lines: ["one", "two", "three", "four", "five", "six", "seven", "eight"],
      start: 4,
      end: 5,
    })
    expect(codeAround(file, 5, "five\nsix")).toMatchObject({ from: 2, start: 5, end: 6 })
  })

  test("reads a file with Windows line endings the same way", () => {
    expect(codeAround(file.replaceAll("\n", "\r\n"), 5, "five")).toEqual(codeAround(file, 5, "five"))
  })

  test("is not cut from a file that moved on", () => {
    expect(codeAround(file, 5, "5")).toBeUndefined()
    expect(codeAround(file, 40, "five")).toBeUndefined()
  })

  test("falls back to the lines the review kept", () => {
    expect(codeRead(5, "four\nfive")).toEqual({ from: 4, lines: ["four", "five"], start: 4, end: 5 })
    expect(codeRead(1, "a\nb\nc")).toEqual({ from: 1, lines: ["a", "b", "c"], start: 1, end: 3 })
    expect(codeRead(5, " \n ")).toBeUndefined()
    expect(codeRead(5, undefined)).toBeUndefined()
  })

  test("a very long line is cut", () => {
    expect(codeRead(1, "x".repeat(5000))!.lines[0]!.length).toBe(200)
  })
})
