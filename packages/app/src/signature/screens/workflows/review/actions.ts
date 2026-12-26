// Merge, discard and pull request from a review, on exactly what the person looked at (U26C).
//
// The bridge's merge takes whatever the agent's folder holds when it runs. So each action here first asks for the
// agent's current state and compares it with what was on screen when the person pressed; anything else than the same
// diff stops it and says so. One action runs per agent, kept outside the sheet: closing and reopening it, or a second
// press, never starts another.
import { createSignal } from "solid-js"
import type { ParallelWorkspaceRecord } from "@/pages/layout-new"
import type { Expected, MergeSelection, RunActions, ShellBridge } from "@/signature/frame/shell-bridge"
import type { VxsKey } from "@/signature/i18n"
import { isClosed, isInPlace, isWorking, sameChanges, selectionGone, selectionHolds, type Changes } from "./model"

export type ReviewStep = "merge" | "selection" | "pullRequest" | "discard" | "remove"
/** What the person is told: one of ours, or the desktop's own words. */
export type ReviewNote = ({ key: VxsKey; tone: "warning" | "failed" } | { text: string; tone: "failed" }) & {
  /** The agent could not be read: the line offers to read it again. */
  unread?: boolean
  /** The desktop's question about another branch. The next press of the same action answers it. */
  asked?: Question
}
/** Whether the work may go into `branch`, the one checked out now, instead of the one it started from. */
type Question = { step: ReviewStep; branch?: string; at: number }

type Bridge = Pick<ShellBridge, "parallelRecords" | "workspaces">
type Runs = Pick<ShellBridge, "swarmRuns"> & { runs: Pick<RunActions, "mergeSelection" | "branch" | "startBranch"> }

const [pending, setPending] = createSignal<Record<string, ReviewStep | undefined>>({})
const [notes, setNotes] = createSignal<Record<string, ReviewNote | undefined>>({})
// A list that was already on its way when a merge finished still shows the agent as open. This remembers better.
const [settled, setSettled] = createSignal<Record<string, ParallelWorkspaceRecord>>({})

export const pendingStep = (id: string) => pending()[id]
export const reviewNote = (id: string) => notes()[id]
export const setReviewNote = (id: string, note?: ReviewNote) => {
  if (note && !watching.get(id)) missed.add(id)
  if (!note) missed.delete(id)
  setNotes((all) => ({ ...all, [id]: note }))
}
const watching = new Map<string, number>()
const missed = new Set<string>()
/**
 * A review of this agent or run is on screen until the returned function is called. What an earlier one said is
 * cleared; what came while none was open stays, as nobody has read it.
 */
export function watchReview(id: string) {
  if (!missed.delete(id)) setReviewNote(id)
  watching.set(id, (watching.get(id) ?? 0) + 1)
  return () => void watching.set(id, watching.get(id)! - 1)
}
/** The agent as the bridge lists it, or as its merge or discard left it when the list is behind. */
export function reviewRecord(bridge: Pick<ShellBridge, "parallelRecords">, id: string) {
  const listed = bridge.parallelRecords().find((record) => record.id === id)
  return listed && isClosed(listed) ? listed : (settled()[id] ?? listed)
}

const warning = (key: VxsKey): ReviewNote => ({ key, tone: "warning" })
const failure = (text: string, key: VxsKey): ReviewNote => (text ? { text, tone: "failed" } : { key, tone: "failed" })
const reason = (error: unknown) => (error instanceof Error && error.message ? error.message : String(error))

/** One action at a time for this id. `run` returns what to tell the person, or nothing when it worked. */
async function exclusively(id: string, step: ReviewStep, run: () => Promise<ReviewNote | undefined>) {
  if (pending()[id]) return false
  setPending((all) => ({ ...all, [id]: step }))
  setReviewNote(id)
  const note = await run()
    .catch((error: unknown) => failure(reason(error), "vxs.review.failed"))
    .finally(() => setPending((all) => ({ ...all, [id]: undefined })))
  setReviewNote(id, note)
  return !note
}

/** Asks for the agent's current state. What to tell the person when there is none. */
async function read(bridge: Bridge, id: string): Promise<ReviewNote | undefined> {
  const done = await bridge.workspaces.refresh(id).catch(() => false)
  const error = bridge.workspaces.error()
  if (error) return { text: error, tone: "failed", unread: true }
  if (!done) return { key: "vxs.review.unread", tone: "warning", unread: true }
}

const [reading, setReading] = createSignal<Record<string, boolean>>({})
const reads = new Map<string, number>()
export const readingAgain = (id: string) => !!reading()[id]
/**
 * Reads the agent again, for a picked one, Refresh activity and Try again. A line that says it could not be read stays
 * until the answer is there; any other line stays, as nobody may have read it yet. A running action reads for itself.
 */
