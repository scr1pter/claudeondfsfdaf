// Which code the window colours itself. A highlighter can take any amount of time over text made for it: 29 KB of short
// `bash` lines take 20 seconds. So the window only takes small blocks, and larger ones go to a worker that can be
// stopped (session-ui's markdown-colours.ts).

export const SMALL = 2_000
const SLOW = 60

/** Undefined while the language is not there. */
type Colour = (language: string, code?: string) => string | undefined
/** `begin` colours the first lines in the window: something to show at once for code that is still being written. */
type Elsewhere = (code: string, language: string, begin: () => string | undefined) => Promise<string | undefined>
const state: { elsewhere?: Elsewhere } = {}
const slow = new Map<string, number>()

/** Says who colours the code that the window should not. It answers with HTML, or undefined for no colours. */
export function colourElsewhere(run: Elsewhere) {
  state.elsewhere = run
}

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;")

/** Code as the highlighter writes it, a line in a span. Lines without colours of their own (HTML) stand plain. */
export function plainCode(code: string, coloured: string[] = []) {
  return wrapCode(
    code
      .split("\n")
      .map(
        (line, index) =>
          coloured[index] ?? `<span class="line">${line ? `<span style="">${escape(line)}</span>` : ""}</span>`,
      ),
  )
}

export function wrapCode(lines: string[]) {
  const colours = "background-color:var(--color-background-stronger);color:var(--text-base)"
  return `<pre class="shiki Vector" style="${colours}"><code>${lines.join("\n")}</code></pre>`
}

/** `colour` with the language it should have: none when nobody could colour this code in time. */
export async function colourCode(code: string, language: string, colour: Colour) {
  if (language === "text") return colour(language) ?? plainCode(code)
  const small = (part: string) => {
    if (part.length > SMALL || (slow.get(language) ?? 0) >= 2) return
    const started = performance.now()
    const html = colour(language, part)
    // Many small blocks can be slow together, so after two the rest go to the worker. A language's first is often slow.
    if (performance.now() - started > SLOW) slow.set(language, (slow.get(language) ?? 0) + 1)
    return html
  }
  const begin = () => small(code.slice(0, code.lastIndexOf("\n", SMALL - 1) + 1))
  return small(code) ?? (await state.elsewhere?.(code, language, begin)) ?? colour("text") ?? plainCode(code)
}
