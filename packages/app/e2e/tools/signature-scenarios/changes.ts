// The Changes board's data (U18) on top of the panel scenario: real patches for its six files (its `ALL`,
// Changes.dc.html), the one file the last turn edited (its `TURN`), its line comment, and no changes at all for the
// empty state. panels.ts stays as it is; this file wraps it.

import type { Route } from "@playwright/test"
import { minutes, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import { agentWorkspaces, chatReviews, chatTurn, type Item } from "./conversation"
import panels from "./panels"
import { routeReviews } from "./reviews"

const FEATURE = "packages/app/src/features/pull-requests"
const REVIEW = "packages/core/src/review"
export const AI_REVIEW = `${FEATURE}/ai-review.ts`

/** One hunk: where it starts on each side, its function context and its lines (" ", "+" or "-" first). */
export type Hunk = { old: number; new: number; context?: string; lines: string[] }

export function patch(file: string, hunks: Hunk[]) {
  return [
    `--- ${file}`,
    `+++ ${file}`,
    ...hunks.flatMap((hunk) => [
      `@@ -${hunk.old},${hunk.lines.filter((line) => !line.startsWith("+")).length} +${hunk.new},${hunk.lines.filter((line) => !line.startsWith("-")).length} @@${hunk.context ? ` ${hunk.context}` : ""}`,
      ...hunk.lines,
    ]),
    "",
  ].join("\n")
}

/** A later hunk a row only counts ("⋯ 2 more hunks"): one added line. */
const extra = (start: number): Hunk => ({ old: start, new: start + 1, lines: [`+// ${start}`] })

const TO_FINDING = "function toFinding(raw: RawFinding, ctx: ReviewContext): Finding {"

// The reader's two hunks: 141 unchanged lines above the first and 38 between them, as the board folds them.
const AI: Hunk[] = [
  {
    old: 142,
    new: 142,
    context: TO_FINDING,
    lines: [
      "   const verified = ctx.verify.get(raw.id)",
      '-  const evidence = verified ? "checked" : "missing"',
      "+  const evidence = !verified",
      '+    ? "missing"',
      "+    : verified.at < ctx.head.committedAt",
      '+      ? "stale"',
      '+      : "checked"',
      "   return {",
      "     id: raw.id,",
      "     severity: raw.severity,",
      "+    evidence,",
      "+    evidenceAt: verified?.at,",
      "     title: raw.title,",
    ],
  },
  {
    old: 186,
    new: 192,
    lines: [
      " export function summarize(findings: Finding[]) {",
      "-  const checked = findings.filter((f) => f.verified).length",
      '+  const checked = findings.filter((f) => f.evidence === "checked").length',
      '+  const stale = findings.filter((f) => f.evidence === "stale").length',
      "   return { checked, stale, total: findings.length }",
    ],
  },
]

const HUNKS: { file: string; additions: number; deletions: number; status: string; hunks: Hunk[] }[] = [
  { file: AI_REVIEW, additions: 93, deletions: 14, status: "modified", hunks: AI },
  {
    file: `${FEATURE}/pull-requests.tsx`,
    additions: 41,
    deletions: 6,
    status: "modified",
    hunks: [
      {
        old: 1611,
        new: 1611,
        context: "function FindingCard(props: { finding: Finding }) {",
        lines: [
          "   <FindingHeader finding={props.finding} />",
          '+  <Show when={props.finding.evidence !== "checked"}>',
          "+    <EvidenceNote state={props.finding.evidence} />",
          "+  </Show>",
          "   <FindingBody finding={props.finding} />",
          " ",
          "+",
        ],
      },
      extra(1680),
      extra(1740),
    ],
  },
  {
    file: `${REVIEW}/model-evidence.ts`,
    additions: 38,
    deletions: 9,
    status: "modified",
    hunks: [
      {
        old: 58,
        new: 58,
        context: "export function evidenceFor(model: ModelRef, now: Date) {",
        lines: [
          "   const record = certificates.find((item) => item.model === model.id)",
          '-  if (!record) return { status: "unvetted" }',
          '+  if (!record) return { status: "unvetted", checkedAt: undefined }',
          '+  if (record.expires < now) return { status: "expired", checkedAt: record.at }',
        ],
      },
      extra(90),
    ],
  },
  {
    file: `${REVIEW}/config.ts`,
    additions: 12,
    deletions: 3,
    status: "modified",
    hunks: [
      {
        old: 88,
        new: 88,
        context: "const FIELDS = {",
        lines: [
          '   modelEvidence: field.enum(["off", "warn"]).default("off"),',
          "+  // Older than the head commit counts as stale.",
          '+  staleEvidence: field.enum(["warn", "off"]).default("warn"),',
        ],
      },
      extra(120),
    ],
  },
  {
    file: "packages/app/src/i18n/en.ts",
    additions: 6,
    deletions: 0,
    status: "modified",
    hunks: [
      {
        old: 1490,
        new: 1490,
        lines: [
          '   "review.finding.verified": "Double-checked",',
          '+  "review.evidence.missing": "No evidence on record for this finding",',
          '+  "review.evidence.stale": "Evidence may be stale",',
        ],
      },
    ],
  },
  {
    file: "packages/core/test/review/model-evidence.test.ts",
    additions: 128,
    deletions: 0,
    status: "added",
    hunks: [
      {
        old: 0,
        new: 1,
        lines: [
          '+test("evidence older than the head commit is stale", () => {',
          '+  const finding = toFinding(raw, context({ verifiedAt: "2026-11-01", head: "2026-11-08" }))',
          '+  expect(finding.evidence).toBe("stale")',
          "+})",
        ],
      },
    ],
  },
]

// The lines the board shows when a fold is opened; the rest of the file is filler nobody sees.
const AROUND: Record<number, string[]> = {
  138: [
    "function toFinding(raw: RawFinding, ctx: ReviewContext): Finding {",
    "  // A finding keeps the location the reviewer saw.",
    "  const location = resolveLocation(raw, ctx.files)",
    "  if (!location) return orphanFinding(raw)",
  ],
  154: ["    location,", "    body: raw.body,", "    suggestion: raw.suggestion,", "  }", "}"],
  189: ["", "/** How many findings stand on checked evidence, and how many on stale. */", ""],
}

// ai-review.ts as the engine sends a change: the whole file on both sides, so the reader folds the unchanged lines and
// counts them.
function wholeFile(file: string, hunks: Hunk[], length: number) {
  const lines = Array.from({ length }, (_, index) => `// line ${index + 1}`)
  Object.entries(AROUND).forEach(([start, block]) => lines.splice(Number(start) - 1, block.length, ...block))
  const body: string[] = []
  let next = 1
  for (const hunk of hunks) {
    body.push(...lines.slice(next - 1, hunk.new - 1).map((line) => ` ${line}`), ...hunk.lines)
    next = hunk.new + hunk.lines.filter((line) => !line.startsWith("-")).length
  }
  body.push(...lines.slice(next - 1).map((line) => ` ${line}`))
  return `diff --git a/${file} b/${file}\n${patch(file, [{ old: 1, new: 1, lines: body }])}`
}

export const CHANGED = HUNKS.map(({ hunks, ...item }) => ({
  ...item,
  patch: item.file === AI_REVIEW ? wholeFile(item.file, hunks, 195) : patch(item.file, hunks),
}))

/** What the last turn edited. */
const TURN = [
  {
    file: AI_REVIEW,
    additions: 9,
    deletions: 2,
    status: "modified",
    patch: patch(AI_REVIEW, [
      {
        old: 143,
        new: 143,
        context: TO_FINDING,
        lines: [
          "   const evidence = !verified",
          '     ? "missing"',
          '-    : "checked"',
          "+    : verified.at < ctx.head.committedAt",
          '+      ? "stale"',
          '+      : "checked"',
        ],
      },
    ]),
  },
]

/**
 * The board's one comment, on line 145 of ai-review.ts, under the key the app keeps the session's comments in (the
 * workspace name is made from the project's folder, /Users/you/vector).
 */
function comment() {
  return {
    [`vector.workspace.L1VzZXJzL3lv.7d0pb6.dat:session:${WARN_ID}:comments`]: JSON.stringify({
      comments: {
        [AI_REVIEW]: [
          {
            id: "cmt_line_145",
            file: AI_REVIEW,
            selection: { start: 145, end: 145, side: "additions" },
            comment: "Compare with the head commit time, not the branch’s first commit.",
            time: 1,
          },
        ],
      },
    }),
  }
}

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })

