import type { DecodedRun } from "@vectordevai/core/review/local-result"
import type { ReviewRun } from "@vectordevai/schema/review-run"
import { findingGroups, quotedFix, type ReviewFindingView } from "@/features/pull-requests/ai-review"

/** One Vectorscope review started from a conversation, as its transcript shows it. */
export type SessionReview = {
  runID: string
  startedAt: number
  state: "running" | "done" | "stopped" | "unfinished"
  /** How many findings the verified result holds; only for `done`. */
  findings: number
  /** Those findings, the gravest first. */
  issues: readonly ReviewFindingView[]
  /** How many agents of its own a running review has started, and how many of them have not answered yet. */
  agents: number
  working: number
  /** A finished review with nothing open that read the files an earlier one of the same changes had findings in. */
  recheck: boolean
}

export type ReviewFact = Omit<SessionReview, "recheck"> & {
  /** What was reviewed: the kind of changes and the commit they stand on. */
  target: string
  /** The files with findings, and the files the review reports on. */
  found: string[]
  read: string[]
}

/** What the engine's record of a run says without its result. A run whose outcome it does not know says nothing. */
export function summaryFact(run: ReviewRun.Summary): ReviewFact | undefined {
  if (run.status === "unknown") return
  const base = {
    runID: run.runID,
    startedAt: run.startedAt,
    target: `${run.request.target.kind}:${run.request.target.head}`,
    found: [],
    read: [],
    findings: 0,
    issues: [],
    agents: 0,
    working: 0,
  }
  if (run.status === "running") return { ...base, state: "running" }
  return { ...base, state: run.status === "cancelled" ? "stopped" : "unfinished" }
}

/** The fact once the result is read and verified: only a complete review counts as done. */
export function resultFact(fact: ReviewFact, decoded: DecodedRun | undefined): ReviewFact {
  const outcome = decoded?.result?.outcome
  const selection = outcome?.selection
  if (
    !decoded ||
    !outcome ||
    !selection ||
    !["blocking", "findings", "clean-complete"].includes(decoded.verdict.verdict)
  )
    return fact
  const findings = [
    selection.inline,
    selection.outsideDiff,
    selection.elsewhere,
    selection.nits,
    selection.overflow,
  ].flat()
  return {
    ...fact,
    state: "done",
    findings: findings.length,
    // A review started here reads this checkout. It keeps no diff, so a fix can be applied only where the finding
    // quotes the lines it replaces.
    issues: findingGroups({
      selection,
      anchored: {},
      checkout: { mode: "in-place", trust: "trusted", headFiles: [], fromDiff: [] },
      fixes: Object.fromEntries(
        findings.flatMap((finding) => {
          const fix = quotedFix(finding)
          return fix ? [[finding.id, fix] as const] : []
        }),
      ),
    }).flatMap((group) => group.findings),
    found: [...new Set(findings.map((finding) => finding.path))],
    read: outcome.report.files.map((file) => file.path),
  }
}

/**
 * The reviews oldest first, each told whether it re-checked what an earlier one had found. After a review that may have
 * found something nobody could read (`unread`: when each started), no later one can speak for all of them.
 */
export function sessionReviews(facts: readonly ReviewFact[], unread: readonly number[] = []): SessionReview[] {
  const ordered = facts.toSorted((a, b) => a.startedAt - b.startedAt)
  return ordered.map((fact, index) => ({
    runID: fact.runID,
    startedAt: fact.startedAt,
    state: fact.state,
    findings: fact.findings,
    issues: fact.issues,
    agents: fact.agents,
    working: fact.working,
    recheck:
      fact.state === "done" &&
      fact.findings === 0 &&
      !unread.some((startedAt) => startedAt < fact.startedAt) &&
      rechecked(ordered.slice(0, index), fact),
  }))
}

/**
 * "No open findings" speaks for the earlier findings, so the clean review must have been able to see them: the same
 * changes on the same commit, and every file that had one. A commit in between takes them out of what it read.
 */
function rechecked(earlier: readonly ReviewFact[], fact: ReviewFact) {
  const open = earlier.filter((item) => item.state === "done" && item.findings > 0)
  return (
    open.length > 0 &&
    open.every((item) => item.target === fact.target && item.found.every((file) => fact.read.includes(file)))
  )
}
