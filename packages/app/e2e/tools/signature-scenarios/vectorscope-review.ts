// The Vectorscope-Review board's data (U28): pull request #2184, reviewed twice. The first run found a stale label and a
// duplicate name; the second, after a commit that fixed the label, read only the files that changed.

import type { Finding, PlacedFinding } from "@vectordevai/core/review/types"
import type { ReviewOutcomeLite } from "../../../src/features/pull-requests/ai-review"
import type { VectorscopeRun } from "../../../src/signature/screens/vectorscope/runs"
import { minutes } from "./base"

export const HEAD = "a1c4e02d9b7f4c1e8a6b5d3c2f1e0a9b8c7d6e5f"
const BEFORE = "9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c"
const MODEL = "vector-plan/vector/codium-auto"

const RENDER = "packages/engine/src/cli/cmd/review.render.ts"
const TEST = "packages/engine/test/cli/review.render.test.ts"
const EVIDENCE = "packages/core/src/review/model-evidence.ts"
const COPY = "packages/app/src/i18n/en.ts"
const REVIEW = "packages/app/src/features/pull-requests/ai-review.ts"

// The board writes its own words for a finding's category; a reviewer picks one of review/types.ts's.
const finding = ({
  category,
  ...input
}: Pick<Finding, "id" | "severity" | "path" | "line" | "title" | "body"> &
  Partial<Pick<Finding, "suggestion" | "verified">> & { category: string }): PlacedFinding => ({
  side: "RIGHT",
  confidence: 0.9,
  source: "review",
  suggestionAllowed: Boolean(input.suggestion),
  anchor: { path: input.path, line: input.line, side: "RIGHT", hunk: 0 },
  category: category as Finding["category"],
  ...input,
})

const crash = finding({
  id: "f1",
  severity: "blocking",
  path: RENDER,
  line: 88,
  category: "correctness",
  verified: true,
  title: "The CLI report reads `evidence` from findings saved before it existed",
  body: 'Findings saved by an earlier version have no `evidence` field, so `EVIDENCE_LABEL[finding.evidence]` is undefined and `label.text` throws. `vector review` then prints nothing for that branch. Treat a missing field as "missing".',
  suggestion: '  const label = EVIDENCE_LABEL[finding.evidence ?? "missing"]',
})
const tone = finding({
  id: "f2",
  severity: "concern",
  path: RENDER,
  line: 97,
  category: "clarity",
  title: "Stale evidence prints in the same colour as checked",
  body: "Every evidence state uses the success tone, so in the terminal a stale finding looks verified. Use the warning tone for stale and the dim tone for missing, as severities do.",
  suggestion:
    '  const tone = finding.evidence === "checked" ? TONE.ok : finding.evidence === "stale" ? TONE.warn : TONE.dim',
})
const twice = finding({
  id: "f3",
  severity: "nit",
  path: EVIDENCE,
  line: 61,
  category: "naming",
  verified: true,
  title: "`evidenceAt` duplicates `checkedAt`",
  body: "Both fields hold the time the evidence was recorded. Keep `checkedAt` and drop `evidenceAt` so callers read one name.",
})
const fixture = finding({
  id: "f4",
  severity: "nit",
  path: TEST,
  line: 14,
  category: "tests",
  title: "The new test builds findings by hand instead of the shared fixture",
  body: "`review.render.test.ts` writes each finding inline, so it misses fields the fixture keeps current, which is how the missing `evidence` case slipped through. Use `fixtureFinding()` and override what the test needs.",
})
const copy = finding({
  id: "f5",
  severity: "nit",
  path: COPY,
  line: 412,
  category: "copy",
  title: "Prefer `stale` over `old` in copy",
  body: 'The hint calls stale evidence "old" while the chip says "stale".',
})
const stale = finding({
  id: "f6",
  severity: "concern",
  path: REVIEW,
  line: 147,
  category: "correctness",
  verified: true,
  title: "Stale evidence is labelled as checked",
  body: 'When the evidence timestamp is older than the head commit on this branch, the label still says "Double-checked". Compare it with the head commit time before calling it current.',
  suggestion: '  return recorded.checkedAt < head.time ? "stale" : "checked"',
})

