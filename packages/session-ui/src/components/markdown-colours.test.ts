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
  expect(limitColours(word)).toBe(word)
  expect(limitColours(word.repeat(30_000))).toBe("a &amp; b".repeat(30_000))
})
