import { colourElsewhere } from "@vectordevai/ui/context/marked-code"
import { highlightStreamingCode } from "./markdown-worker"
import type { MarkdownToken } from "./markdown-worker-protocol"

// A message waits for its colours before it is drawn, and only so long when the worker is held up.
const WAIT = 5_000
// Colouring makes an element of every word, which is what takes the window long in a very long block.
const MAX_COLOURED = 100_000
const MAX_KEPT = 2_000_000
const kept = new Map<string, MarkdownToken[]>()
const count = { id: 0, size: 0 }

/** Keeps the colours of finished code, so that a message has them at once when its stream ends or it is shown again. */
export function keepColours(code: string, language: string, tokens: MarkdownToken[]) {
  const key = `${language}\n${code}`
  if (kept.has(key)) return
  kept.set(key, tokens)
  count.size += key.length
  for (const oldest of kept.keys()) {
    if (count.size <= MAX_KEPT) return
    kept.delete(oldest)
    count.size -= oldest.length
  }
}

colourElsewhere(async (code, language) => {
  if (code.length > MAX_COLOURED) return undefined
  const before = kept.get(`${language}\n${code}`)
  if (before) return toHtml(before)
  const tokens = await Promise.race([
    highlightStreamingCode(`finished:${++count.id}`, code, language, true).then(
      (result) => result.stable,
      () => undefined,
    ),
    new Promise<undefined>((resolve) => setTimeout(resolve, WAIT)),
  ])
  if (!tokens) return undefined
  keepColours(code, language, tokens)
  return toHtml(tokens)
})

// Every coloured word is an element to clean and draw. Ordinary answers of 150 KB stay under this.
const MAX_HTML = 1_200_000

/** Takes the colours out of a message whose code would give the window too much to draw. */
export function limitColours(html: string) {
  if (html.length <= MAX_HTML) return html
  return html.replace(/<span style="[^"]*">([^<]*)<\/span>/g, "$1")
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
