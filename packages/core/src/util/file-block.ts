export * as FileBlock from "./file-block"

import { diffArrays } from "diff"

/**
 * One block of a changed file: the lines that differ between two unchanged neighbours, as the Changes view draws them.
 * Everything here works on lines that keep their terminator, and on byte strings (latin1, one character per byte), so
 * what is not taken back or put back stays the same to the byte: line endings, the final newline and the encoding.
 */
export type Block = {
  /** The 1-based line of the compared version where the block starts; for added lines, the line they were put before. */
  readonly line: number
  /** The block's lines in the compared version, as text. Empty when the block only adds. */
  readonly before: string
  /** The block's lines in the file, as text. Empty when the block only removes. */
  readonly after: string
}

type Span = { readonly start: number; readonly count: number }
export type Run = { readonly before: Span; readonly after: Span }

/** What an undo changed: from line `start` (0-based), `removed` was in the file and `put` is there now. */
export type Change = {
  readonly start: number
  readonly removed: readonly string[]
  readonly put: readonly string[]
  readonly lines: readonly string[]
}

// A file rewritten from top to bottom can take Myers' algorithm minutes; the engine must not stand still for one click.
const TIMEOUT_MS = 3_000

export const bytes = (text: string) => Buffer.from(text, "utf8").toString("latin1")
export const text = (value: string) => Buffer.from(value, "latin1").toString("utf8")
export const lines = (value: string): string[] => value.match(/[^\n]*\n|[^\n]+/g) ?? []

const fold = (line: string) => (line.endsWith("\r\n") ? line.slice(0, -2) + "\n" : line)
const same = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && left.every((line, index) => line === right[index])
const part = (list: readonly string[], span: Span) => list.slice(span.start, span.start + span.count)

/** Both versions of a file, as one patch with full context holds them; undefined when it does not hold all of both. */
export function sides(patch: string) {
  const rows = patch.split("\n")
  const starts = rows.flatMap((row, index) => (/^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/.test(row) ? [index] : []))
  if (starts.length !== 1) return
  const [, from, , to] = /^@@ -(\d+)(,\d+)? \+(\d+)/.exec(rows[starts[0]]) ?? []
  if (Number(from) > 1 || Number(to) > 1) return
  const body = rows.slice(starts[0] + 1)
  const content = body.at(-1) === "" ? body.slice(0, -1) : body
  if (content.some((row) => !/^[-+ \\]/.test(row))) return
  const side = (skip: "-" | "+") =>
    content.flatMap((row, index) => {
      if (row.startsWith("\\") || row.startsWith(skip)) return []
      return [row.slice(1) + (content[index + 1]?.startsWith("\\") ? "" : "\n")]
    })
  return { before: side("+"), after: side("-") }
}

/** The runs of changed lines between two versions; undefined when they differ too much to work out in time. */
export function runs(before: readonly string[], after: readonly string[]): Run[] | undefined {
  const parts = diffArrays([...before], [...after], { timeout: TIMEOUT_MS })
  if (!parts) return
  const walked = parts.reduce<{ list: Run[]; before: number; after: number; open: boolean }>(
    (state, item) => {
      const count = item.value.length
      if (!item.added && !item.removed)
        return { list: state.list, before: state.before + count, after: state.after + count, open: false }
      const last = state.open ? state.list.pop() : undefined
      const run = last ?? { before: { start: state.before, count: 0 }, after: { start: state.after, count: 0 } }
      state.list.push(
        item.removed
          ? { ...run, before: { ...run.before, count: run.before.count + count } }
          : { ...run, after: { ...run.after, count: run.after.count + count } },
      )
      return {
        list: state.list,
        before: state.before + (item.removed ? count : 0),
        after: state.after + (item.added ? count : 0),
        open: true,
      }
    },
    { list: [], before: 0, after: 0, open: false },
  )
  return walked.list
}

/** Whether git compared the file under other line endings than it has on disk; undefined when it is not that file. */
export function folded(disk: readonly string[], drawn: readonly string[]) {
  if (same(disk, drawn)) return false
  if (same(disk.map(fold), drawn)) return true
  return undefined
}

/**
 * The file with one block put back to `base`, or why not. `disk` is the file as it is now; with `fold`, `base` was
 * stored with LF endings and the file has CRLF, and the lines put back take the ending of the lines around them.
 */
export function undo(input: {
  readonly disk: readonly string[]
  readonly base: readonly string[]
  readonly fold: boolean
  readonly block: Block
}): Change | "changed" | "too-large" {
  const current = input.fold ? input.disk.map(fold) : input.disk
  const list = runs(input.base.map(text), current.map(text))
  if (!list) return "too-large"
  const run = list.find(
    (item) =>
      item.before.start === input.block.line - 1 &&
      text(part(input.base, item.before).join("")) === input.block.before &&
      text(part(current, item.after).join("")) === input.block.after,
  )
  if (!run) return "changed"
  const removed = part(input.disk, run.after)
  const near = [...removed, input.disk[run.after.start - 1], input.disk[run.after.start + run.after.count]]
  const crlf = input.fold && near.find((line) => line?.endsWith("\n"))?.endsWith("\r\n") === true
  const put = part(input.base, run.before).map((line) =>
    crlf && line.endsWith("\n") ? line.slice(0, -1) + "\r\n" : line,
  )
  return splice(input.disk, { start: run.after.start, removed, put }) ?? "changed"
}

/**
 * The file with an undone block put back in. `now` may have changed elsewhere since the undo left it as `was`; a change
 * that touches the block's place leaves nothing exact to put it back into, so there is no result.
 */
export function redo(input: {
  readonly was: readonly string[]
  readonly now: readonly string[]
  readonly change: Pick<Change, "start" | "removed" | "put">
}): Change | undefined {
  const span = { start: input.change.start, count: input.change.put.length }
  const list = same(input.was, input.now) ? [] : runs(input.was, input.now)
  if (!list) return
  if (
    list.some((run) => run.before.start <= span.start + span.count && run.before.start + run.before.count >= span.start)
  )
    return
  const moved = list
    .filter((run) => run.before.start < span.start)
    .reduce((total, run) => total + run.after.count - run.before.count, 0)
  return splice(input.now, {
    start: span.start + moved,
    removed: input.change.put,
    put: input.change.removed,
  })
}

function splice(list: readonly string[], change: Pick<Change, "start" | "removed" | "put">): Change | undefined {
  const span = { start: change.start, count: change.removed.length }
  if (!same(part(list, span), change.removed)) return
  const next = [...list.slice(0, change.start), ...change.put, ...list.slice(change.start + change.removed.length)]
  // Only the last line of a file may lack a newline; anywhere else two lines would run together.
  if (next.some((line, index) => index < next.length - 1 && !line.endsWith("\n"))) return
  return { ...change, lines: next }
}
