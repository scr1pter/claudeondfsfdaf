// The code editor keeps one kind of line end for a whole file and picks it by the computer when the file has none. What
// is saved must be what the user changed and nothing else, so the ends the file has are kept here, line by line.

import { textMoves } from "./text-moves"

/** The line ends of a text: `each` line's own, or undefined when all are like `most`, which a new line gets. */
export type LineEnds = { each: string[] | undefined; most: string }
/** Lines taken out and put in: `at` is the line, counted from 0, where the change starts. */
export type LineChange = { at: number; removed: number; added: number }

/** The text with "\n" for every line end. */
export function lineFeeds(text: string) {
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text
}

/** The ends a text has. One without any keeps the kind it had `before`, or gets "\n" on every computer. */
export function lineEnds(text: string, before = "\n"): LineEnds {
  if (!text.includes("\r")) return { each: undefined, most: text.includes("\n") ? "\n" : before }
  const each: string[] = text.match(/\r\n|\r|\n/g) ?? []
  const count = (kind: string) => each.reduce((sum, end) => sum + (end === kind ? 1 : 0), 0)
  const kinds = ["\n", "\r\n", "\r"].map((kind) => ({ kind, count: count(kind) }))
  const most = kinds.reduce((best, item) => (item.count > best.count ? item : best)).kind
  return { each: each.every((end) => end === most) ? undefined : each, most }
}

/** The ends after a change: the lines taken out take theirs along, and the others keep them. */
export function changeEnds(ends: LineEnds, changes: LineChange[]): LineEnds {
  const real = changes.filter((change) => change.removed || change.added)
  if (!ends.each || !real.length) return ends
  const each = ends.each
  const sorted = real.toSorted((a, b) => a.at - b.at)
  // As many lines taken out at one place as put in at another: they were moved, and take their ends along.
  const out = sorted.length === 2 ? sorted.find((change) => change.added === 0) : undefined
  const into = sorted.length === 2 ? sorted.find((change) => change.removed === 0) : undefined
  const moved = out && into && out.removed === into.added ? each.slice(out.at, out.at + out.removed) : undefined
  return {
    each: sorted
      .flatMap((change, index) => {
        const last = sorted[index - 1]
        return [
          each.slice(last ? last.at + last.removed : 0, change.at),
          Array.from({ length: change.added }, (_, line) => moved?.[line] ?? ends.most),
        ]
      })
      .concat([each.slice(sorted.at(-1)!.at + sorted.at(-1)!.removed)])
      .flat(),
    most: ends.most,
  }
}

/** `text`, which has "\n" only, with these ends. */
export function withLineEnds(text: string, ends: LineEnds) {
  const each = ends.each
  if (!each) return ends.most === "\n" ? text : text.replaceAll("\n", ends.most)
  const lines = text.split("\n")
  return lines.map((line, index) => (index === lines.length - 1 ? line : line + (each[index] ?? ends.most))).join("")
}

/** A new version of a whole text, from someone who writes "\n" only: a line that is still there keeps its end. A text
 * without any gets `most`. */
export function keepLineEnds(before: string, after: string, most?: string) {
  const ends = lineEnds(before, most)
  const text = lineFeeds(after)
  if (!ends.each) return withLineEnds(text, ends)
  const last = ends.each.length
  const changes = textMoves(lineFeeds(before), text).edits.map((edit) => {
    // Of a rewritten block the first lines are the old ones changed, and the rest is new or gone.
    const kept = Math.min(edit.to - edit.from, edit.lines.length)
    return {
      at: Math.min(edit.from + kept, last),
      removed: edit.to - edit.from - kept,
      added: edit.lines.length - kept,
    }
  })
  return withLineEnds(text, changeEnds(ends, changes))
}

/** Where a place, counted from 1 as the editor does, is in the text with its own line ends. */
export function offsetOf(text: string, place: { lineNumber: number; column: number }) {
  const before = [...text.matchAll(/\r\n|\r|\n/g)][place.lineNumber - 2]
  return (before ? before.index + before[0].length : 0) + place.column - 1
}