const code = (start: number, lines: string[]) => ({ from: start - 3, lines, start, end: start })
const CODE = {
  f1: code(88, [
    "function findingLine(finding: Finding, width: number) {",
    "  const where = `${finding.line}`.padStart(4)",
    "  const severity = SEVERITY_LABEL[finding.severity]",
    "  const label = EVIDENCE_LABEL[finding.evidence]",
    "  return `${where}  ${severity}  ${label.text}  ${finding.title}`",
    "}",
    "",
  ]),
  f2: code(97, [
    "function evidenceCell(finding: Finding) {",
    "  const label = labelFor(finding)",
    "  // one tone for every evidence state",
    "  const tone = TONE.ok",
    "  return tone(label.text.padEnd(10))",
    "}",
    "",
  ]),
  f3: code(61, [
    "export interface ModelEvidence {",
    "  model: string",
    "  checkedAt: number",
    "  evidenceAt: number",
    '  result: "pass" | "fail"',
    "}",
    "",
  ]),
  f4: code(14, [
    'describe("review render", () => {',
    '  test("prints saved findings without evidence", () => {',
    "    const findings = [",
    '      { file: "a.ts", line: 3, severity: "nit", title: "Rename x" },',
    '      { file: "b.ts", line: 9, severity: "concern", title: "Guard null" },',
    "    ]",
    '    expect(render(findings)).toContain("missing")',
  ]),
  f5: code(412, [
    '  "review.evidence.checked": "Double-checked",',
    '  "review.evidence.missing": "Not double-checked",',
    '  "review.evidence.stale": "Evidence may be stale",',
    '  "review.evidence.staleHint": "This evidence is old. Review again to refresh it.",',
    '  "review.evidence.note": "Evidence older than the head commit",',
    '  "review.evidence.missingHint": "No evidence on record for this finding.",',
    '  "review.evidence.recheck": "Double-check again",',
  ]),
  f6: code(147, [
    "export function evidenceOf(finding: Finding, head: Commit): Evidence {",
    "  const recorded = finding.modelEvidence",
    '  if (!recorded) return "missing"',
    '  return "checked"',
    "}",
    "",
    "export function evidenceLabel(evidence: Evidence) {",
  ]),
}
const anchored = (ids: (keyof typeof CODE)[]) => Object.fromEntries(ids.map((id) => [id, CODE[id].lines[3]!]))
const codeOf = (ids: (keyof typeof CODE)[]) => Object.fromEntries(ids.map((id) => [id, CODE[id]]))

export const PULL_FILES = [
  { path: REVIEW, additions: 93, deletions: 14 },
  { path: "packages/app/src/features/pull-requests/pull-requests.tsx", additions: 41, deletions: 6 },
  { path: EVIDENCE, additions: 38, deletions: 9 },
  { path: "packages/core/src/review/config.ts", additions: 12, deletions: 3 },
  { path: COPY, additions: 6, deletions: 0 },
  { path: "packages/core/test/review/model-evidence.test.ts", additions: 128, deletions: 0 },
  { path: RENDER, additions: 23, deletions: 4 },
  { path: TEST, additions: 31, deletions: 0 },
]
const keys = (changed: Record<string, string>) =>
  Object.fromEntries(PULL_FILES.map((file) => [file.path, changed[file.path] ?? "same"]))

const usage = { input: 1000, output: 200, reasoning: 0, cacheRead: 0, cacheWrite: 0 }
const outcome = (
  input: Pick<ReviewOutcomeLite, "head" | "anchored" | "fileKeys" | "durationMs"> & Partial<ReviewOutcomeLite>,
  risk: "low" | "medium" | "high",
  summary: string,
  findings: PlacedFinding[],
): ReviewOutcomeLite => ({
  pr: 2184,
  baseRef: "main",
  checkout: { mode: "in-place", trust: "trusted", headFiles: [], fromDiff: [] },
  authored: "trusted",
  label: "Reviewing your checkout",
  report: { summary, risk, files: [], findings: [] },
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
    risk,
  },
  skipped: [{ path: "pnpm-lock.yaml", reason: "lockfile" }],
  files: PULL_FILES,
  cost: { ...usage, costUsd: 0, kind: "codium", model: MODEL },
  specialists: [{ name: "review", status: "ok" }],
  sessions: ["ses_review_1"],
  banners: [],
  notes: [],
  unreviewed: [],
  ...input,
})

