import { expect, mock, test } from "bun:test"
import { createHighlighter, getTokenStyleObject, stringifyTokenStyle } from "shiki"
import type { MarkdownToken } from "./markdown-worker-protocol"

void mock.module("./markdown-shiki.worker.ts?worker&url", () => ({ default: "" }))
const { limitColours, toHtml } = await import("./markdown-colours")
const { VectorTheme } = await import("@vectordevai/ui/context/marked")

test("the worker's colours give the HTML the highlighter writes itself", async () => {
  const highlighter = await createHighlighter({ themes: [VectorTheme], langs: ["ts", "html", "python", "bash"] })
  const samples = {
    ts: 'const a = b < c && "x" // <b>\n\n  return\t{ a }  \n',
    html: "<p title='a \"b\"'>x &amp; y</p>",
    python: "def f(a):\n    return a  # note\n\n",
    bash: "echo \"$HOME\" | grep 'a'  ",
  }
  for (const [lang, code] of Object.entries(samples)) {
    // As markdown-shiki.worker.ts sends them.
    const lines = highlighter.codeToTokens(code, { lang: lang as "ts", theme: "Vector" }).tokens
    const tokens = lines.flatMap((line, index): MarkdownToken[] => [
      ...line.map(
        (token): MarkdownToken => [token.content, stringifyTokenStyle(token.htmlStyle ?? getTokenStyleObject(token))],
      ),
      ...(index === lines.length - 1 ? [] : [["\n", ""] as MarkdownToken]),
    ])
    const own = highlighter.codeToHtml(code, { lang, theme: "Vector", tabindex: false })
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

test("when no worker can start, larger code is drawn without colours", async () => {
  // Bun has no such worker file, and the app may not get a worker either.
  const { colourCode } = await import("@vectordevai/ui/context/marked-code")
  const code = "const a = 1\n".repeat(400)
  for (const _ of [1, 2]) expect(await colourCode(code, "ts", (language) => language)).toBe("text")
})
