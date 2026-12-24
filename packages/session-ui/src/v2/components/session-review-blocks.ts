import type { FileDiffMetadata, SelectedLineRange } from "@pierre/diffs"

type Side = "additions" | "deletions"

/** One block of a file's diff: the changed lines between two unchanged ones, as the reader draws them. */
export type ReviewBlock = {
  /** The 1-based line of the compared version where the block starts, or before which its lines were added. */
  line: number
  /** Its lines in the compared version and in the file, as whole text with line endings. */
  before: string
  after: string
  /** The same place in the file as it is now. */
  current: number
  /** Its first row, as pierre numbers the rows of the unified view. */
  row: number
}

/** What a request to redo a block, or lines of it, carries to the composer. */
export type ReviewBlockPart = {
  /** The lines as a patch hunk, with its header. */
  diff: string
  /** The lines in the file as it is now; the ones around the gap when the part only removes. */
  lines: { start: number; end: number }
}

const split = (text: string) => text.match(/[^\n]*\n|[^\n]+/g) ?? []

/** The blocks of a diff that holds both versions of the file; a partial one cannot say where its blocks are. */
export function reviewBlocks(diff: FileDiffMetadata): ReviewBlock[] {
  if (diff.isPartial) return []
  return diff.hunks.flatMap((hunk) => {
    let row = hunk.unifiedLineStart
    return hunk.hunkContent.flatMap((item) => {
      const start = row
      row += item.type === "context" ? item.lines : item.deletions + item.additions
      if (item.type === "context") return []
      // Pierre gives an empty version, a new or a deleted file's, the index -1.
      const line = Math.max(0, item.deletionLineIndex)
      const current = Math.max(0, item.additionLineIndex)
      return [
        {
          line: line + 1,
          before: diff.deletionLines.slice(line, line + item.deletions).join(""),
          after: diff.additionLines.slice(current, current + item.additions).join(""),
          current: current + 1,
          row: start,
        },
      ]
    })
  })
}

// Where a line stands in its block, counted over the rows the unified view draws: removed lines, then added ones.
function position(block: ReviewBlock, side: Side, line: number) {
  const removed = split(block.before).length
  const at = side === "deletions" ? line - block.line : line - block.current + removed
  const first = side === "deletions" ? 0 : removed
  const last = side === "deletions" ? removed : removed + split(block.after).length
  return at >= first && at < last ? at : undefined
}

export function reviewBlockAt(blocks: readonly ReviewBlock[], side: Side, line: number) {
  return blocks.findIndex((block) => position(block, side, line) !== undefined)
}

/** The block's first row, whose right end holds its actions. Split view draws both sides on it. */
export function reviewBlockAnchor(block: ReviewBlock, splitView: boolean): { side: Side; lineNumber: number } {
  if (block.after !== "" && (splitView || block.before === "")) return { side: "additions", lineNumber: block.current }
  return { side: "deletions", lineNumber: block.line }
}

/**
 * The whole block, or the lines of it a selection covers; undefined when the selection reaches out of it. `total` is
 * how many lines the file has.
 */
export function reviewBlockPart(
  block: ReviewBlock,
  total: number,
  range?: SelectedLineRange,
): ReviewBlockPart | undefined {
  const rows = [
    ...split(block.before).map((text, index) => ({ text: `-${text}`, removed: true, line: block.line + index })),
    ...split(block.after).map((text, index) => ({ text: `+${text}`, removed: false, line: block.current + index })),
  ]
  const side = range?.side ?? "additions"
  const ends = range
    ? [position(block, side, range.start), position(block, range.endSide ?? side, range.end)]
    : [0, rows.length - 1]
  if (ends[0] === undefined || ends[1] === undefined) return
  const part = rows.slice(Math.min(ends[0], ends[1]), Math.max(ends[0], ends[1]) + 1)
  const removed = part.filter((row) => row.removed)
  const added = part.filter((row) => !row.removed)
  // As git writes a hunk header: an empty side names the line before the gap.
  const from = removed[0]?.line ?? block.line - 1
  const to = added[0]?.line ?? block.current - 1
  return {
    diff: [
      `@@ -${from},${removed.length} +${to},${added.length} @@`,
      ...part.map((row) => row.text.replace(/\r?\n$/, "")),
    ].join("\n"),
    lines:
      added.length > 0
        ? { start: added[0].line, end: added[added.length - 1].line }
        : { start: Math.max(1, block.current - 1), end: Math.max(1, Math.min(total, block.current)) },
  }
}
