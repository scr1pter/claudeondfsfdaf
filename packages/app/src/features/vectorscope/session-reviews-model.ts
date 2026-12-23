import type { DecodedRun } from "@vectordevai/core/review/local-result"
import type { ReviewRun } from "@vectordevai/schema/review-run"

/** One Vectorscope review started from a conversation, as its transcript shows it. */
export type SessionReview = {
  runID: string
  startedAt: number
  state: "running" | "done" | "stopped" | "unfinished"
  /** How many findings the verified result holds; only for `done`. */
  findings: number
  /** How many agents of its own a running review has started, and how many of them have not answered yet. */
  agents: number
  working: number
  /** A finished review with nothing open, after an earlier one of the same changes that had findings. */
  recheck: boolean
}

export type ReviewFact = Omit<SessionReview, "recheck"> & { kind: ReviewRun.Target["kind"] }

/** What the engine's record of a run says without its result. A run whose outcome it lost says nothing. */
export function summaryFact(run: ReviewRun.Summary): ReviewFact | undefined {
  if (run.status === "unknown") return
  const base = {
    runID: run.runID,
    startedAt: run.startedAt,
    kind: run.request.target.kind,
    findings: 0,
    agents: 0,
    working: 0,
  }
  if (run.status === "running") return { ...base, state: "running" }
  return { ...base, state: run.status === "cancelled" ? "stopped" : "unfinished" }
}

/** The fact once the result is read and verified: only a complete review counts as done. */
export function resultFact(fact: ReviewFact, decoded: DecodedRun | undefined): ReviewFact {
  const selection = decoded?.result?.outcome?.selection
  if (!selection || !["blocking", "findings", "clean-complete"].includes(decoded.verdict.verdict)) return fact
  return {
    ...fact,
    state: "done",
    findings: [selection.inline, selection.outsideDiff, selection.elsewhere, selection.nits, selection.overflow].flat()
      .length,
  }
}

/** The reviews oldest first, each told whether it re-checked what an earlier one had found. */
export function sessionReviews(facts: readonly ReviewFact[]): SessionReview[] {
  const ordered = facts.toSorted((a, b) => a.startedAt - b.startedAt)
  return ordered.map((fact, index) => ({
    runID: fact.runID,
    startedAt: fact.startedAt,
    state: fact.state,
    findings: fact.findings,
    agents: fact.agents,
    working: fact.working,
    recheck:
      fact.state === "done" &&
      fact.findings === 0 &&
      ordered.slice(0, index).some((item) => item.state === "done" && item.findings > 0 && item.kind === fact.kind),
  }))
}