/** `tail` adds unchanged lines after ai-review.ts's last change, which the board's file does not have. */
/** `chat`: the board's conversation beside the panel, with its review and what that found. */
export default function scenario(
  options: ScenarioOptions & { empty?: boolean; tail?: number; chat?: boolean } = {},
): Scenario {
  const base = panels(options)
  const open = projects[0]!
  const diff = options.empty
    ? []
    : CHANGED.map((item) => {
        if (!options.tail || item.file !== AI_REVIEW) return item
        const hunks = HUNKS.find((other) => other.file === item.file)!.hunks
        return { ...item, patch: wholeFile(item.file, hunks, 195 + options.tail) }
      })
  const messages = base.mock.pageMessages
  return {
    ...base,
    storage: { ...base.storage, ...(options.empty ? {} : comment()) },
    mock: {
      ...base.mock,
      ...(options.chat ? { capabilities: { ...base.mock.capabilities, vectorscopeRuns: true } } : {}),
      vcsDiff: diff,
      // "Open in editor" reads the file.
      fileContent: (path: string) => ({ type: "text", content: `// ${path}\n` }),
      events: () => [{ directory: open.directory, payload: { type: "session.diff", properties: { sessionID: WARN_ID, diff } } }],
      // "Last turn changes" lists what the last message's summary holds.
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: Item[] }
        const items =
          options.chat && id === WARN_ID ? chatTurn(page.items, open.directory, minutes(30)) : page.items
        return {
          ...page,
          items: items.map((item) =>
            item.info.role === "user" && !options.empty ? { ...item, info: { ...item.info, summary: { diffs: TURN } } } : item,
          ),
        }
      },
    },
    setup: async (page, baseURL) => {
      await base.setup?.(page, baseURL)
      if (options.chat) {
        await agentWorkspaces(page)
        await routeReviews(page, WARN_ID, () => chatReviews(minutes(30)))
      }
      // Registered after panels.ts's route for the same address, so this answer wins.
      await page.route(new RegExp(`/session/${WARN_ID}/diff(?:\\?|$)`), (route) =>
        route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())
          ? json(route, diff)
          : route.fallback(),
      )
    },
  }
}
