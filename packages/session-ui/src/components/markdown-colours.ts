import { checksum } from "@vectordevai/core/util/encode"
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
// Empty for code that never gets colours: asked again, it would hold up the worker again.
const kept = new Map<string, string>()
// Code that is still being written: each step would wait for the worker again. It is shown at once instead, with the
// colours its lines had, and its new lines have none until the worker, asked once at a time, has answered.
type Ask = { answer: Promise<string | undefined>; late: boolean }
type Growing = { language: string; begins: string; lines: string[]; asking?: string; failed: boolean }
const MAX_GROWING = 20
const growing: Growing[] = []
const asked = new Map<string, Ask>()
// Code that had its answer. When that is no longer kept, drawing it again waits for the next one: asked for as late
// colours, two large blocks that push each other out would be drawn again for ever.
const answered = new Set<string>()
const MAX_ANSWERED = 2_000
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
  if (code.length > SMALL) keep(key, html)
  return html
}

function keep(key: string, html: string) {
  count.size += html.length - (kept.get(key)?.length ?? -key.length)
  kept.set(key, html)
  for (const [oldest, value] of kept) {
    if (count.size <= MAX_KEPT) break
    kept.delete(oldest)
    count.size -= oldest.length + value.length
  }
}

colourElsewhere(async (code, language, begin) => {
  if (code.length > MAX_COLOURED) return undefined
  const key = `${language}\n${code}`
  const before = kept.get(key)
  if (before !== undefined) return before || undefined
  const same = asked.get(key)
  const grows =
    same || answered.has(checksum(key) ?? "")
      ? undefined
      : growing.findLast((item) => item.language === language && code.startsWith(item.begins))
  if (grows) {
    if (grows.failed) return undefined
    grows.begins = wholeLines(code)
    if (!grows.lines.length) grows.lines = linesOf(begin()).slice(0, -1)
    // Whoever asked first, this message is drawn again when the answer comes, and then asks for what is new.
    const busy = grows.asking === undefined ? undefined : asked.get(grows.asking)
    if (busy) busy.late = true
    if (!busy) asked.set(key, { answer: request(code, language, grows), late: true })
    return LATER + uncoloured(code, grows.lines)
  }
  const ask = same ?? { answer: request(code, language, follow(code, language)), late: false }
  asked.set(key, ask)
  const later = LATER + uncoloured(code)
  if (ask.late) return later
  const wait = Promise.withResolvers<string>()
  const timer = setTimeout(() => {
    ask.late = true
    wait.resolve(later)
  }, WAIT)
  return Promise.race([ask.answer, wait.promise]).finally(() => clearTimeout(timer))
})

function follow(code: string, language: string) {
  const item: Growing = { language, begins: wholeLines(code), lines: [], failed: false }
  growing.push(item)
  if (growing.length > MAX_GROWING) growing.shift()
  return item
}

/** The last line may still change, and its colours with it. */
function wholeLines(code: string) {
  return code.slice(0, code.lastIndexOf("\n") + 1) || code
}

function linesOf(html = "") {
  return /<code>([^]*)<\/code>/.exec(html)?.[1]?.split("\n") ?? []
}

function uncoloured(code: string, coloured: string[] = []) {
  return wrap(code.split("\n").map((line, index) => coloured[index] ?? toLine(line)))
}

function toLine(text: string) {
  return `<span class="line">${text ? `<span style="">${escape(text)}</span>` : ""}</span>`
}

async function request(code: string, language: string, item: Growing) {
  const key = `${language}\n${code}`
  item.asking = key
  const html = await highlightStreamingCode(`finished:${++count.id}`, code, language, true).then(
    (result) => toHtml(result.stable),
    () => undefined,
  )
  answered.add(checksum(key) ?? "")
  if (answered.size > MAX_ANSWERED) answered.delete(answered.values().next().value ?? "")
  // Whatever its size: a message drawn again for its late colours asks for all of its code again.
  keep(key, html ?? "")
  item.asking = undefined
  item.failed = !html
  item.lines = linesOf(html).slice(0, -1)
  const ask = asked.get(key)
  asked.delete(key)
  if (html && ask?.late) setLate((value) => value + 1)
  return html
}

// Every coloured word is an element to clean and draw. Plain text and code of about 100 KB stay under this.
const MAX_HTML = 1_200_000

/** Takes the colours out of the code that comes after as much as the window can draw. */
export function limitColours(html: string) {
  if (html.length <= MAX_HTML) return html
  return html.replace(/<pre class="shiki [^]*?<\/pre>/g, (block, at: number) =>
    at + block.length <= MAX_HTML ? block : block.replace(/<span style="[^"]*">([^<]*)<\/span>/g, "$1"),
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
  return wrap(lines)
}

function wrap(lines: string[]) {
  const colours = "background-color:var(--color-background-stronger);color:var(--text-base)"
  return `<pre class="shiki Vector" style="${colours}"><code>${lines.join("\n")}</code></pre>`
}

function escape(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
}
