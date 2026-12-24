import { structuredPatch } from "diff"

// Past this many changed lines the shortest difference costs more than it tells, so the whole text is shown replaced.
const MAX_CHANGED_LINES = 1_000

/** The hunks that turn one text into another, as git prints them. Their added and removed lines are always complete. */
export function textHunks(before: string, after: string) {
  if (before === after) return []
  const patch =
    before && after
      ? structuredPatch("a", "b", before, after, undefined, undefined, { context: 3, maxEditLength: MAX_CHANGED_LINES })
      : undefined
  if (patch)
    return patch.hunks.flatMap((hunk) => [
      `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
      ...hunk.lines,
    ])
  const removed = side(before, "-")
  const added = side(after, "+")
  return [
    `@@ -${removed.count ? 1 : 0},${removed.count} +${added.count ? 1 : 0},${added.count} @@`,
    ...removed.lines,
    ...added.lines,
  ]
}

function side(text: string, sign: string) {
  if (!text) return { count: 0, lines: [] }
  const lines = text.split("\n")
  const ended = lines.at(-1) === ""
  const shown = ended ? lines.slice(0, -1) : lines
  return {
    count: shown.length,
    lines: [...shown.map((line) => `${sign}${line}`), ...(ended ? [] : ["\\ No newline at end of file"])],
  }
}
