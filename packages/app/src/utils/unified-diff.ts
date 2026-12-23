export type ReviewDiffHunk = {
  id: string
  filePath: string
  header: string
  lines: string[]
  oldStart: number
  newStart: number
}

export type ReviewDiffFile = {
  path: string
  hunks: ReviewDiffHunk[]
  raw: string
  supportsHunks: boolean
  binary: boolean
}

export type ReviewDiffRow = {
  oldLine?: number
  newLine?: number
  oldText?: string
  newText?: string
  kind: "context" | "change"
}

function stableId(value: string) {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return `hunk-${(hash >>> 0).toString(16).padStart(8, "0")}`
}

function filePathFromBlock(lines: string[]) {
  const target = lines.find((line) => line.startsWith("+++ "))?.slice(4).trim()
  if (target && target !== "/dev/null") return target.replace(/^b\//, "")
  const declaration = lines[0] ?? ""
  const paths = declaration.match(/^diff --(?:git|vector)\s+(?:"?a\/)?(.+?)"?\s+(?:"?b\/)?(.+?)"?$/)
  return (paths?.[2] ?? paths?.[1] ?? "unknown").replace(/^b\//, "")
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/**
 * Puts back what trim() took from the last hunk: its blank context lines, which the header still counts, and the last
 * carriage return of a CRLF file. Trailing spaces of the last line are lost.
 */
function restoreEnd(hunk: string[], header: RegExpMatchArray, earlier: string[]) {
  const body = hunk.slice(1)
  const last = body.at(-1) ?? ""
  if (!body.length || last.startsWith("\\")) return hunk
  const count = (signs: string) => body.filter((line) => line && signs.includes(line[0]!)).length
  const missing = Number(header[2] ?? 1) - count(" -")
  const blank = missing > 0 && missing === Number(header[4] ?? 1) - count(" +") ? missing : 0
  const others = [...earlier, ...body.slice(0, -1)].filter((line) => /^[-+ ]/.test(line))
  // A change of line endings has both kinds; the last line then goes with its own side.
  const side = others.filter((line) => line[0] === " " || last[0] === " " || line[0] === last[0])
  const same = side.length ? side : others
  const end = same.length && same.every((line) => line.endsWith("\r")) ? "\r" : ""
  return [
    ...hunk.slice(0, -1),
    last.endsWith("\r") ? last : last + end,
    ...Array.from({ length: blank }, () => ` ${end}`),
  ]
}

/**
 * `exact` gives every hunk the id the desktop works out from Git's own output when it merges (desktop
 * main/unified-diff.ts): carriage returns stay, and what the desktop's trim() cut from the end of Git's diff is put
 * back as far as the hunk header tells.
 */
export function parseReviewDiff(diff: string, options: { exact?: boolean } = {}): ReviewDiffFile[] {
  const lines = (options.exact ? diff : diff.replace(/\r\n/g, "\n")).split("\n")
  const starts = lines.flatMap((line, index) => (/^diff --(?:git|vector) /.test(line) ? [index] : []))

  // The desktop trims Git's diff, then adds its own blocks for new files, which have a bare "@@".
  const trimmed = options.exact
    ? starts.findLastIndex((start, index) => !lines.slice(start, starts[index + 1]).includes("@@"))
    : -1

  return starts.map((start, blockIndex) => {
    const block = lines.slice(start, starts[blockIndex + 1] ?? lines.length)
    while (block.at(-1) === "") block.pop()
    const path = filePathFromBlock(block)
    const hunkStarts = block.flatMap((line, index) => (line.startsWith("@@") ? [index] : []))
    let invalid = false
    const hunks = hunkStarts.flatMap((hunkStart, hunkIndex) => {
      const found = block.slice(hunkStart, hunkStarts[hunkIndex + 1] ?? block.length)
      const header = found[0] ?? ""
      const match = header.match(HUNK_HEADER)
      if (!match) {
        invalid = true
        return []
      }
      const cut = blockIndex === trimmed && hunkIndex === hunkStarts.length - 1
      const hunkLines = cut ? restoreEnd(found, match, block.slice(hunkStarts[0], hunkStart)) : found
      return [
        {
          id: stableId(`${path}\n${header}\n${hunkLines.join("\n")}`),
          filePath: path,
          header,
          lines: hunkLines,
          oldStart: Number(match[1]),
          newStart: Number(match[3]),
        },
      ]
    })
    const wholeFileOnly = block.some(
      (line) =>
        line.startsWith("new file mode ") ||
        line.startsWith("deleted file mode ") ||
        line === "--- /dev/null" ||
        line === "+++ /dev/null" ||
        line.startsWith("Binary files ") ||
        line === "GIT binary patch",
    )
    return {
      path,
      hunks,
      raw: block.join("\n"),
      binary: block.some((line) => line.startsWith("Binary files ") || line === "GIT binary patch"),
      supportsHunks: !wholeFileOnly && !invalid && hunks.length > 0 && hunks.length === hunkStarts.length,
    }
  })
}

export function reviewRows(hunk: ReviewDiffHunk): ReviewDiffRow[] {
  const rows: ReviewDiffRow[] = []
  let oldLine = hunk.oldStart
  let newLine = hunk.newStart
  const lines = hunk.lines.slice(1)

  for (let index = 0; index < lines.length; ) {
    const line = lines[index] ?? ""
    if (line.startsWith(" ")) {
      rows.push({
        oldLine,
        newLine,
        oldText: line.slice(1),
        newText: line.slice(1),
        kind: "context",
      })
      oldLine += 1
      newLine += 1
      index += 1
      continue
    }
    if (line.startsWith("-") || line.startsWith("+")) {
      const removed: string[] = []
      const added: string[] = []
      while ((lines[index] ?? "").startsWith("-")) {
        removed.push((lines[index] ?? "").slice(1))
        index += 1
      }
      while ((lines[index] ?? "").startsWith("+")) {
        added.push((lines[index] ?? "").slice(1))
        index += 1
      }
      const count = Math.max(removed.length, added.length)
      for (let offset = 0; offset < count; offset += 1) {
        const oldText = removed[offset]
        const newText = added[offset]
        rows.push({
          oldLine: oldText === undefined ? undefined : oldLine++,
          newLine: newText === undefined ? undefined : newLine++,
          oldText,
          newText,
          kind: "change",
        })
      }
      continue
    }
    index += 1
  }
  return rows
}
