// The code editor keeps one kind of line end for a whole file and picks it by the computer when the file has none. What
// is saved must be what the user changed and nothing else, so the ends the file has are kept here, line by line.

/** The text with "\n" for every line end. */
export function lineFeeds(text: string) {
  return text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text
}

/** The line end most of the text has; undefined for a text without any. */
export function lineEnd(text: string) {
  const ends = text.match(/\r\n|\r|\n/g)
  if (!ends) return undefined
  return ends.filter((end) => end === "\r\n").length * 2 > ends.length ? "\r\n" : "\n"
}

/** `text`, which has "\n" only, with the line ends its lines had in `before`; a new line gets `end`. */
export function keepLineEnds(before: string, text: string, end: string) {
  if (!before.includes("\r") && end === "\n") return text
  if (end === "\r\n" && !/\r(?!\n)|(?<!\r)\n/.test(before)) return text.replaceAll("\n", "\r\n")
  const ends = before.match(/\r\n|\r|\n/g) ?? []
  const old = lineFeeds(before).split("\n")
  const now = text.split("\n")
  const most = Math.min(old.length, now.length)
  const changed = old.findIndex((line, index) => index >= most || line !== now[index])
  const head = changed === -1 ? most : changed
  const differs = now.findLastIndex(
    (line, index) => now.length - index > most - head || line !== old[index - now.length + old.length],
  )
  const tail = now.length - 1 - differs
  return now
    .map((line, index) => {
      if (index === now.length - 1) return line
      const was = index >= now.length - tail ? index - now.length + old.length : index
      return line + ((index < old.length - tail || index >= now.length - tail ? ends[was] : undefined) ?? end)
    })
    .join("")
}

/** Where a place, counted from 1 as the editor does, is in the text with its own line ends. */
export function offsetOf(text: string, place: { lineNumber: number; column: number }) {
  const before = [...text.matchAll(/\r\n|\r|\n/g)][place.lineNumber - 2]
  return (before ? before.index + before[0].length : 0) + place.column - 1
}
