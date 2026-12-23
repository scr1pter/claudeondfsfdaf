// What the code editor marks beside the open file (SessionTools board): the lines the session added, where it removed
// lines, and the words it changed inside a line. All of it is read from the file's unified diff; the line numbers are
// the new file's.

export type DiffMarks = {
  added: number[]
  /** A removed line stood right above this line. */
  removedAbove: number[]
  /** Changed words. Columns are 1-based; `end` is the column after the last character. */
  words: { line: number; start: number; end: number }[]
}

export function diffMarks(patch: string | undefined): DiffMarks {
  const marks: DiffMarks = { added: [], removedAbove: [], words: [] }
  if (!patch) return marks
  const block = { removed: [] as string[], added: [] as { line: number; text: string }[] }
  const cursor = { line: 0, inside: false }
  // A block is a run of changed lines. Its first removed line pairs with its first added line, and so on.
  const flush = () => {
    block.added.forEach((item, index) => {
      const before = block.removed[index]
      const word = before === undefined ? undefined : changedWord(before, item.text)
      if (word) marks.words.push({ line: item.line, ...word })
    })
    block.removed = []
    block.added = []
  }

  patch.split("\n").forEach((row) => {
    const hunk = row.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/)
    if (hunk) {
      flush()
      // A hunk that leaves no new lines counts from the line before the removed ones.
      cursor.line = Number(hunk[1]) + (hunk[2] === "0" ? 1 : 0)
      cursor.inside = true
      return
    }
    if (!cursor.inside || row.startsWith("\\")) return
    if (row.startsWith("+")) {
      marks.added.push(cursor.line)
      block.added.push({ line: cursor.line, text: row.slice(1) })
      cursor.line += 1
      return
    }
    if (row.startsWith("-")) {
      if (marks.removedAbove.at(-1) !== cursor.line) marks.removedAbove.push(cursor.line)
      block.removed.push(row.slice(1))
      return
    }
    flush()
    // Text after the last hunk (another file's header) belongs to no line.
    if (!row.startsWith(" ") && row !== "") {
      cursor.inside = false
      return
    }
    cursor.line += 1
  })
  flush()
  return marks
}

/**
 * The one changed stretch between two versions of a line, or nothing when the new line lost text only or is mostly
 * new: a highlight over nearly the whole line says no more than the green mark beside it.
 */
function changedWord(before: string, after: string) {
  const limit = Math.min(before.length, after.length)
  const prefix = Array.from({ length: limit }).findIndex((_, index) => before[index] !== after[index])
  const start = prefix < 0 ? limit : prefix
  const room = limit - start
  const differs = Array.from({ length: room }).findIndex((_, index) => before.at(-1 - index) !== after.at(-1 - index))
  const end = after.length - (differs < 0 ? room : differs)
  if (end <= start || (end - start) * 2 > after.trim().length) return
  return { start: start + 1, end: end + 1 }
}
