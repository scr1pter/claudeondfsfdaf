// What the window cannot be given however fast it parses. The parser is tried out in a worker (markdown-trial.ts); these
// are the steps after it: formulas, blocks of code, and cleaning the HTML.

const MAX = { text: 256 * 1024, tags: 400, formulas: 200, math: 8 * 1024, blocks: 400, cells: 20_000 }
// Columns, effects and animations can cost any amount of time, and new ones come, so only these are drawn.
const STYLE =
  /^(?:color|background(?:-color)?|opacity|display|float|clear|gap|flex(?:-[a-z]+)?|justify-content|align-[a-z]+|vertical-align|text-[a-z]+|font(?:-[a-z]+)?|line-height|letter-spacing|white-space|word-(?:break|wrap)|overflow(?:-[a-z]+)?|list-style(?:-[a-z]+)?|(?:min-|max-)?(?:width|height)|(?:margin|padding|border)(?:-[a-z]+)*)\s*:/i
const EFFECT = /filter|mask|shadow|clip-path|blend|animation|url|image|&#|\\/i

/** Whether the steps after parsing take only a moment for this text. One that fails shows as text. */
export function withinLimits(text: string) {
  return text.length <= MAX.text && plainMath(text) && plainCode(text) && plainTags(text)
}

/** A formula takes time that grows with the square of its length, and builds many elements for each character. */
function plainMath(text: string) {
  if ((text.match(/\\\(|\$\$/g)?.length ?? 0) > MAX.formulas) return false
  const formulas = [...text.matchAll(/\$\$[^]*?\$\$/g), ...text.matchAll(/\\\((?:\\.|[^\\\n])*?\\\)/g)]
  return formulas.reduce((sum, match) => sum + match[0].length, 0) <= MAX.math
}

/** Every block of code gets a copy button. */
function plainCode(text: string) {
  const fences = text.match(/^[ \t>*+\-\d.]{0,40}(?:```|~~~)/gm)?.length ?? 0
  const indented = text.match(/\n[ \t]*\n(?: {4}|\t)[ \t]*\S/g)?.length ?? 0
  return fences / 2 + indented <= MAX.blocks
}

/** Cleaning goes back over the text for each tag, and over each run of spaces in one; a style can ask for effects. */
function plainTags(text: string) {
  const tags = [...text.matchAll(/<\s{0,20}[a-z/!?]/gi)].map((match) => match.index)
  if (tags.length > MAX.tags) return false
  if (tags.length === 0) return true
  const gaps = [...text.matchAll(/\s{100,}/g)].map((match) => match.index)
  const spaced = tags.some((at) => {
    const tag = /^<(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(text.slice(at, at + 4_000))?.[0]
    // A tag with no end in sight may reach any gap that comes after it.
    return gaps.some((gap) => gap >= at && (!tag || gap < at + tag.length))
  })
  if (spaced) return false
  return (
    plainSpans(text) &&
    [...text.matchAll(/style\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi)].every((match) => plainStyle(match[1]))
  )
}

/** A cell over many rows and columns makes the window lay out each of them. */
function plainSpans(text: string) {
  const spans = [...text.matchAll(/(col|row)span\s*=\s*["']?([^"'\s>]*)/gi)]
  const most = (name: string) =>
    Math.max(1, ...spans.filter((span) => span[1]?.toLowerCase() === name).map((span) => Number(span[2])))
  // A number written in another way counts as too many: the product is then not a number.
  return !spans.length || spans.length * most("col") * most("row") <= MAX.cells
}

function plainStyle(value = "") {
  return value
    .replace(/^["']|["']$/g, "")
    .split(";")
    .every((line) => !line.trim() || (STYLE.test(line.trim()) && !EFFECT.test(line) && !/\d{5}/.test(line)))
}