/** The two runs over the Overview's own lines for them (vectorscope.ts, RUNS). */
export const REVIEWED: Record<string, Partial<VectorscopeRun>> = {
  "run-1": {
    pr: { number: 2184, head: HEAD },
    after: "run-3",
    done: { dismissed: { f5: "Intended behaviour" } },
    code: codeOf(["f1", "f2", "f3", "f4", "f5"]),
    outcome: outcome(
      {
        head: HEAD,
        durationMs: 124_000,
        anchored: anchored(["f1", "f2", "f3", "f4", "f5"]),
        fileKeys: keys({ [REVIEW]: "second", [RENDER]: "second", [TEST]: "second" }),
        carried: 2,
        context: { callers: 14, checks: 6, failing: 1, instructions: true },
        verification: { checked: 1, rejected: 0, status: "ok" },
        notes: [
          "The double-check stopped at its step limit before it reached 1 finding. That finding reads as not double-checked.",
        ],
        passes: [
          { ...usage, name: "review", model: MODEL, costKind: "codium" },
          { ...usage, name: "verify", model: MODEL, costKind: "codium" },
        ],
        fixes: {
          f1: {
            path: RENDER,
            line: 88,
            endLine: 88,
            above: [],
            below: [],
            before: [CODE.f1.lines[3]!],
            after: [crash.suggestion!],
          },
        },
      },
      "high",
      "One blocking finding: the new CLI report reads `evidence` from findings saved before the field existed, so `vector review` stops with an error. One concern about how stale evidence is coloured, and two nits.",
      [crash, tone, twice, fixture, copy],
    ),
  },
  "run-3": {
    pr: { number: 2184, head: BEFORE },
    done: { dismissed: { f5: "Intended behaviour" } },
    code: codeOf(["f6", "f3"]),
    outcome: outcome(
      {
        head: BEFORE,
        durationMs: 112_000,
        anchored: anchored(["f6", "f3"]),
        fileKeys: keys({ [REVIEW]: "first", [RENDER]: "first", [TEST]: "first" }),
        context: { callers: 11, checks: 6, failing: 0, instructions: true },
        verification: { checked: 2, rejected: 0, status: "ok" },
        passes: [
          { ...usage, name: "review", model: MODEL, costKind: "codium" },
          { ...usage, name: "verify", model: MODEL, costKind: "codium" },
        ],
      },
      "medium",
      "One concern: stale evidence is still labelled as checked. Two nits about names and copy.",
      [stale, twice, copy],
    ),
  },
}

/** What GitHub says about #2184 beyond its line in the list. */
export const PULL_DETAIL = {
  body: "Adds an evidence state to each Vectorscope finding: checked, missing or stale. The review card and the CLI report show a note when evidence is missing or older than the head commit.\n\nStale is decided against the head commit time, so carried findings read as stale until they are double-checked again.",
  files: PULL_FILES,
  comments: [
    {
      author: "you",
      body: "Pushed a fix for the stale label and the CLI output.",
      createdAt: new Date(minutes(120)).toISOString(),
    },
  ],
}

/** The two files a third review reads again, as they are in the checkout: the start the diff changes, then the code. */
export const CONTENT: Record<string, string> = Object.fromEntries(
  [
    { path: RENDER, code: [CODE.f1, CODE.f2] },
    { path: TEST, code: [CODE.f4] },
  ].map((file) => {
    const lines = ["const kept = 2", "const added = 3", "export { kept }"]
    file.code.forEach((part) => part.lines.forEach((line, index) => (lines[part.from - 1 + index] = line)))
    return [file.path, `${Array.from(lines, (line) => line ?? "").join("\n")}\n`]
  }),
)

/** The diff of that review. */
export const PULL_DIFF = Object.keys(CONTENT)
  .map((path) =>
    [
      `diff --git a/${path} b/${path}`,
      "index 1111111..3333333 100644",
      `--- a/${path}`,
      `+++ b/${path}`,
      "@@ -1,2 +1,3 @@",
      "-const kept = 1",
      "+const kept = 2",
      "+const added = 3",
      " export { kept }",
      "",
    ].join("\n"),
  )
  .join("")
