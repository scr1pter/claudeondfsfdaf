import { diffArrays } from "diff"

/** A place in a text as the editor counts it, from 1. */
export type TextPlace = { line: number; column: number }
/** Lines `from` up to `to` of the old text, counted from 0, become `lines`. */
export type LineEdit = { from: number; to: number; lines: string[] }

type Block = { from: number; count: number; next: number; nextCount: number; same: boolean }

/** A comparison that takes longer is given up: it runs while the user types. */
const COMPARE_MS = 60

/**
 * What another program did to a text the user has open: the lines to replace, and where a caret goes. The editor's own
 * tracking keeps a caret's offset inside a rewritten block, which can be another line; here a caret stays with its line,
 * also when that is pushed down, indented or changed.
 */
export function textMoves(before: string, after: string) {
  const old = before.split("\n")
  const now = after.split("\n")
  const blocks = compare(old, now)
  const edits = joined(blocks.flatMap((block) => (block.same ? indented(block, old, now) : [edit(block, now)])))

  const place = (at: TextPlace): TextPlace => {
    const index = Math.min(at.line, old.length) - 1
    const block = blocks.find((item) => index >= item.from && index < item.from + item.count)
    if (!block) return at
    if (!block.same && block.nextCount === 0) {
      // The line is gone: the start of what follows it, or the end of the text.
      if (block.next < now.length) return { line: block.next + 1, column: 1 }
      return { line: now.length, column: now.at(-1)!.length + 1 }
    }
    const line = block.next + (block.same ? index - block.from : closest(old[index]!, index - block.from, block, now))
    return { line: line + 1, column: columnIn(old[index]!, now[line]!, at.column - 1) + 1 }
  }

  return {
    edits,
    place,
    /** Where a selection ends. One that ends before a line's first letter holds the line above, and nothing put after. */
    end(at: TextPlace): TextPlace {
      if (at.column > 1 || at.line === 1) return place(at)
      const above = place({ line: at.line - 1, column: 1 })
      // That line is gone, so this is already the line after it.
      const index = Math.min(at.line - 1, old.length) - 1
      if (blocks.some((block) => block.nextCount === 0 && index >= block.from && index < block.from + block.count))
        return above
      if (above.line < now.length) return { line: above.line + 1, column: 1 }
      return { line: now.length, column: now.at(-1)!.length + 1 }
    },
  }
}

/** The old and new lines side by side. Lines that differ only in the space around them count as the same line. */
function compare(old: string[], now: string[]): Block[] {
  const changes = diffArrays(
    old.map((line) => line.trim()),
    now.map((line) => line.trim()),
    { timeout: COMPARE_MS },
  )
  if (!changes) return ends(old, now)
  const blocks: Block[] = []
  let from = 0
  let next = 0
  for (const change of changes) {
    const count = change.added ? 0 : change.value.length
    const nextCount = change.removed ? 0 : change.value.length
    const last = blocks.at(-1)
    const same = !change.added && !change.removed
    // A removal and the addition beside it are one replacement.
    if (last && !last.same && !same) {
      last.count += count
      last.nextCount += nextCount
    } else blocks.push({ from, count, next, nextCount, same })
    from += count
    next += nextCount
  }
  return blocks
}

/** Two texts too different to compare: the same lines at both ends, and one replacement between them. */
function ends(old: string[], now: string[]): Block[] {
  const most = Math.min(old.length, now.length)
  let head = 0
  while (head < most && old[head] === now[head]) head += 1
  let tail = 0
  while (tail < most - head && old[old.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1
  return [
    { from: 0, count: head, next: 0, nextCount: head, same: true },
    { from: head, count: old.length - head - tail, next: head, nextCount: now.length - head - tail, same: false },
    { from: old.length - tail, count: tail, next: now.length - tail, nextCount: tail, same: true },
  ].filter((block) => block.count > 0 || block.nextCount > 0)
}

function edit(block: Block, now: string[]): LineEdit {
  return {
    from: block.from,
    to: block.from + block.count,
    lines: now.slice(block.next, block.next + block.nextCount),
  }
}

/** The runs of lines in a block that is the same but for its space. */
function indented(block: Block, old: string[], now: string[]) {
  const edits: LineEdit[] = []
  for (let index = 0; index < block.count; index += 1) {
    const from = block.from + index
    const line = now[block.next + index]!
    if (old[from] === line) continue
    const last = edits.at(-1)
    if (last?.to === from) {
      last.to += 1
      last.lines.push(line)
      continue
    }
    edits.push({ from, to: from + 1, lines: [line] })
  }
  return edits
}

/** Edits that touch are one, or the editor could not tell which comes first. */
function joined(edits: LineEdit[]) {
  return edits.reduce<LineEdit[]>((list, item) => {
    const last = list.at(-1)
    if (last?.to !== item.from) return [...list, item]
    return [...list.slice(0, -1), { from: last.from, to: item.to, lines: [...last.lines, ...item.lines] }]
  }, [])
}

/** The line of a replacement that is most like the old one; of equals, the one nearest to the old one's turn. */
function closest(line: string, turn: number, block: Block, now: string[]) {
  const text = line.trim()
  const best = { index: Math.min(turn, block.nextCount - 1), score: 0, away: Infinity }
  for (let index = 0; index < block.nextCount; index += 1) {
    const other = now[block.next + index]!.trim()
    const shared = common(text, other)
    const score = (shared.head + shared.tail) / Math.max(text.length, other.length, 1)
    const away = Math.abs(index - turn)
    if (score > best.score || (score === best.score && score > 0 && away < best.away))
      Object.assign(best, { index, score, away })
  }
  return best.index
}

function common(a: string, b: string) {
  const most = Math.min(a.length, b.length)
  let head = 0
  while (head < most && a[head] === b[head]) head += 1
  let tail = 0
  while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1
  return { head, tail }
}

/** The same place in a line's text once that has another indent or other words; an offset from 0. */
function columnIn(line: string, next: string, offset: number) {
  if (line === next) return offset
  const indent = line.length - line.trimStart().length
  const nextIndent = next.length - next.trimStart().length
  if (offset < indent) return Math.min(offset, nextIndent)
  const text = line.slice(indent)
  const other = next.slice(nextIndent)
  const shared = common(text, other)
  const at = offset - indent
  if (at <= shared.head) return nextIndent + at
  if (at >= text.length - shared.tail) return nextIndent + other.length - (text.length - at)
  return nextIndent + other.length - shared.tail
}
