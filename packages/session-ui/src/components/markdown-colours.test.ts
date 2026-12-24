import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test"
import { createHighlighter, getTokenStyleObject, stringifyTokenStyle } from "shiki"
import type { MarkdownToken, MarkdownWorkerRequest, MarkdownWorkerResponse } from "./markdown-worker-protocol"

void mock.module("./markdown-shiki.worker.ts?worker&url", () => ({ default: "" }))
const { awaitsColours, lateColours, limitColours, toHtml } = await import("./markdown-colours")
const { colourCode } = await import("@vectordevai/ui/context/marked-code")
const { VectorTheme } = await import("@vectordevai/ui/context/marked")

test("the worker's colours give the HTML the highlighter writes itself", async () => {
  const highlighter = await createHighlighter({ themes: [VectorTheme], langs: ["ts", "html", "python", "bash"] })
  const samples = {
    ts: 'const a = b < c && "x" // <b>\n\n  return\t{ a }  \n',
    html: "<p title='a \"b\"'>x &amp; y</p>",
    python: "def f(a):\n    return a  # note\n\n",
    bash: "echo \"$HOME\" | grep 'a'  ",
  }
  // The highlighter stops colouring a line after half a second, which a busy machine can need.
  const tokenizeTimeLimit = 0
  for (const [lang, code] of Object.entries(samples)) {
    // As markdown-shiki.worker.ts sends them.
    const lines = highlighter.codeToTokens(code, { lang: lang as "ts", theme: "Vector", tokenizeTimeLimit }).tokens
    const tokens = lines.flatMap((line, index): MarkdownToken[] => [
      ...line.map(
        (token): MarkdownToken => [token.content, stringifyTokenStyle(token.htmlStyle ?? getTokenStyleObject(token))],
      ),
      ...(index === lines.length - 1 ? [] : [["\n", ""] as MarkdownToken]),
    ])
    const own = highlighter.codeToHtml(code, { lang, theme: "Vector", tabindex: false, tokenizeTimeLimit })
    expect(toHtml(tokens)).toBe(own.replaceAll("&#x26;", "&amp;").replaceAll("&#x3C;", "&lt;"))
  }
})

test("a message with too many coloured words loses its colours and not its text", () => {
  const word = '<span style="color:var(--syntax-type)">a &amp; b</span>'
  const block = (text: string) => `<pre class="shiki Vector"><code>${text}</code></pre>`
  expect(limitColours(block(word))).toBe(block(word))
  // Only what comes after as much as can be drawn.
  expect(limitColours(block(word) + block(word.repeat(30_000)))).toBe(block(word) + block("a &amp; b".repeat(30_000)))
  // The colours a person's own HTML asks for stay.
  expect(limitColours(word + block(word.repeat(30_000)))).toBe(word + block("a &amp; b".repeat(30_000)))
})

// The only stand-in: Bun's test runner has no address for the real worker. chat-markdown.spec.ts uses the real one.
const DELAY = 40
// As long as a real one with its background: two blocks of 94,000 characters are then more than is kept.
const STYLE = `color:var(--syntax-punctuation);background-color:var(--${"x".repeat(60)})`
const asks: string[] = []
const started: FakeWorker[] = []
class FakeWorker {
  onerror?: (event: { message: string }) => void
  constructor() {
    started.push(this)
  }
  onmessage?: (event: { data: MarkdownWorkerResponse }) => void
  postMessage(request: MarkdownWorkerRequest) {
    if (request.type !== "highlight") return
    asks.push(request.text)
    const stable = request.text
      .split("\n")
      .flatMap((line): MarkdownToken[] => [
        ["\n", ""],
        ...line.split(/(?<=<)/).map((part): MarkdownToken => [part, STYLE]),
      ])
      .slice(1)
    setTimeout(
      () =>
        this.onmessage?.({
          data: { type: "highlight", id: request.id, key: request.key, reset: true, stable, unstable: [] },
        }),
      DELAY,
    )
  }
  terminate() {}
}
const watches: ReturnType<typeof setInterval>[] = []
const real = globalThis.Worker

/** Draws as markdown.tsx does: again when late colours come, for a message that was drawn without some. */
function message(...codes: string[]) {
  const state = { codes, html: "", waits: false, draws: 0, run: 0 }
  const draw = async () => {
    const run = ++state.run
    state.draws += 1
    const parts = await Promise.all(state.codes.map((code) => colourCode(code, "ts", (language) => language)))
    if (run !== state.run) return
    const drawn = awaitsColours(parts.join(""))
    state.waits ||= drawn.waits
    state.html = drawn.html
  }
  // Under Bun solid is its server build, where nothing runs again by itself.
  const seen = { late: lateColours() }
  watches.push(
    setInterval(() => {
      if (seen.late === lateColours()) return
      seen.late = lateColours()
      if (state.waits) void draw()
    }, 2),
  )
  return { state, draw, show: (...next: string[]) => ((state.codes = next), draw()) }
}
const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&")
const line = (index: number) => `const row${index} = "${"x".repeat(40)}"\n`
const lines = (count: number) => Array.from({ length: count }, (_, index) => line(index)).join("")
const plainLines = (html: string) => html.match(/<span style="">/g)?.length ?? 0

describe("with a worker", () => {
  beforeAll(() => void Object.assign(globalThis, { Worker: FakeWorker }))
  afterAll(() => {
    watches.forEach(clearInterval)
    Object.assign(globalThis, { Worker: real })
    // Gone, as for the test below.
    started.forEach((worker) => worker.onerror?.({ message: "gone" }))
  })

  test("code that grew while the first answer was on its way gets all its colours", async () => {
    const shown = message(lines(80))
    void shown.draw()
    await Bun.sleep(DELAY / 4)
    await shown.show(lines(90))
    // At once, and exactly the code.
    expect(text(shown.state.html)).toBe(lines(90))
    await Bun.sleep(DELAY * 5)
    expect(text(shown.state.html)).toBe(lines(90))
    expect(plainLines(shown.state.html)).toBe(0)
  })

  test("two blocks that begin alike each get their own colours", async () => {
    const codes = ["a", "b"].map((name) => `import a\n${name.repeat(3_000)}`)
    const shown = codes.map((code) => message(code))
    shown.forEach((item) => void item.draw())
    await Bun.sleep(DELAY * 6)
    shown.forEach((item, index) => {
      expect(text(item.state.html)).toBe(codes[index]!)
      expect(plainLines(item.state.html)).toBe(0)
    })
  })

  test("blocks too large to keep together are not asked for again and again", async () => {
    const codes = ["a", "b"].map((name) => `// ${name}\n${"a<".repeat(47_000)}`)
    const shown = message(...codes.map((code) => code.slice(0, 3_000)))
    await shown.draw()
    await shown.show(...codes)
    await Bun.sleep(DELAY * 20)
    const settled = asks.length
    await Bun.sleep(DELAY * 20)
    expect(asks.length).toBe(settled)
    expect(text(shown.state.html)).toBe(codes.join(""))
  }, 20_000)
})

test("when no worker can start, larger code is drawn without colours", async () => {
  // Bun has no such worker file, and the app may not get a worker either.
  const code = "const a = 1\n".repeat(400)
  for (const _ of [1, 2]) expect(await colourCode(code, "ts", (language) => language)).toBe("text")
})
