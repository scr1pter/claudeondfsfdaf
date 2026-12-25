import type { Token } from "marked"

// What the window cannot be given however fast it parses: these are the steps after the parser, which a trial in a worker
// (markdown-trial.ts) cannot measure. They are counted there on what the parser found, so HTML shown as code is no HTML.

const MAX = { tags: 400, formulas: 200, math: 8 * 1024, blocks: 400, cells: 20_000 }
// Columns, effects and animations can cost any amount of time, and new ones come, so only these are drawn.
export const STYLE =
  /^(?:color|background(?:-color)?|opacity|display|float|clear|gap|flex(?:-[a-z]+)?|justify-content|align-[a-z]+|vertical-align|text-[a-z]+|font(?:-[a-z]+)?|line-height|letter-spacing|white-space|word-(?:break|wrap)|overflow(?:-[a-z]+)?|list-style(?:-[a-z]+)?|(?:min-|max-)?(?:width|height)|(?:margin|padding|border)(?:-[a-z]+)*)\s*:/i
const EFFECT = /filter|mask|shadow|clip-path|blend|animation|url|image|&|\\/i

/** Counts a text's parts: give `see` each of the parser's tokens, then ask `fits`. One that does not shows as text. */
export function createTally() {
  const found = { html: [] as string[], blocks: 0, formulas: 0, math: 0 }
  return {
    see(token: Token) {
      if (token.type === "html") found.html.push(token.raw)
      // The window's renderer writes a link's words as they are, also those that are code to the parser.
      if (token.type === "link") found.html.push(token.text)
      // Every block of code gets a copy button.
      if (token.type === "code") found.blocks += 1
      // A formula builds many elements for each character.
      if (token.type !== "inlineKatex" && token.type !== "blockKatex") return
      found.formulas += 1
      found.math += token.raw.length
    },
    fits: () =>
      found.blocks <= MAX.blocks &&
      found.formulas <= MAX.formulas &&
      found.math <= MAX.math &&
      plainTags(found.html.join("\n")),
  }
}

/** Cleaning goes back over the text for each tag, and over each run of spaces in one; a style can ask for effects. */
export function plainTags(text: string) {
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
    // Also where it stands inside another attribute: which quotes belong together is the window's to say.
    [...text.matchAll(/style\s*=\s*(?=("[^"]*"|'[^']*'|[^\s>]+))/gi)].every((match) => plainStyle(match[1]))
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
