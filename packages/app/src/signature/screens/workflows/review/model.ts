// What the review sheet and the selective review show and send, worked out from an agent's diff (U26C). Pure: no
// bridge, no DOM. The diff is read with today's parser (utils/unified-diff.ts), whose hunk ids the desktop checks again
// before it merges.
import { Billing } from "@vectordevai/schema/billing"
import { agentCostLabel } from "@/features/agents/agent-dashboard-model"
import type { ParallelWorkspaceRecord } from "@/pages/layout-new"
import type { MergeSelection } from "@/signature/frame/shell-bridge"
import { parseReviewDiff, reviewRows, type ReviewDiffFile, type ReviewDiffRow } from "@/utils/unified-diff"

export type ReviewPart = {
  header: string
  rows: ReviewDiffRow[]
  /** Set when this part is approved on its own. */ key?: string
}

export type ReviewFile = {
  path: string
  dir: string
  name: string
  added: number
  removed: number
  /** Changed, but the desktop sends nothing of it to look at (a new file that is not text). */
  unseen: boolean
  /** Approved and merged as one piece: a new, deleted, binary or renamed file, and every file of a managed copy. */
  whole: boolean
  /** The desktop cut it short: a merge brings more than these lines. */
  preview: boolean
  parts: ReviewPart[]
  /** What a person approves: one key a hunk, or one for the whole file. Each names its exact content. */
  keys: string[]
}

export type Approval = "approved" | "partly" | "held"

const count = (lines: string[], sign: string) =>
  lines.filter((line) => line.startsWith(sign) && !line.startsWith(sign.repeat(3))).length

/** Today's figures: every added and removed line, file headers aside. */
export function diffStats(diff: string) {
  const lines = diff ? diff.split("\n") : []
  return { added: count(lines, "+"), removed: count(lines, "-") }
}

/** What an agent changed: the diff, and every changed path, as the diff leaves out new files that are not text. */
export type Changes = Pick<ParallelWorkspaceRecord, "diff" | "changedFiles">

/** Its own object: the lists replace their records on every read. */
export const changesOf = (record?: Changes): Changes => ({
  diff: record?.diff ?? "",
  changedFiles: record?.changedFiles ?? [],
})

export const sameChanges = (left: Changes, right: Changes) =>
  left.diff === right.diff && left.changedFiles.join("\n") === right.changedFiles.join("\n")

export function reviewFiles(changes: Changes): ReviewFile[] {
  const files = parseReviewDiff(changes.diff).map((file) => {
    const slash = file.path.lastIndexOf("/") + 1
    const lines = file.raw.split("\n")
    const key = wholeKey(file)
    const text = file.hunks.length || file.binary ? undefined : wholeText(lines)
    return {
      path: file.path,
      dir: file.path.slice(0, slash),
      name: file.path.slice(slash),
      added: count(lines, "+"),
      removed: count(lines, "-"),
      whole: !file.supportsHunks,
      unseen: false,
      preview: !!text?.cut,
      parts: text
        ? [{ header: "", rows: text.rows }]
        : file.binary
          ? []
          : file.hunks.map((hunk) => ({
              header: hunk.header,
              rows: reviewRows(hunk),
              key: file.supportsHunks ? hunk.id : undefined,
            })),
      keys: file.supportsHunks ? file.hunks.map((hunk) => hunk.id) : [key],
    }
  })
  const shown = new Set(files.map((file) => file.path))
  return [...files, ...changes.changedFiles.filter((path) => !shown.has(path)).map(unseenFile)]
}

function unseenFile(path: string): ReviewFile {
  const slash = path.lastIndexOf("/") + 1
  return {
    path,
    dir: path.slice(0, slash),
    name: path.slice(slash),
    added: 0,
    removed: 0,
    unseen: true,
    whole: true,
    preview: false,
    parts: [],
    keys: [path],
  }
}

// The path alone would keep an approval after the file's content changed, so the content is part of the key.
const wholeKey = (file: ReviewDiffFile) => `${file.path}\n${file.raw}`

