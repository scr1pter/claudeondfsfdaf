// What the review sheet and the selective review show and send, worked out from an agent's diff (U26C). Pure: no
// bridge, no DOM. The diff is read with today's parser (utils/unified-diff.ts), whose hunk ids the
// desktop checks again before it merges.
import { Billing } from "@vectordevai/schema/billing"
import { agentCostLabel } from "@/features/agents/agent-dashboard-model"
import type { ParallelWorkspaceRecord } from "@/pages/layout-new"
import { isManagedAgentWorkspacePath } from "@/context/server"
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
  /** The path as the desktop's merge looks it up. */
  target: string
  /** Its path before the change, when that is another. */
  renamedFrom?: string
  /** Its file mode before and after, as Git writes them ("100644", "100755"). */
  mode?: { from: string; to: string }
  added: number
  removed: number
  /** Changed, but the desktop sends nothing of it to look at (a new file that is not text). */
  unseen: boolean
  /** Its content is not text. */
  binary: boolean
  /** Approved and merged as one piece: a new, deleted, binary or renamed file, and every file of a managed copy. */
  whole: boolean
  /** The desktop cut it short: a merge brings more than these lines. */
  preview: boolean
  parts: ReviewPart[]
  /** What a person approves: one key a hunk, or one for the whole file. Each names its exact content. */
  keys: string[]
}

export type Approval = "approved" | "partly" | "held"

/** Added and removed lines, by the hunks alone: a removed "-- note" reads "--- note", like a file header. */
export function diffStats(diff: string) {
  const stats = { added: 0, removed: 0 }
  const place = { hunk: false }
  diff.split("\n").forEach((line) => {
    if (/^diff --(?:git|vector) /.test(line)) place.hunk = false
    if (line.startsWith("@@")) place.hunk = true
    if (!place.hunk || line === COPY.missing || line === COPY.deleted) return
    if (line.startsWith("+")) stats.added++
    if (line.startsWith("-")) stats.removed++
  })
  return stats
}

/** What a managed copy's block says in place of a side that is not there. */
const COPY = { missing: "- <missing>", deleted: "+ <deleted>" }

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
    const lines = file.raw.split("\n")
    const about = headerOf(file, lines)
    const slash = about.path.lastIndexOf("/") + 1
    const key = wholeKey(file)
    const text = file.hunks.length || file.binary ? undefined : wholeText(lines)
    return {
      ...about,
      dir: about.path.slice(0, slash),
      name: about.path.slice(slash),
      target: file.path,
      ...diffStats(file.raw),
      whole: !file.supportsHunks,
      unseen: false,
      binary: file.binary,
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
  const shown = new Set(files.flatMap((file) => [file.path, file.target]))
  return [...files, ...changes.changedFiles.filter((path) => !shown.has(path)).map(unseenFile)]
}

function unseenFile(path: string): ReviewFile {
  const slash = path.lastIndexOf("/") + 1
  return {
    path,
    dir: path.slice(0, slash),
    name: path.slice(slash),
    target: path,
    added: 0,
    removed: 0,
    unseen: true,
    binary: false,
    whole: true,
    preview: false,
    parts: [],
    keys: [path],
  }
}

/** The file's name and what else Git says about it above the first hunk. */
function headerOf(file: ReviewDiffFile, lines: string[]) {
  if (!lines[0]!.startsWith("diff --git ")) return { path: file.path }
  const end = lines.findIndex((line) => line.startsWith("@@") || line === "GIT binary patch")
  const header = end < 0 ? lines : lines.slice(0, end)
  const after = (start: string) => header.find((line) => line.startsWith(start))?.slice(start.length)
  const side = (start: string) => {
    const value = after(start)?.replace(/\t$/, "")
    return value && value !== "/dev/null" ? unquotePath(value).slice(2) : undefined
  }
  const from = after("old mode ")
  const to = after("new mode ")
  const old = after("rename from ")
  const now = after("rename to ")
  // Without a rename both halves of "a/x b/x" are the same, whatever spaces the name has.
  const both = lines[0]!.slice("diff --git ".length)
  const half = unquotePath(both.slice(0, (both.length - 1) / 2)).slice(2)
  return {
    path: (now && unquotePath(now)) || side("+++ ") || side("--- ") || half,
    ...(old ? { renamedFrom: unquotePath(old) } : {}),
    ...(from && to ? { mode: { from, to } } : {}),
  }
}

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 }

/** Git puts a name with a space, a quote or a control character in quotes, as C would. */
export function unquotePath(path: string) {
  if (!/^".+"$/.test(path)) return path
  const parts = path.slice(1, -1).match(/\\[0-7]{3}|\\.|[^\\]+/g) ?? []
  const bytes = parts.flatMap((part) => {
    if (!part.startsWith("\\")) return [...new TextEncoder().encode(part)]
    if (part.length === 4) return [parseInt(part.slice(1), 8)]
    return [ESCAPES[part[1]!] ?? part.charCodeAt(1)]
  })
  return new TextDecoder().decode(new Uint8Array(bytes))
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
  const body = lines.slice(start + 1).filter((line) => !copy || (line !== COPY.missing && line !== COPY.deleted))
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
    files: files.filter((file) => file.whole && approved.has(file.keys[0]!)).map((file) => file.target),
  }
}

/** Every approved part is in this diff, unchanged. */
export function selectionHolds(changes: Changes, keys: string[]) {
  const present = new Set(reviewFiles(changes).flatMap((file) => file.keys))
  return keys.every((key) => present.has(key))
}

/** None of these parts is in the diff any more, as after their merge. */
export function selectionGone(changes: Changes, keys: string[]) {
  const present = new Set(reviewFiles(changes).flatMap((file) => file.keys))
  return !keys.some((key) => present.has(key))
}

const WORKING = ["queued", "planning", "editing", "running commands", "testing"]
type State = Pick<ParallelWorkspaceRecord, "status" | "mergeState" | "live">

/** Also when only its own chat is at work: the record then still has the state its last run ended with. */
export const isWorking = (record: State) =>
  record.mergeState === "none" && (!!record.live || WORKING.includes(record.status))
/** It worked in the person's own folder: there is nothing to merge, and a discard would throw their files away. */
export const isInPlace = (record: Pick<ParallelWorkspaceRecord, "isolatedPath" | "sourcePath" | "teamId">) =>
  record.isolatedPath === record.sourcePath || (!!record.teamId && !isManagedAgentWorkspacePath(record.isolatedPath))

export const isClosed = (record: State) => record.mergeState !== "none"

/** What the checks said. A report without one that ran says "passed" too, and proves nothing. */
export function checksOf(record: Pick<ParallelWorkspaceRecord, "validationPassed" | "validationReport">) {
  if (record.validationReport && !record.validationReport.hadChecks) return "undetected"
  const passed = record.validationPassed ?? record.validationReport?.passed
  if (passed === undefined) return "none"
  return passed ? "passed" : "failed"
}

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
