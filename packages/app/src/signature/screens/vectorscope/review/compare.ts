// What one review says about the ones before it: which findings are new, which are still there and which are gone, how
// good the evidence behind each one is, and the code each one is about. The reviews are the runs this repository keeps
// (../runs.ts); each names the run it went on from. Pure.
import { findingGroups, type ReviewFindingView, type ReviewOutcomeLite } from "@/features/pull-requests/ai-review"
import { verdictOf } from "../runs"

/**
 * `checked`: a second pass confirmed the finding in the code that is there now. `stale`: it was confirmed, but in an
 * older version: the finding was carried over, or commits were pushed since. `missing`: nothing confirmed it.
 */
export type Evidence = "checked" | "missing" | "stale"

export type Reviewed = { id: string; after?: string; outcome: ReviewOutcomeLite }

export const findingsOf = (outcome: ReviewOutcomeLite) => findingGroups(outcome).flatMap((group) => group.findings)

export type Comparison = ReturnType<typeof compareRun>

/** `head` is the commit the pull request is at now; without it, the commit that was reviewed. */
export function compareRun(run: Reviewed, find: (id: string) => Reviewed | undefined, head = run.outcome.head) {
  const last = (at: Reviewed) => (at.after === undefined ? undefined : find(at.after))
  // The review that last read a finding. A later one takes it over unread while its file's diff stays the same.
  const readBy = (finding: ReviewFindingView, at = run): Reviewed => {
    const before = last(at)
    return before && tookOver(at.outcome, before.outcome, finding) ? readBy(finding, before) : at
  }
  const before = last(run)
  const now = findingsOf(run.outcome)
  const older = before ? findingsOf(before.outcome) : []
  const has = (list: readonly ReviewFindingView[], finding: ReviewFindingView) =>
    list.some((other) => other.id === finding.id)
  const carried = (finding: ReviewFindingView) => readBy(finding) !== run
  return {
    carried,
    /** The commit the finding was read at. */
    readAt: (finding: ReviewFindingView) => readBy(finding).outcome.head,
    evidence: (finding: ReviewFindingView): Evidence => {
      if (!finding.verified) return "missing"
      // Uncommitted changes have no commit to compare: what was carried over was not read again.
      if (run.outcome.pr === undefined) return carried(finding) ? "stale" : "checked"
      return readBy(finding).outcome.head === head ? "checked" : "stale"
    },
    tag: (finding: ReviewFindingView): "new" | "still" | undefined => {
      if (!before) return undefined
      return has(older, finding) ? "still" : "new"
    },
    /** The commit of the review before it. */
    before: before?.outcome.head,
    /** What the review before it had and this one does not, unless it stopped before it looked everywhere. */
    fixed: before && !unfinished(run.outcome) ? older.filter((finding) => !has(now, finding)) : [],
  }
}

/** Stopped, out of time or partly failed: it did not look everywhere, whatever it found (the Overview says Incomplete). */
export const unfinished = (outcome: ReviewOutcomeLite) =>
  Boolean(outcome.partial) || verdictOf(outcome) === "incomplete"

function tookOver(now: ReviewOutcomeLite, before: ReviewOutcomeLite, finding: ReviewFindingView) {
  if (!now.carried && !now.unchanged) return false
  const key = now.fileKeys?.[finding.path]
  return (
    key !== undefined &&
    key === before.fileKeys?.[finding.path] &&
    findingsOf(before).some((other) => other.id === finding.id)
  )
}

/** Lines of a file as a review read them, and which of them the finding is about. */
export type CodeLines = { from: number; lines: string[]; start: number; end: number }

const AROUND = 3
const LINE_KEPT = 200

/**
 * The lines around a finding, cut from the file while it still reads as the review read it. `read` is the code the
 * finding was tied to, which ends at its line or starts there. Undefined when the file has moved on.
 */
export function codeAround(file: string, line: number, read: string): CodeLines | undefined {
  const lines = file.replaceAll("\r\n", "\n").split("\n")
  const kept = read.split("\n")
  const start = [line - kept.length + 1, line].find(
    (from) => from > 0 && kept.every((text, index) => lines[from - 1 + index]?.trimEnd() === text.trimEnd()),
  )
  if (start === undefined) return undefined
  const end = start + kept.length - 1
  const from = Math.max(1, start - AROUND)
  return { from, lines: lines.slice(from - 1, end + AROUND).map((text) => text.slice(0, LINE_KEPT)), start, end }
}

/** Only the lines the review itself kept: for a file that changed, or was never in the checkout. */
export function codeRead(line: number, read: string | undefined): CodeLines | undefined {
  if (!read?.trim()) return undefined
  const lines = read.split("\n").map((text) => text.slice(0, LINE_KEPT))
  const from = Math.max(1, line - lines.length + 1)
  return { from, lines, start: from, end: from + lines.length - 1 }
}