// Where the desktop cuts a text it writes itself (gitDiff and fallbackDiff in parallel-workspaces.ts).
const CUT = { newFile: 300, before: 80, after: 120, characters: 40_000 }

/**
 * A block with a bare "@@", which the desktop writes itself: a new file in a worktree as "+text", and both sides of a
 * managed copy's file as "- text" and "+ text".
 */
function wholeText(lines: string[]) {
  const start = lines.indexOf("@@")
  if (start < 0) return
  const copy = lines[0]!.startsWith("diff --vector ")
  const body = lines.slice(start + 1).filter((line) => !copy || (line !== "- <missing>" && line !== "+ <deleted>"))
  const side = (sign: string) => body.filter((line) => line.startsWith(sign)).map((line) => line.slice(copy ? 2 : 1))
  const before = side("-")
  const after = side("+")
  const long = [before, after].some((side) => side.join("\n").length >= CUT.characters)
  return {
    cut: long || before.length >= CUT.before || after.length >= (copy ? CUT.after : CUT.newFile),
    rows: reviewRows({
      id: "",
      filePath: "",
      header: "@@",
      lines: ["@@", ...before.map((line) => `-${line}`), ...after.map((line) => `+${line}`)],
      oldStart: 1,
      newStart: 1,
    }),
  }
}

export function approvalOf(file: ReviewFile, approved: ReadonlySet<string>): Approval {
  const some = file.keys.filter((key) => approved.has(key)).length
  if (!some) return "held"
  return some === file.keys.length ? "approved" : "partly"
}

/** Files are counted while each is one decision; with several hunks in a file, the changes are. */
export function approvalCount(files: ReviewFile[], approved: ReadonlySet<string>) {
  const keys = files.flatMap((file) => file.keys)
  return {
    unit: files.every((file) => file.keys.length === 1) ? ("files" as const) : ("changes" as const),
    approved: keys.filter((key) => approved.has(key)).length,
    total: keys.length,
  }
}

/** The approved parts that are still in the diff, as the merge takes them. */
export function approvedSelection(files: ReviewFile[], approved: ReadonlySet<string>): MergeSelection {
  return {
    hunkIds: files.filter((file) => !file.whole).flatMap((file) => file.keys.filter((key) => approved.has(key))),
    files: files.filter((file) => file.whole && approved.has(file.keys[0]!)).map((file) => file.path),
  }
}

/** Every approved part is in this diff, unchanged. */
export function selectionHolds(changes: Changes, keys: string[]) {
  const present = new Set(reviewFiles(changes).flatMap((file) => file.keys))
  return keys.every((key) => present.has(key))
}

const WORKING = ["queued", "planning", "editing", "running commands", "testing"]
type State = Pick<ParallelWorkspaceRecord, "status" | "mergeState">

export const isWorking = (record: State) => record.mergeState === "none" && WORKING.includes(record.status)
export const isClosed = (record: State) => record.mergeState !== "none"

/** The results set side by side, newest first: finished agents, not a run's own staging workspace. */
export const comparable = (records: ParallelWorkspaceRecord[]) =>
  records
    .filter((record) => record.swarmRole !== "coordinator")
    .filter((record) => !isWorking(record) && record.status !== "discarded")
    .sort((left, right) => Date.parse(right.lastActivityAt) - Date.parse(left.lastActivityAt))

export const elapsedSeconds = (record: Pick<ParallelWorkspaceRecord, "createdAt" | "lastActivityAt">) =>
  Math.max(0, Math.round((Date.parse(record.lastActivityAt) - Date.parse(record.createdAt)) / 1000)) || 0

/** Codium by name only, never a price. */
export const costLabel = (record: ParallelWorkspaceRecord) =>
  Billing.isCodium(record.provider) ? Billing.LABEL : (agentCostLabel({ ...record, running: isWorking(record) }) ?? "")

/** A link the sheet may open: the web only. */
export const webLink = (url: string | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined)
