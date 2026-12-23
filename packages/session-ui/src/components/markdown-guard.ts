// Which Markdown the window may draw. An agent, a tool or a file can write text that takes the parser, the formulas or
// the cleaning of HTML many seconds: 3 KB of `[a](` take five. `looksSimple` lets ordinary text through at once; the
// rest is read in a worker first, which can be stopped (markdown-gate.ts).

const SIMPLE = {
  text: 64_000,
  lines: 1_500,
  marks: 4_000,
  block: 150_000,
  work: 1_000_000,
  tags: 30,
  math: 2_000,
  code: 30_000,
  fences: 120,
}
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/
// A line that starts a part of its own: an item, a row, a heading.
const START = /^\s*(?:[-*+|#]|\d{1,9}[.)])\s/
const MARK = /[[\]*_`~$<>&|:@(\\]|[-+.)] /g

/**
 * True when no part of this text can cost much, found in time that grows with its length. The parser goes back over a
 * whole paragraph for each mark in it, so that product is what counts. When unsure it says no: that costs one trial.
 */
export function looksSimple(text: string) {
  if (text.length > SIMPLE.text) return false
  const lines = text.split("\n")
  if (lines.length > SIMPLE.lines) return false
  const found = measure(lines, true)
  // Next to HTML, formulas or link addresses a line that looks like a fence may not be one: then code counts as text.
  const total = found.tags || found.math || text.includes("]:") ? measure(lines, false) : found
  if (total.tags && (/\s{100}/.test(text) || /style\s*=/i.test(text))) return false
  if (total.math && text.length > SIMPLE.math) return false
  return (
    total.tags <= SIMPLE.tags &&
    total.marks <= SIMPLE.marks &&
    total.block <= SIMPLE.block &&
    total.work <= SIMPLE.work &&
    total.code <= SIMPLE.code &&
    total.fences <= SIMPLE.fences
  )
}

function measure(lines: string[], skipCode: boolean) {
  const total = { tags: 0, math: false, marks: 0, block: 0, work: 0, code: 0, fences: 0 }
  const part = { length: 0, marks: 0 }
  const close = () => {
    const work = part.length * part.marks
    total.work += work
    total.block = Math.max(total.block, work)
    total.marks += part.marks
    part.length = 0
    part.marks = 0
  }
  let fence = ""
  for (const line of lines) {
    const mark = FENCE.exec(line)
    if (mark) total.fences += 1
    if (fence) {
      total.code += line.length + 1
      if (mark?.[1]?.startsWith(fence) && !mark[2]?.trim()) fence = ""
      if (skipCode) continue
    }
    if (!fence && mark?.[1] && !(mark[1].startsWith("`") && mark[2]?.includes("`"))) fence = mark[1]
    if (!line.trim() || START.test(line)) close()
    part.length += line.length + 1
    part.marks += line.match(MARK)?.length ?? 0
    total.tags += line.match(/<\s{0,20}[a-z/!?]/gi)?.length ?? 0
    total.math ||= line.includes("$$") || line.includes("\\(")
  }
  close()
  return total
}