export async function readAgain(bridge: Bridge, id: string) {
  if (pending()[id]) return
  const turn = (reads.get(id) ?? 0) + 1
  reads.set(id, turn)
  setReading((all) => ({ ...all, [id]: true }))
  bridge.workspaces.clearError()
  const note = await read(bridge, id)
  if (reads.get(id) !== turn) return
  setReading((all) => ({ ...all, [id]: false }))
  if (pending()[id]) return
  bridge.workspaces.clearError()
  // Once its review is closed nobody asks any more, and a change of task answers "not read" though nothing is wrong.
  if (note && !watching.get(id)) return
  if (reviewNote(id)?.unread || (note && !reviewNote(id))) setReviewNote(id, note)
}

/** Whether the agent is still the one on screen; `holds` compares what it changed. */
async function check(bridge: Bridge, id: string, step: ReviewStep, holds: (changes: Changes) => boolean) {
  bridge.workspaces.clearError()
  const unread = await read(bridge, id)
  // An agent whose folder cannot be read can still be thrown away, never merged.
  if (unread && step !== "discard") return unread
  const record = bridge.parallelRecords().find((item) => item.id === id)
  if (!record) return warning("vxs.review.missing")
  if (isClosed(record)) return warning("vxs.review.alreadyClosed")
  if (isWorking(record)) return warning("vxs.review.stillWorking")
  if (isInPlace(record)) return warning("vxs.review.inPlace")
  if (!holds(record)) return warning(step === "discard" ? "vxs.review.changedDiscard" : "vxs.review.changed")
}

const BRANCH_MS = 3_000
/** The branch a merge goes into; none without Git, and `unread` when nobody could say. */
export type Target = { branch?: string; unread?: boolean }
export const readTarget = (branch: () => Promise<string | undefined>) =>
  Promise.race([
    branch().then(
      (branch): Target => ({ branch }),
      (): Target => ({ unread: true }),
    ),
    // An engine that does not answer must not hold the merge back: the sentence then names the repository alone.
    new Promise<Target>((resolve) => setTimeout(() => resolve({ unread: true }), BRANCH_MS)),
  ])

/** Why a merge must not go on: another branch than the one named, or one that nobody can read any more. */
export async function otherTarget(
  branch: () => Promise<string | undefined>,
  into?: Target,
): Promise<VxsKey | undefined> {
  if (!into || into.unread) return
  const now = await readTarget(branch)
  if (now.unread) return "vxs.review.branchUnread"
  if (now.branch !== into.branch) return "vxs.review.branchChanged"
}

/**
 * The branch that was named, for the desktop to hold the merge to. Without one it is left out: the engine keeps saying
 * "not Git" after a `git init` in a terminal, and the desktop, which asks Git, would then refuse every time.
 */
export const expectedBranch = (into?: Target): Pick<Expected, "branch"> => (into?.branch ? { branch: into.branch } : {})

/** A press this soon after a question is the other half of a double click, not an answer. */
export const SECOND_PRESS_MS = 400

/** The branch a run's work started from: "" when it cannot be read, undefined when the desktop does not know one. */
export const runStart = (runs: Pick<RunActions, "startBranch">, id: string) => runs.startBranch(id).catch(() => "")

/**
 * What a merge tells the desktop to hold to. Work that started from another branch than the one checked out now, or from
 * one while nobody can say which that is, is sent with its own: the desktop then refuses, naming both, and merges only
 * once the person has answered that. Without a branch it asks by itself, but takes a question it asked before for
 * answered, also where nobody sees that one any more.
 */
export const heldTo = (start: string | undefined, into: Target | undefined, answered: boolean) => {
  if (start === undefined || answered || into?.branch === start) return expectedBranch(into)
  return start ? { branch: start } : {}
}

/** Whether the desktop refused with that question (`requireBranch`), and about the branch that was named here. */
export const asksBranch = (text: string, into: Target | undefined) =>
  text.includes("This work was to go into ") && (!into?.branch || text.includes(` is on ${into.branch} now.`))

/** The question on screen for this action, whichever branch it is about. */
export const branchAsked = (id: string, step: ReviewStep) => {
  const asked = reviewNote(id)?.asked
  return asked?.step === step ? asked : undefined
}

type Worked = (record: ParallelWorkspaceRecord) => boolean

/** One failed list empties the bridge's records until the next one: an outcome is looked for that long. */
const LIST_MS = 4_000
async function listed<T>(find: () => T | undefined, until = Date.now() + LIST_MS): Promise<T | undefined> {
  const found = find()
  if (found || Date.now() > until) return found
  await new Promise((resolve) => setTimeout(resolve, 100))
  return listed(find, until)
}

const refused = (text: string, step: ReviewStep, into?: Target): ReviewNote => ({
  ...failure(text, "vxs.review.failed"),
  ...(asksBranch(text, into) ? { asked: { step, branch: into?.branch, at: Date.now() } } : {}),
})

