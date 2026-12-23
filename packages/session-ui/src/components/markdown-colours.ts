import { colourElsewhere, SMALL } from "@vectordevai/ui/context/marked-code"
import { createSignal } from "solid-js"
import { highlightStreamingCode } from "./markdown-worker"
import type { MarkdownToken } from "./markdown-worker-protocol"

// A message waits for its colours before it is drawn, and only so long when the worker is held up.
const WAIT = 5_000
// Colouring makes an element of every word, which is what takes the window long in a very long block.
const MAX_COLOURED = 100_000
const MAX_KEPT = 8_000_000
// Stands before code whose colours are still to come.
const LATER = "<!--colours-->"
const kept = new Map<string, string>()
const asked = new Map<string, { answer: Promise<string | undefined>; late: boolean }>()
const count = { id: 0, size: 0 }
const [late, setLate] = createSignal(0)

/** Changes each time colours arrive that a message was drawn without. */
export const lateColours = late

/** Whether a message was drawn before all its colours were there, and its HTML without the marks that say so. */
export function awaitsColours(html: string) {
  return html.includes(LATER) ? { html: html.replaceAll(LATER, ""), waits: true } : { html, waits: false }
}

/** Keeps the colours of finished code, so that a message has them at once when its stream ends or it is shown again. */
export function keepColours(code: string, language: string, tokens: MarkdownToken[]) {
  const key = `${language}\n${code}`
  const before = kept.get(key)
  if (before) return before
  const html = toHtml(tokens)
  // The window colours these itself (marked-code.tsx).
  if (code.length <= SMALL) return html
  kept.set(key, html)
  count.size += key.length + html.length
  for (const [oldest, value] of kept) {
    if (count.size <= MAX_KEPT) break
    kept.delete(oldest)
    count.size -= oldest.length + value.length
  }
  return html
}

colourElsewhere(async (code, language) => {
  if (code.length > MAX_COLOURED) return undefined
  const key = `${language}\n${code}`
  const before = kept.get(key)
  if (before) return before
  const ask = asked.get(key) ?? { answer: request(code, language), late: false }
  asked.set(key, ask)
  const later =
    LATER +
    toHtml(
      [
        ...code.split("\n").flatMap((line): MarkdownToken[] => [
          ["\n", ""],
          [line, ""],
        ]),
      ].slice(1),
    )
  if (ask.late) return later
  const wait = Promise.withResolvers<string>()
  const timer = setTimeout(() => {
    ask.late = true
    wait.resolve(later)
  }, WAIT)
  return Promise.race([ask.answer, wait.promise]).finally(() => clearTimeout(timer))
})

async function request(code: string, language: string) {
  const html = await highlightStreamingCode(`finished:${++count.id}`, code, language, true).then(
    (result) => keepColours(code, language, result.stable),
    () => undefined,
  )
  const ask = asked.get(`${language}\n${code}`)
  asked.delete(`${language}\n${code}`)
  if (html && ask?.late) setLate((value) => value + 1)
  return html
}

// Every coloured word is an element to clean and draw. Ordinary answers of 150 KB stay under this.
const MAX_HTML = 1_200_000

/** Takes the colours out of a message whose code would give the window too much to draw. */
export function limitColours(html: string) {
  if (html.length <= MAX_HTML) return html
  return html.replace(/<pre class="shiki [^]*?<\/pre>/g, (block) =>
    block.replace(/<span style="[^"]*">([^<]*)<\/span>/g, "$1"),
  )
}

/** The same HTML the highlighter writes itself: a line in a span, and each space joined to the word after it. */
export function toHtml(tokens: MarkdownToken[]) {
  const lines: string[] = []
  const line = { html: "", space: undefined as MarkdownToken | undefined }
  const span = (text: string, style: string) =>
    `<span style="${escape(style).replaceAll('"', "&quot;")}">${escape(text)}</span>`
  const end = () => {
    if (line.space) line.html += span(line.space[0], line.space[1])
    lines.push(`<span class="line">${line.html}</span>`)
    Object.assign(line, { html: "", space: undefined })
  }
  for (const [text, style] of tokens) {
    if (text === "\n") {
      end()
      continue
    }
    if (/^\s+$/.test(text)) {
      line.space = [(line.space?.[0] ?? "") + text, style]
      continue
    }
    line.html += span((line.space?.[0] ?? "") + text, style)
    line.space = undefined
  }
  end()
  const colours = "background-color:var(--color-background-stronger);color:var(--text-base)"
  return `<pre class="shiki Vector" style="${colours}"><code>${lines.join("\n")}</code></pre>`
}

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
}
