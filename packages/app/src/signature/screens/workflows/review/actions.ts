// Merge, discard and pull request from a review, on exactly what the person looked at (U26C).
//
// The bridge's merge takes whatever the agent's folder holds when it runs. So each action here first asks for the
// agent's current state and compares it with what was on screen when the person pressed; anything else than the same
// diff stops it and says so. One action runs per agent, kept outside the sheet: closing and reopening it, or a second
// press, never starts another.
import { createSignal } from "solid-js"
import type { ParallelWorkspaceRecord } from "@/pages/layout-new"
import type { MergeSelection, RunActions, ShellBridge } from "@/signature/frame/shell-bridge"
import type { VxsKey } from "@/signature/i18n"
import { isClosed, isWorking, sameChanges, selectionHolds, type Changes } from "./model"

export type ReviewStep = "merge" | "selection" | "pullRequest" | "discard"
/** What the person is told: one of ours, or the desktop's own words. */
export type ReviewNote = { key: VxsKey; tone: "warning" | "failed" } | { text: string; tone: "failed" }

type Bridge = Pick<ShellBridge, "parallelRecords" | "workspaces">
type Runs = Pick<ShellBridge, "swarmRuns"> & { runs: Pick<RunActions, "mergeSelection"> }

const [pending, setPending] = createSignal<Record<string, ReviewStep | undefined>>({})
const [notes, setNotes] = createSignal<Record<string, ReviewNote | undefined>>({})
// A list that was already on its way when a merge finished still shows the agent as open. This remembers better.
const [settled, setSettled] = createSignal<Record<string, ParallelWorkspaceRecord>>({})

export const pendingStep = (id: string) => pending()[id]
export const reviewNote = (id: string) => notes()[id]
export const setReviewNote = (id: string, note?: ReviewNote) => setNotes((all) => ({ ...all, [id]: note }))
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

/** Whether the agent is still the one on screen; `holds` compares what it changed. */
async function check(bridge: Bridge, id: string, step: ReviewStep, holds: (changes: Changes) => boolean) {
  bridge.workspaces.clearError()
  await bridge.workspaces.refresh(id)
  const error = bridge.workspaces.error()
  // An agent whose folder cannot be read can still be thrown away, never merged.
  if (error && step !== "discard") return failure(error, "vxs.review.failed")
  const record = bridge.parallelRecords().find((item) => item.id === id)
  if (!record) return warning("vxs.review.missing")
  if (isClosed(record)) return warning("vxs.review.alreadyClosed")
  if (isWorking(record)) return warning("vxs.review.stillWorking")
  if (!holds(record)) return warning(step === "discard" ? "vxs.review.changedDiscard" : "vxs.review.changed")
}

const done: Record<ReviewStep, (record: ParallelWorkspaceRecord) => boolean> = {
  merge: (record) => record.mergeState === "merged",
  // A blocked selective merge comes back as a record with its reason.
  selection: (record) => isClosed(record) || !record.error,
  pullRequest: (record) => !!record.pullRequestUrl,
  discard: (record) => record.mergeState === "discarded",
}

function perform(
  bridge: Bridge,
  id: string,
  step: ReviewStep,
  holds: (changes: Changes) => boolean,
  act: () => Promise<void>,
) {
  return exclusively(id, step, async () => {
    const stopped = await check(bridge, id, step, holds)
    if (stopped) return stopped
    bridge.workspaces.clearError()
    await act()
    const error = bridge.workspaces.error()
    const record = bridge.parallelRecords().find((item) => item.id === id)
    if (record && isClosed(record)) setSettled((all) => ({ ...all, [id]: record }))
    if (record && !error && done[step](record)) return
    return failure(error || record?.error || "", "vxs.review.failed")
  })
}

/** Each takes the changes that were on screen when the person confirmed. All return true when it worked. */
export const mergeAll = (bridge: Bridge, id: string, shown: Changes) =>
  perform(
    bridge,
    id,
    "merge",
    (current) => sameChanges(current, shown),
    () => bridge.workspaces.merge(id),
  )

export const openPullRequest = (bridge: Bridge, id: string, shown: Changes) =>
  perform(
    bridge,
    id,
    "pullRequest",
    (current) => sameChanges(current, shown),
    () => bridge.workspaces.pullRequest(id),
  )

export const discardAll = (bridge: Bridge, id: string, shown: Changes) =>
  perform(
    bridge,
    id,
    "discard",
    (current) => sameChanges(current, shown),
    () => bridge.workspaces.discard(id),
  )

/** `keys` name the approved parts by their content (model.ts); every one must still be there. */
export const mergeApproved = (bridge: Bridge, id: string, selection: MergeSelection, keys: string[]) =>
  perform(
    bridge,
    id,
    "selection",
    (changes) => selectionHolds(changes, keys),
    () => bridge.workspaces.mergeSelection(id, selection),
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
) =>
  exclusively(id, "selection", async () => {
    const run = bridge.swarmRuns().find((item) => item.id === id)
    if (!run) return warning("vxs.review.missing")
    if (run.status !== "needs review") return warning("vxs.review.runClosed")
    if (!selectionHolds(run, keys)) return warning("vxs.review.changed")
    bridge.workspaces.clearError()
    await bridge.runs.mergeSelection(id, selection)
    const after = bridge.swarmRuns().find((item) => item.id === id)
    const error = bridge.workspaces.error() || (after?.status === "merged" ? "" : (after?.error ?? ""))
    if (error || !after) return failure(error, "vxs.review.failed")
  })

/** Stop and Send report through the same line. */
export async function report(bridge: Bridge, id: string, act: () => Promise<void>) {
  setReviewNote(id)
  bridge.workspaces.clearError()
  await act()
  const error = bridge.workspaces.error()
  if (error) setReviewNote(id, { text: error, tone: "failed" })
}