function perform(
  bridge: Bridge,
  id: string,
  step: ReviewStep,
  holds: (changes: Changes) => boolean,
  act: (held: Pick<Expected, "branch">) => Promise<void>,
  worked: Worked,
  into?: Target,
) {
  // Read before the line is cleared: a question nobody sees any more is not answered by this press.
  const question = branchAsked(id, step)
  if (question && Date.now() - question.at < SECOND_PRESS_MS) return Promise.resolve(false)
  return exclusively(id, step, async () => {
    const stopped = await check(bridge, id, step, holds)
    if (stopped) return stopped
    const other = await otherTarget(() => bridge.workspaces.branch(id), into)
    if (other) return warning(other)
    const start = bridge.parallelRecords().find((item) => item.id === id)?.sourceBranch
    bridge.workspaces.clearError()
    await act(heldTo(start, into, !!question && question.branch === into?.branch))
    // Taken over at once: it is shared with the other surfaces and with the list, so the agent's own record comes first.
    const error = bridge.workspaces.error()
    bridge.workspaces.clearError()
    const record = await listed(() => bridge.parallelRecords().find((item) => item.id === id))
    if (record && isClosed(record)) setSettled((all) => ({ ...all, [id]: record }))
    if (record && worked(record)) return
    return refused(error || record?.error || "", step, into)
  })
}

/** Each takes the changes that were on screen when the person confirmed. All return true when it worked. */
export const mergeAll = (bridge: Bridge, id: string, shown: Changes, into?: Target) =>
  perform(
    bridge,
    id,
    "merge",
    (current) => sameChanges(current, shown),
    (held) => bridge.workspaces.merge(id, undefined, { diff: shown.diff, ...held }),
    (record) => record.mergeState === "merged",
    into,
  )

export const openPullRequest = (bridge: Bridge, id: string, shown: Changes) =>
  perform(
    bridge,
    id,
    "pullRequest",
    (current) => sameChanges(current, shown),
    () => bridge.workspaces.pullRequest(id, { diff: shown.diff }),
    (record) => !!record.pullRequestUrl,
  )

export const discardAll = (bridge: Bridge, id: string, shown: Changes) =>
  perform(
    bridge,
    id,
    "discard",
    (current) => sameChanges(current, shown),
    () => bridge.workspaces.discard(id),
    (record) => record.mergeState === "discarded",
  )

/** `keys` name the approved parts by their content (model.ts); every one must still be there. */
export const mergeApproved = (bridge: Bridge, id: string, selection: MergeSelection, keys: string[], into?: Target) =>
  perform(
    bridge,
    id,
    "selection",
    (changes) => selectionHolds(changes, keys),
    (held) => bridge.workspaces.mergeSelection(id, selection, held),
    // A blocked one comes back as a record with its reason; one that threw leaves the record, and the parts, as is.
    (record) => isClosed(record) || (!record.error && selectionGone(record, keys)),
    into,
  )

/**
 * The same for a coordinated run's combined diff. The bridge cannot refresh a run, so the check is on the run as it
 * was last listed; the desktop checks every hunk again. A blocked merge shows as the run's own error.
 */
export const mergeRunApproved = (
  bridge: Runs & { workspaces: Pick<Bridge["workspaces"], "error" | "clearError"> },
  id: string,
  selection: MergeSelection,
  keys: string[],
  into?: Target,
) => {
  const question = branchAsked(id, "selection")
  if (question && Date.now() - question.at < SECOND_PRESS_MS) return Promise.resolve(false)
  return exclusively(id, "selection", async () => {
    const run = bridge.swarmRuns().find((item) => item.id === id)
    if (!run) return warning("vxs.review.missing")
    if (run.status !== "needs review") return warning("vxs.review.runClosed")
    if (!selectionHolds(run, keys)) return warning("vxs.review.changed")
    const other = await otherTarget(() => bridge.runs.branch(id), into)
    if (other) return warning(other)
    bridge.workspaces.clearError()
    const start = await runStart(bridge.runs, id)
    await bridge.runs.mergeSelection(id, selection, heldTo(start, into, !!question && question.branch === into?.branch))
    const error = bridge.workspaces.error()
    bridge.workspaces.clearError()
    const after = await listed(() => bridge.swarmRuns().find((item) => item.id === id))
    if (after && (after.status === "merged" || (!after.error && selectionGone(after, keys)))) return
    return refused(error || after?.error || "", "selection", into)
  })
}

/**
 * Takes an agent off the list: one that worked in the repository itself, whose changes stay where they are, or a closed
 * one, whose folder goes too if the desktop had to keep it. The desktop asks first when that deletes something.
 */
export const finish = (bridge: Bridge, id: string) => {
  // What the desktop asked, only while it is on screen: a question nobody sees any more is not answered by this press.
  const shown = reviewNote(id)
  return exclusively(id, "remove", async () => {
    // One failed list empties the bridge's records: it would then remove nothing and say nothing.
    if (!bridge.parallelRecords().some((record) => record.id === id)) return warning("vxs.review.missing")
    bridge.workspaces.clearError()
    await bridge.workspaces.remove(id, shown && "text" in shown ? shown.text : undefined)
    const error = bridge.workspaces.error()
    bridge.workspaces.clearError()
    if (error) return failure(error, "vxs.review.failed")
  })
}

/** Stop and Send report through the same line. */
export async function report(bridge: Bridge, id: string, act: () => Promise<void>) {
  setReviewNote(id)
  bridge.workspaces.clearError()
  await act()
  const error = bridge.workspaces.error()
  bridge.workspaces.clearError()
  if (error) setReviewNote(id, { text: error, tone: "failed" })
}
