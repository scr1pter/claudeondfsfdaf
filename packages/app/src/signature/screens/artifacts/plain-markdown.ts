// What the app's Markdown renderer cannot be given in the app's own window. The parser is tried out in a worker
// (markdown-trial.ts); these are the steps after it: formulas, coloured code, and cleaning the HTML.

const MAX = { text: 256 * 1024, tags: 400, formulas: 200, math: 8 * 1024, blocks: 400, code: 60 * 1024 }
const EFFECT = /filter|mask|shadow|clip-path|blend|animation|url|image|&#|\\/i

/** Whether the steps after parsing take only a moment for this text. One that fails shows as text. */
export function isPlainMarkdown(text: string) {
  return text.length <= MAX.text && plainMath(text) && plainCode(text) && plainTags(text)
}

/** A formula takes time that grows with the square of its length, and builds many elements for each character. */
function plainMath(text: string) {
  if ((text.match(/\\\(|\$\$/g)?.length ?? 0) > MAX.formulas) return false
  const formulas = [...text.matchAll(/\$\$[^]*?\$\$/g), ...text.matchAll(/\\\((?:\\.|[^\\\n])*?\\\)/g)]
  return formulas.reduce((sum, match) => sum + match[0].length, 0) <= MAX.math
}

/** Every block of code is coloured in the window and gets a copy button. */
function plainCode(text: string) {
  const fences = [...text.matchAll(/^[ \t>*+\-\d.]{0,40}(?:```|~~~)/gm)].map((match) => match.index)
  const indented = text.match(/\n[ \t]*\n(?: {4}|\t)[ \t]*\S/g)?.length ?? 0
  const code = fences.reduce((sum, at, index) => (index % 2 ? sum : sum + (fences[index + 1] ?? text.length) - at), 0)
  return fences.length / 2 + indented <= MAX.blocks && code <= MAX.code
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
  return [...text.matchAll(/style\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi)].every((match) => !EFFECT.test(match[1] ?? ""))
}
