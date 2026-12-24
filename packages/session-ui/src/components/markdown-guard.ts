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
  math: 4_000,
  code: 30_000,
  fences: 600,
  cells: 5_000,
}
const HOPELESS = 50_000_000
// The parser looks for another ` to the end of its line, also past what a dot stops at (U+2028).
const FENCE = /^( {0,3})(`{3,}(?![^\n]*`)|~{3,})/
const LATE_FENCE = /^ {4,}[`~]{3}/
// Code can also start as the text of an item: only the item says where that ends.
const ITEM_FENCE = /^[\s>*+\-\d.)[\]x]*[`~]{3}/i
// What the parser never takes for a table's row or head.
const NO_ROW = /^(?: {0,3}(?:[>#<]|([-*_])(?: *\1){2,} *$)| {4}|\t)/
const ITEM = /^( *)([-*+]|\d{1,9}[.)])( +|$)/
const DELIMITER = /^ {0,3}\|?(?: *:?-+:? *\|)+(?: *:?-+:? *)?$/
// An inline formula ends on its line; a `)` behind two backslashes may not end one, so this goes on from there.
const FORMULA = /\\\([^\n]*?(?:(?<!\\)\\\)|(?=\n|(?![\s\S])))/g
// A formula that names a macro can use it again and again: a few hundred characters then draw a million parts.
const MACRO = /\\(?:[gex]?def|(?:future)?let|(?:re)?newcommand|providecommand)/
// HTML can start here, also as the text of an item or a quote, and a fence inside HTML is no fence.
const HTML_LINE = /^[\s>*+\-\d.)[\]x]*</i
// The name of a link's address can go on over lines, also over one that looks like a fence.
const NAME = /^[\s>*+\-\d.)]*(?:\[[ x]\]\s+)?\[(?!(?:\\.|[^[\]\\])*\](?!:))/i
// The line under a table's head, wherever it stands: each row after it gets as many cells.
const COLUMNS = /^[\s>*+\d.)|:-]*\|[\s|:-]*$/
const MARK = /[[\]*_`~$<>&|:@(\\!]|[-+.)]\s|www/gi

/**
 * True for text of an ordinary shape, found in time that grows with its length. The parser goes back over a whole
 * paragraph for each mark in it, so that product counts; so does each shape known to cost more than that. When unsure it
 * says no: that costs one trial.
 */
export function looksSimple(text: string) {
  if (text.length > SIMPLE.text) return false
  const lines = text.split(/\r\n|\r|\n/)
  if (lines.length > SIMPLE.lines) return false
  // Each quote inside a quote is read again for the one around it.
  if (lines.some((line) => /(?:>\s{0,3}){20}/.test(line))) return false
  const found = measure(lines, true)
  // Where a line that looks like a fence may not be one, code counts as text, and all between two `$$` as a formula.
  const sure = !found.doubt && !found.open && !(found.shifted && found.within) && !(found.named && text.includes("]:"))
  const total = sure ? found : measure(lines, false)
  const math = total.math + (sure ? 0 : between(text))
  if (total.tags && (/\s{100}/.test(text) || /(?:style|span)\s*=/i.test(text))) return false
  if (math > SIMPLE.math || (math && MACRO.test(text))) return false
  return (
    total.tags <= SIMPLE.tags &&
    total.marks <= SIMPLE.marks &&
    total.block <= SIMPLE.block &&
    total.work <= SIMPLE.work &&
    total.run <= SIMPLE.run &&
    (total.spans <= SIMPLE.spans || !total.bracket) &&
    total.code <= SIMPLE.code &&
    total.fences <= SIMPLE.fences &&
    total.cells <= SIMPLE.cells
  )
}

/** True for a text that is likely to use up all the time of its trial, so that others go first. */
export function looksSlow(text: string) {
  const total = measure(text.split(/\r\n|\r|\n/), true)
  return total.bracket && total.spans > 2 * SIMPLE.spans
}

/** True for a text no trial could find quick, so that it does not hold up the texts behind it. */
export function looksHopeless(text: string) {
  return measure(text.split(/\r\n|\r|\n/), true).block > HOPELESS
}

/**
 * Counts what costs the parser time. The text is cut into the paragraphs the parser reads, by its own rules
 * (marked's block rules); where those are not followed here, two paragraphs count as one.
 */
function measure(lines: string[], skipCode: boolean) {
  const total = {
    tags: 0,
    // The length of the formulas. Each builds a few parts of its own, and an empty cell builds many.
    math: 0,
    // A `$$` stands open.
    open: false,
    marks: 0,
    block: 0,
    work: 0,
    code: 0,
    fences: 0,
    cells: 0,
    run: 0,
    // Runs of several backticks after a `[` double the parser's time with each one. In the whole text, as this must
    // not depend on where a paragraph ends.
    spans: 0,
    bracket: false,
    // Something here may hide a fence or a `$$` from the parser, or show it one that seems hidden.
    doubt: false,
    // Fences that stand a little to the right, and others in items: either alone is clear, but not which ends which.
    shifted: false,
    named: false,
    within: false,
  }
  const part = { length: 0, marks: 0 }
  const close = () => {
    const work = part.length * part.marks
    total.work += work
    total.block = Math.max(total.block, work)
    total.marks += part.marks
    Object.assign(part, { length: 0, marks: 0 })
  }
  // Where the text of each open list item starts.
  const items: number[] = []
  const state = { fence: "", indent: 0, blank: true, table: false, columns: 0, before: "" }
  for (const line of lines) {
    const fence = FENCE.exec(line)
    const inside = !!state.fence
    if (fence) total.fences += 1
    if (inside) {
      // Code inside a list ends with its item too, and its fence may stand further right than any other.
      total.doubt ||=
        !!state.indent && /[^ ]/.test(line) && (line.search(/[^ ]/) < state.indent || LATE_FENCE.test(line))
      total.code += line.length + 1
      if (new RegExp("^ {0,3}" + state.fence + "[~`]* *$").test(line)) state.fence = ""
      if (skipCode) continue
    }
    if (!inside && fence) {
      state.fence = fence[2] ?? ""
      state.indent = fence[1]?.length ?? 0
      total.shifted ||= !!state.indent
    }
    const blank = /^ *$/.test(line)
    if (!inside) {
      total.named ||= NAME.test(line)
      total.within ||= !fence && ITEM_FENCE.test(line)
      total.doubt ||= HTML_LINE.test(line) || line.includes("]:")
      // A formula of its own stands between two lines of `$$`, the first after an empty line. In any other place, or
      // around a fence or nothing, it is not certain which text is the formula.
      if (line.includes("$$")) {
        total.doubt ||= line !== "$$" || (total.open ? state.before === "$$" : !state.blank)
        total.open = !total.open
      }
      total.doubt ||= total.open && !!fence
    }
    if (total.open && skipCode) total.math += line.length + 1 + empties(line)
    else total.math += formulas(line)
    // An item with nothing in it ends at the empty line after it.
    if (blank && /^ *(?:[-*+]|\d{1,9}[.)]) *$/.test(state.before)) items.length = 0
    const starts = !blank && startsPart(line, items, state.blank)
    if (blank || fence || starts) {
      close()
      state.table = false
    }
    if (NO_ROW.test(line)) state.table = false
    const table = !blank && !state.table && DELIMITER.test(line) && cells(line) === cells(state.before)
    if (table) state.table = true
    if (blank) state.columns = 0
    total.cells += state.columns
    if (COLUMNS.test(line)) state.columns = Math.max(state.columns, line.split("|").length)
    part.length += line.length + 1
    part.marks += line.match(MARK)?.length ?? 0
    // The parser never takes a line that can be a fence into a paragraph, nor one that stands at the start of the open
    // list item's text, or one further. What comes after the fence counts.
    const inItem = /^( {4,})`{3,}(?=[^`\n]*$)/.exec(line)
    const beyond = (inItem?.[1]?.length ?? 0) - (items.at(-1) ?? 0)
    const opens = fence ?? (items.length && (beyond === 0 || beyond === 1) ? inItem : undefined)
    total.spans += (line.slice(opens?.[0].length ?? 0).match(/`{2,}/g) ?? []).reduce(
      (sum, run) => sum + (run.length >> 1),
      0,
    )
    total.bracket ||= line.includes("[")
    total.tags += line.match(/<\s{0,20}[a-z/!?]/gi)?.length ?? 0
    if (line.length > SIMPLE.run) total.run = Math.max(total.run, longestRun(line))
    if (state.table) close()
    Object.assign(state, { blank, before: fence ? "" : line })
  }
  close()
  return total
}

/** The most that a line's formulas can cost, in characters. */
function formulas(line: string) {
  return (line.match(FORMULA) ?? []).reduce((sum, formula) => sum + formula.length + 4 + empties(formula), 0)
}

/** Some characters stand for many parts: a cell, an arrow of a diagram, a small raised sign. */
function empties(formula: string) {
  return (formula.match(/[&@]/g)?.length ?? 0) * 10 + (formula.match(/['^_]|[^\0-\x7f]/g)?.length ?? 0) * 2
}

/** The longest that formulas between `$$` can be. An answer that is being written gets the last one closed at its end. */
function between(text: string) {
  const marks = text.split("$$")
  if (marks.length === 1) return 0
  const end = marks.length % 2 && !text.includes("$$$") ? text.lastIndexOf("$$") : text.length
  const part = text.slice(text.indexOf("$$"), end)
  return part.length + empties(part)
}

/** Whether this line starts a paragraph of its own although no empty line comes before it. */
function startsPart(line: string, items: number[], blank: boolean) {
  const text = line.replaceAll("\t", "    ")
  const indent = text.search(/[^ ]/)
  const depth = items.length
  const item = ITEM.exec(text)
  // A heading, HTML or a rule ends a list. So may any text further left.
  if (/^ {0,3}(?:#|<|([-*_])(?: *\1){2,} *$)/.test(text)) items.length = 0
  if (!item && indent < (items.at(-1) ?? 0)) items.length = 0
  while (items.length && indent < (items.at(-1) ?? 0)) items.pop()
  if (/^ {0,3}#{1,6}(?: |$)/.test(text)) return true
  if (!item || indent - (items.at(-1) ?? 0) > 3) return false
  // A paragraph is only broken by a list that starts with 1; the next number needs an item before it.
  if (items.length === depth && !blank && !/^\s*(?:[-*+]|1[.)]) /.test(line)) return false
  const gap = item[3]?.length ?? 1
  items.push(indent + (item[2]?.length ?? 1) + (gap > 4 || gap === 0 ? 1 : gap))
  return true
}

/** The columns of a table's row; none when a `\` makes that hard to say. */
function cells(line: string) {
  if (/\\|\t/.test(line) || !line.includes("|") || line.trim() === "|" || NO_ROW.test(line)) return Number.NaN
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|").length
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
