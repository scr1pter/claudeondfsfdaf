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

const code = `\`\`\`ts\n${'const row: Record<string, number[]> = { "a b": [1, 2] } // see `x`\n'.repeat(80)}\`\`\`\n`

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
    // A formula, a tag or a step's own code does not make the rest of a long answer any harder to read.
    `${answer(20)}\nThe area is \\(x^2\\), press <kbd>Esc</kbd>.\n\n$$\nx^2\n$$\n\n${code}${answer(20)}`,
    `1. Run this:\n\n${code.replace(/^(?=.)/gm, "   ")}\n2. Then that\n\n${code}`,
    "So \\(\\frac{a_1}{b}\\) and\n\n$$\n\\sum_{k=1}^{n} \\frac{k^2}{2}\n$$\n\n".repeat(30),
    // All of it is the item's code.
    `- a\n  \`\`\`\n\n${"  2. [[a]([a]([a](\n".repeat(1_400)}`,
    "\t\na\n\t\n",
    "1. Run this:\n   ```sh\n   echo [a] `b` $x\n   ```\n2. Then that\n".repeat(60),
    "- [ ] one\n- [x] two\n".repeat(100),
    Array.from({ length: 14 }, (_, i) => `${i + 1}. Run [it](a):\n\n    \`\`\`sh\n    ls -a\n    \`\`\`\n`).join(""),
    "1. Do **one** of `these`\n2. Then [the](a) other\n   - and *this*\n   - or `that`\n".repeat(80),
    `| Case | Now |\n| --- | --- |\n${"| a `b` **c** [d](e) | 12 ms - 3 |\n".repeat(200)}`,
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
    `- ${"> ".repeat(60)}\n`.repeat(30),
    `- a\n  \`\`\`\n\n${" 2. [[a]([a]([a](\n".repeat(1_400)}`,
    "\\(x\\) ".repeat(500),
    // Few characters, a million parts: a macro repeats what it stands for, a table's cell needs one character.
    `\\(\\def\\a{${"\\sqrt x".repeat(100)}}${"\\a".repeat(300)}\\)`,
    `\\(\\newcommand\\a{${"\\sqrt x".repeat(100)}}${"\\a".repeat(300)}\\)`,
    `\\(\\begin{matrix}${"&".repeat(900)}\\end{matrix}\\)`,
    // Which `$$` begin a formula is not certain in these, nor which fence ends the code.
    ...["$$\n$$\n", "a\n$$\nx\n$$\n", "<!--\n\n$$\n-->\n\n$$\n", "$$\n```\n$$\n```\n", '[a]: b "\n\n$$\n"\n\n$$\n'].map(
      (start) => `${start}${"a b ".repeat(1_200)}\n$$\n`,
    ),
    `- \`\`\`\n  \`\`\`\n  ${"[a](".repeat(750)}\n`,
    `1. a\n\n    \`\`\`\n   \`\`\`\n   ${"[a](".repeat(750)}\n`,
    // A link's address whose name goes on over a fence: what comes after is no code.
    `[a\n\`\`\`\nx]: b\nq [${"``` ".repeat(18)}`,
    `- [ ] [a\n  \`\`\`\n  x]: b\n  q [${"``` ".repeat(18)}`,
    `[a\n\`\`\`\nx]: b\nq \\(\\def\\a{x}\\a\\)\n`,
    // An answer that is being written gets its open formula closed.
    `$$\n${`${"x^2 ".repeat(450)}\n`.repeat(3)}`,
    // Cells, arrows and raised signs, and the cells a table adds to its short rows.
    `$$\n\\begin{CD}\n${Array(46).fill("@|".repeat(40)).join("\n\n")}\n\\end{CD}\n$$\n`,
    `\\(${"x²".repeat(1_900)}\\)`,
    `${"|a".repeat(130)}|\n${"|-".repeat(130)}|\n${"a\n".repeat(1_480)}`,
    "<b></p>".repeat(100),
    `<a${" ".repeat(200)}>x</a>`,
    '<p style="filter:blur(90px)">x</p>',
    "```js\nx\n```\n".repeat(600),
    `[${"``` ".repeat(18)}`,
    `Pick one [of these: ${"```a``` or ".repeat(12)}`,
    `[${"a``".repeat(32)}`,
    `${"ab".repeat(20_000)}a@b`,
    `[\na ${"`".repeat(100)}\n`,
    // Lines that look like the start of a paragraph, or the end of code, and are not.
    ...["\n| ", "\n2. ", "\n      - ", "\n\u00a0\na", "\n-\t", "\n\t\n", "\n|-|\n| "].map(
      (line) => `[a${line}${"``` ".repeat(19)}`,
    ),
    `[a\n\`\`\`\u2028${"``` ".repeat(20)}`,
    `- [a\n${"      ```\n".repeat(20)}`,
    `|\n|-|\n${`${"*abbbb cccc ".repeat(5)}\n`.repeat(730)}`,
    `a | b\n|-|-|\n> x\n${"/*a".repeat(3_900)}`,
    `a | b\n|-|-|\n---\n${`${"ab  *".repeat(40)}\n`.repeat(95)}`,
    `# a | b\n|-|-|\n${`${"ab  *".repeat(40)}\n`.repeat(95)}`,
    `\`\`\`\nx\n\`\`\`~\nq [${"``` ".repeat(19)}`,
    `- x\n  \`\`\`\n  a\nq [${"``` ".repeat(19)}`,
    `\`\`\`\nx\n\`\`\`~\n${`${"*aa.".repeat(250)}\n`.repeat(29)}`,
    `a\n${`| ${"*aa.".repeat(250)}\n`.repeat(29)}`,
    `-\ta\n      - b\n${"*a ".repeat(20)}\n`.repeat(150),
    "+\n[*a *a *a \n".repeat(800),
    `a\n${`2. ${"*aa.".repeat(250)}\n`.repeat(29)}`,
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
