// Vectorscope reviews as the engine keeps them: the runs of a session, and each run's result, sealed with its hash.
// The app reads both back over the review routes and shows a review only when the result verifies.

import { createHash } from "node:crypto"
import type { Page, Route } from "@playwright/test"
import type { ReviewOutcome } from "@vectordevai/core/review/types"
import { reviewVerdict } from "@vectordevai/core/review/verdict"

const AI_REVIEW = "packages/app/src/features/pull-requests/ai-review.ts"
const HEAD = "a".repeat(40)
const BASE = "b".repeat(40)

export type SampleReview = {
  id: string
  startedAt: number
  status?: "unknown" | "running" | "completed" | "failed" | "cancelled" | "interrupted"
  /** What it found: a title, or more of a finding. */
  findings?: (string | SampleFinding)[]
}

type Finding = ReviewOutcome["selection"]["elsewhere"][number]
export type SampleFinding = Partial<Finding> & {
  title: string
  /** On code this change touches in a file, but on a line outside it; without it, elsewhere in the repository. */
  outside?: boolean
}

const finding = ({ outside: _, ...found }: SampleFinding, index: number): Finding => ({
  id: `F${index + 1}`,
  path: AI_REVIEW,
  line: 147,
  side: "RIGHT",
  severity: "concern",
  category: "bug",
  body: "When the evidence timestamp is older than the head commit on this branch, the row still says ‘Evidence checked’.",
  confidence: 0.9,
  source: "review",
  verified: true,
  ...found,
})

/** One run as `GET /experimental/session/:id/review/:runID` answers it. */
export function reviewRun(sessionID: string, review: SampleReview) {
  const status = review.status ?? "completed"
  const run = {
    parentID: sessionID,
    runID: review.id,
    request: { requestID: `request_${review.id}`, target: { kind: "working-tree" as const, head: HEAD } },
    status,
    startedAt: review.startedAt,
    canStop: status === "running",
  }
  if (status !== "completed") return run
  const samples = (review.findings ?? []).map((item) => (typeof item === "string" ? { title: item } : item))
  const findings = samples.map(finding)
  const outcome: ReviewOutcome = {
    report: { summary: "The evidence check", risk: "low", files: [{ path: AI_REVIEW, note: "Read whole" }], findings },
    selection: {
      inline: [],
      outsideDiff: findings
        .filter((_, index) => samples[index]!.outside)
        .map((item) => ({ ...item, reason: "line-outside-diff" as const })),
      elsewhere: findings.filter((_, index) => !samples[index]!.outside),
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
    skipped: [],
    durationMs: 41_000,
    base: BASE,
    head: HEAD,
    mode: "full",
    unreviewed: [],
    specialists: [{ name: "review", status: "ok", steps: 1 }],
    sessions: [`${review.id}_child`],
    stats: { files: 2, additions: 125, deletions: 18 },
    notes: [],
  }
  const json = JSON.stringify({
    exitCode: 0,
    target: { kind: "uncommitted", label: "local changes", baseRef: "HEAD", mergeBase: BASE, head: HEAD },
    outcome,
    verdict: reviewVerdict({ kind: "outcome", outcome }),
  })
  return {
    ...run,
    completedAt: review.startedAt + 41_000,
    artifact: {
      version: 1 as const,
      json,
      bytes: Buffer.byteLength(json),
      sha256: createHash("sha256").update(json).digest("hex"),
    },
  }
}

/**
 * Answers the review routes of one session. `runs` is read on every request, so a test can let a review end. `agents`
 * are the sessions of the running review's own agents; the scenario's session status says which of them works.
 */
export async function routeReviews(
  page: Page,
  sessionID: string,
  runs: () => SampleReview[],
  agents: readonly string[] = [],
) {
  const reply = (route: Route, body: unknown, status = 200) =>
    route.fulfill({
      status,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(body),
    })
  const running = () => runs().find((review) => review.status === "running")
  await page.route(/\/session\/[^/]+\/children(?:\?|$)/, (route) => {
    const run = running()
    const id = new URL(route.request().url()).pathname.split("/").at(-2)
    if (!run || id !== run.id) return route.fallback()
    return reply(
      route,
      agents.map((agent) => ({ id: agent, parentID: run.id, internal: "vectorscope.review" })),
    )
  })
  await page.route(/\/experimental\/session\/[^/]+\/review(?:[/?]|$)/, (route) => {
    const [, , , session, , runID] = new URL(route.request().url()).pathname.split("/")
    if (route.request().method() !== "GET" || session !== sessionID) return reply(route, { error: "Not found" }, 404)
    const all = runs().map((review) => reviewRun(sessionID, review))
    if (runID) {
      const run = all.find((item) => item.runID === runID)
      return run ? reply(route, run) : reply(route, { error: "Not found" }, 404)
    }
    return reply(route, {
      runs: all.map((run) => {
        if (!("artifact" in run)) return { ...run, hasResult: false }
        const { artifact, ...summary } = run
        return { ...summary, hasResult: !!artifact }
      }),
    })
  })
}
