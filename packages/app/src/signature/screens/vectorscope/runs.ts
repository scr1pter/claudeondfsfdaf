// The Overview's recent runs: what a run leaves behind once it is over, and the words its row shows. Vector kept only
// the last review of a subject, in memory; this keeps the last 20 of each repository on this computer, with the review
// itself, so a run can be opened again. Pure, so it is tested without the app; state.ts stores the list.
//
// Only reviews started here are written. A run from the terminal, a message or an automation leaves nothing this app
// can read yet; `title` and `origin` are how such a run names itself once it does.
import { formatDuration, formatUsd } from "@vectordevai/core/review/format"
import { reviewVerdict } from "@vectordevai/core/review/verdict"
import { Billing } from "@vectordevai/schema/billing"
import { countBySeverity, findingGroups, type ReviewOutcomeLite } from "@/features/pull-requests/ai-review"
import type { CodeLines } from "./review/compare"

/** How many runs a repository keeps. */
export const RUNS_KEPT = 20

export type Verdict = "clean" | "findings" | "blocking" | "incomplete" | "not-reviewed"

/** Where a review's diff goes. */
export type SendsTo =
  | { to: "codium" }
  /** A model server on this computer, or on the user's network. */
  | { to: "this-computer" }
  | { to: "your-network"; server: string }
  /** A provider's own cloud. */
  | { to: "provider"; name: string }

export type VectorscopeRun = {
  id: string
  /** When it ended (ms). */
  at: number
  verdict: Verdict
  /** A pull request, the uncommitted changes, or something else that names itself. */
  pr?: { number: number; head?: string }
  changes?: { files: number }
  title?: string
  model?: string
  /** Where the diff went. Empty: nothing was sent. */
  sends: SendsTo[]
  cost?: string
  durationMs?: number
  counts?: { blocking: number; concern: number; nit: number }
  /** Against the review before it: what it no longer found, what it found again and what is new. */
  delta?: { fixed: number; open: number; added: number }
  /** Why it is not a full review. */
  note?: string
  /** Where it was started, when not on this screen: a command, and the words after it. */
  origin?: { code?: string; text: string }
  /** The review itself, without the files it read. */
  outcome?: ReviewOutcomeLite
  /** The run it went on from: the review whose findings it took over where a file had not changed. */
  after?: string
  /** Finding id → the code around it, as this review read it. */
  code?: Record<string, CodeLines>
  /** What the person did with it: the findings they dismissed, with the reason, and that they posted it. */
  done?: { dismissed: Record<string, string>; posted?: { note?: string } }
}

