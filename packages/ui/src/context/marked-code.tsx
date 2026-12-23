// Which code the window colours itself. A highlighter can take any amount of time over text made for it: 29 KB of short
// `bash` lines take 20 seconds. So the window only takes small blocks, and larger ones go to a worker that can be
// stopped (session-ui's markdown-colours.ts).

export const SMALL = 2_000
const SLOW = 60

type Elsewhere = (code: string, language: string) => Promise<string | undefined>
const state: { elsewhere?: Elsewhere } = {}
const slow = new Map<string, number>()

/** Says who colours the code that the window should not. It answers with HTML, or undefined for no colours. */
export function colourElsewhere(run: Elsewhere) {
  state.elsewhere = run
}

/** `colour` with the language it should have: none when nobody could colour this code in time. */
export async function colourCode(code: string, language: string, colour: (language: string) => string) {
  if (language === "text") return colour(language)
  if (code.length <= SMALL && (slow.get(language) ?? 0) < 2) {
    const started = performance.now()
    const html = colour(language)
    // Many small blocks can be slow together, so after two the rest go to the worker. A language's first is often slow.
    if (performance.now() - started > SLOW) slow.set(language, (slow.get(language) ?? 0) + 1)
    return html
  }
  return (await state.elsewhere?.(code, language)) ?? colour("text")
}
