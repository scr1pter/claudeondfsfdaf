import { expect, test } from "bun:test"
import { looksSimple } from "./markdown-guard"

const answer = (parts: number) =>
  Array.from(
    { length: parts },
    (_, index) => `## Step ${index}

The **reader** keeps one \`cursor\` per file, so a second call to \`read()\` starts where the last one *stopped*. See
[the notes](https://example.test/notes/${index}) for why.

- First, open \`src/reader.ts\` and find the loop
  - keep the **limit**

\`\`\`ts
export const read = async (path: string) => (await Bun.file(path).text()).split("\\n")
\`\`\`

| Case | Before | After |
| --- | --- | --- |
| small | 12 ms | 3 ms |
`,
  ).join("\n")

test("ordinary answers are drawn at once", () => {
  for (const text of [
    "",
    "Done.",
    answer(1),
    answer(50),
    "```sh\nls\n```\n\nThen\n\n".repeat(100),
    "```sh\necho $$ '<b>' \\( [a]( [a](\n```\n",
    "The area is \\(x^2\\).\n\n$$\nx^2\n$$\n",
    "a < b, <kbd>Esc</kbd> and <br>\n",
    "- [ ] one\n- [x] two\n".repeat(100),
  ])
    expect(looksSimple(text)).toBe(true)
})

test("texts that may hold up the window are tried out first", () => {
  const started = performance.now()
  for (const text of [
    "a".repeat(70_000),
    "[a](".repeat(750),
    "**a ".repeat(2_000),
    "- a\n".repeat(20_000),
    "> ".repeat(8_000),
    "\\(x\\) ".repeat(500),
    "<b></p>".repeat(100),
    `<a${" ".repeat(200)}>x</a>`,
    '<p style="filter:blur(90px)">x</p>',
    "```js\nx\n```\n".repeat(600),
    `[${"``` ".repeat(18)}`,
    `Pick one [of these: ${"```a``` or ".repeat(12)}`,
    `[${"a``".repeat(32)}`,
    `${"ab".repeat(20_000)}a@b`,
    "!".repeat(10_000),
    `[a](${" ".repeat(10_000)}\n- `,
    "<table><tr><td colspan=1000 rowspan=60000>a</td></tr></table>",
    `\`\`\`ts\n${"const a = 1\n".repeat(5_000)}\`\`\`\n`,
    // The fence is inside HTML, so it is no fence and what is in it is read.
    `<div>\n\`\`\`\n${"[a](".repeat(750)}\n`,
  ])
    expect(looksSimple(text)).toBe(false)
  expect(performance.now() - started).toBeLessThan(500)
})