/** What the store holds, without what this version cannot draw: one bad line must not take the screen down. */
export function readRuns(value: unknown): { list: VectorscopeRun[] } {
  const list = isRecord(value) && Array.isArray(value.list) ? value.list : []
  return {
    list: list.filter(isRun).map((run) => {
      if (isOutcome(run.outcome)) return run
      return { ...run, outcome: undefined }
    }),
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const VERDICTS: Record<Verdict, true> = {
  clean: true,
  findings: true,
  blocking: true,
  incomplete: true,
  "not-reviewed": true,
}

const isRun = (value: unknown): value is VectorscopeRun =>
  isRecord(value) &&
  typeof value.id === "string" &&
  typeof value.at === "number" &&
  typeof value.verdict === "string" &&
  Object.hasOwn(VERDICTS, value.verdict) &&
  Array.isArray(value.sends) &&
  value.sends.every((item) => isRecord(item) && typeof item.to === "string") &&
  (value.pr === undefined || (isRecord(value.pr) && typeof value.pr.number === "number")) &&
  (value.changes === undefined || isRecord(value.changes)) &&
  Boolean(value.pr || value.changes || value.title)

const isOutcome = (value: unknown): value is ReviewOutcomeLite =>
  isRecord(value) &&
  isRecord(value.report) &&
  isRecord(value.checkout) &&
  isRecord(value.anchored) &&
  isRecord(value.selection) &&
  Array.isArray(value.selection.inline)

/** Newest first, and never more than a repository keeps. */
export const addRun = (runs: readonly VectorscopeRun[], run: VectorscopeRun) => [run, ...runs].slice(0, RUNS_KEPT)

export function verdictOf(outcome: ReviewOutcomeLite): Verdict {
  const verdict = reviewVerdict({
    kind: "outcome",
    outcome: { ...outcome, unreviewed: outcome.unreviewed ?? [] },
  }).verdict
  if (verdict === "clean-complete") return "clean"
  if (verdict === "policy-skip") return "not-reviewed"
  return verdict
}

/** What a finished review leaves behind. `names` words the models it ran on, `sends` says where each one runs. */
export function finishedRun(input: {
  outcome: ReviewOutcomeLite
  previous?: ReviewOutcomeLite
  at: number
  names: (model: string) => string
  sends: (model: string) => SendsTo
  /** The model picked before it started, for a review that reports none. */
  model?: string
  /** The run it went on from. */
  after?: string
  /** The findings that stay dismissed from the review before it: they are not open. */
  dismissed?: Readonly<Record<string, string>>
}): VectorscopeRun {
  const outcome = input.outcome
  const verdict = verdictOf(outcome)
  const sent = outcome.sessions.length > 0 && !outcome.unchanged
  const models = outcome.cost ? outcome.cost.model.split(" + ") : input.model ? [input.model] : []
  const sends = sent ? models.map(input.sends) : []
  const ids = (review: ReviewOutcomeLite) =>
    new Set(findingGroups(review).flatMap((group) => group.findings.map((finding) => finding.id)))
  const now = ids(outcome)
  const before = input.previous && ids(input.previous)
  return {
    id: `${input.at}-${outcome.pr ?? "changes"}`,
    at: input.at,
    verdict,
    ...(outcome.pr === undefined
      ? { changes: { files: outcome.files.length + outcome.skipped.length } }
      : { pr: { number: outcome.pr, head: outcome.head } }),
    ...(models.length ? { model: models.map(input.names).join(" + ") } : {}),
    sends: sends.filter((item, index) => sends.findIndex((other) => sameSends(other, item)) === index),
    ...(sent ? { cost: runCost(outcome.cost, sends), durationMs: outcome.durationMs } : {}),
    ...(verdict === "not-reviewed" ? {} : { counts: countBySeverity(findingGroups(outcome)) }),
    // A review that stopped early did not look everywhere, so a finding it does not have is not one it saw fixed.
    ...(before && verdict !== "incomplete" && verdict !== "not-reviewed"
      ? {
          delta: {
            fixed: [...before].filter((id) => !now.has(id)).length,
            open: [...now].filter((id) => before.has(id) && !input.dismissed?.[id]).length,
            added: [...now].filter((id) => !before.has(id)).length,
          },
        }
      : {}),
    ...(verdict === "incomplete" || verdict === "not-reviewed"
      ? { note: plain(outcome.banners[0] ?? outcome.notes[0] ?? "") || undefined }
      : {}),
    ...(input.after ? { after: input.after } : {}),
    // The files as they read at that commit are large, and only the review while it ran needed them.
    outcome: { ...outcome, checkout: { ...outcome.checkout, headFiles: [] } },
  }
}

/** A review that ended with an error: not reviewed, and why. */
export function failedRun(input: {
  subject: Pick<VectorscopeRun, "pr" | "changes">
  at: number
  durationMs: number
  model?: string
  /** Where the diff went, when a reviewer had started; empty when nothing had been sent. */
  sends: SendsTo[]
  reason: string
}): VectorscopeRun {
  return {
    id: `${input.at}-${input.subject.pr?.number ?? "changes"}`,
    at: input.at,
    verdict: "not-reviewed",
    ...input.subject,
    ...(input.model ? { model: input.model } : {}),
    sends: input.sends,
    ...(input.sends.length ? { durationMs: input.durationMs } : {}),
    note: plain(input.reason),
  }
}

export const sameSends = (a: SendsTo, b: SendsTo) =>
  a.to === b.to &&
  (a.to !== "your-network" || a.server === (b as typeof a).server) &&
  (a.to !== "provider" || a.name === (b as typeof a).name)

/** What a run cost, in the words of the review's own footer, without the model and the token counts beside it. */
export function runCost(cost: ReviewOutcomeLite["cost"], sends: readonly SendsTo[]) {
  if (!cost) return undefined
  const own = sends.length > 0 && sends.every((item) => item.to === "this-computer" || item.to === "your-network")
  if (own && cost.costUsd === 0 && cost.kind !== "codium" && !cost.codium) return "no charge (local model)"
  if (cost.kind === "codium") return Billing.LABEL
  const extra = cost.codium ? ` + ${Billing.LABEL}` : ""
  if (cost.kind === "free") return `free${extra}`
  if (cost.kind === "plan") return `subscription sign-in${extra}`
  if (cost.kind === "priced" && !cost.usageMissing)
    return `${cost.partial ? "at least " : ""}${formatUsd(cost.costUsd)}${extra}`
  return `cost unknown${extra}`
}

/** "2m 04s": the seconds keep two digits, so the durations line up down the list. */
export const runDuration = (ms: number) => formatDuration(ms).replace(/m (\d)s$/, "m 0$1s")

/** "4m ago", "15h ago", "yesterday", "3d ago", "Nov 2". */
export function runAge(at: number, now: number) {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 18 * 60) return `${Math.floor(minutes / 60)}h ago`
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000)
  if (days <= 1) return "yesterday"
  if (days < 30) return `${days}d ago`
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

/** "Today at 4:56 PM", for the age's tooltip. */
export function runMoment(at: number, now: number) {
  const time = new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
  const days = Math.round((midnight(now) - midnight(at)) / 86_400_000)
  if (days === 0) return `Today at ${time}`
  if (days === 1) return `Yesterday at ${time}`
  return `${new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })} at ${time}`
}

const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0)

/** The first sentence or two of a note, without the Markdown it is posted with. */
function plain(text: string) {
  const line = text
    .replaceAll("**", "")
    .replaceAll("`", "")
    .replace(/^Partial review\.\s*/, "")
    .trim()
  return line.length > 200 ? `${line.slice(0, 199).trimEnd()}…` : line
}
