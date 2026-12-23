// Which Markdown the window may read at once. An agent, a tool or a file can write text that takes the parser seconds,
// minutes, or for ever: 80 characters of ``` after a `[` are enough. `looksSimple` lets ordinary text through; the rest
// is read in a worker first, which can be stopped (markdown-gate.ts).

const SIMPLE = {
  text: 64_000,
  lines: 1_500,
  marks: 4_000,
  block: 150_000,
  work: 1_000_000,
  run: 2_000,
  spans: 6,
  tags: 30,
  math: 2_000,
  code: 30_000,
  fences: 600,
}
const HOPELESS = 50_000_000
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/
// A line that starts a part of its own: an item, a row, a heading.
const START = /^\s*(?:[-*+|#]|\d{1,9}[.)])\s/
const MARK = /[[\]*_`~$<>&|:@(\\!]|[-+.)]\s|www/gi

/**
 * True for text of an ordinary shape, found in time that grows with its length. The parser goes back over a whole
 * paragraph for each mark in it, so that product counts; so does each shape known to cost more than that. When unsure it
 * says no: that costs one trial.
 */
export function looksSimple(text: string) {
  if (text.length > SIMPLE.text) return false
  const lines = text.split("\n")
  if (lines.length > SIMPLE.lines) return false
  // Each quote inside a quote is read again for the one around it.
  if (lines.some((line) => /^(?:\s{0,3}>){20}/.test(line))) return false
  const found = measure(lines, true)
  // Next to HTML, formulas or link addresses a line that looks like a fence may not be one: then code counts as text.
  const total = found.tags || found.math || text.includes("]:") ? measure(lines, false) : found
  if (total.tags && (/\s{100}/.test(text) || /(?:style|span)\s*=/i.test(text))) return false
  if (total.math && text.length > SIMPLE.math) return false
  return (
    total.tags <= SIMPLE.tags &&
    total.marks <= SIMPLE.marks &&
    total.block <= SIMPLE.block &&
    total.work <= SIMPLE.work &&
    total.run <= SIMPLE.run &&
    total.spans <= SIMPLE.spans &&
    total.code <= SIMPLE.code &&
    total.fences <= SIMPLE.fences
  )
}

/** True for a text no trial could find quick, so that it does not hold up the texts behind it. */
export function looksHopeless(text: string) {
  return measure(text.split("\n"), true).block > HOPELESS
}

function measure(lines: string[], skipCode: boolean) {
  const total = {
    tags: 0,
    math: false,
    marks: 0,
    block: 0,
    work: 0,
    code: 0,
    fences: 0,
    run: 0,
    spans: 0,
  }
  const part = { length: 0, marks: 0, spans: 0, bracket: false }
  const close = () => {
    const work = part.length * part.marks
    total.work += work
    total.block = Math.max(total.block, work)
    total.marks += part.marks
    // Runs of several backticks inside a `[` double the parser's time with each one.
    if (part.bracket) total.spans = Math.max(total.spans, part.spans)
    Object.assign(part, { length: 0, marks: 0, spans: 0, bracket: false })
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
    part.spans += line.match(/`{2,}/g)?.length ?? 0
    part.bracket ||= line.includes("[")
    total.tags += line.match(/<\s{0,20}[a-z/!?]/gi)?.length ?? 0
    total.math ||= line.includes("$$") || line.includes("\\(")
    if (line.length > SIMPLE.run) total.run = Math.max(total.run, longestRun(line))
  }
  close()
  return total
}

/** The most characters in a row without a space, or of spaces: names, addresses and gaps are looked for from each one. */
function longestRun(line: string) {
  const run = { length: 0, most: 0, space: false }
  for (let index = 0; index < line.length; index++) {
    const space = line.charCodeAt(index) <= 32
    run.length = space === run.space ? run.length + 1 : 1
    run.space = space
    if (run.length > run.most) run.most = run.length
  }
  return run.most
}
