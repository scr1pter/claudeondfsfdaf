import { expect, test } from "bun:test"
import { isPlainMarkdown } from "./plain-markdown"

test("ordinary documents are drawn", () => {
  for (const text of [
    '# Notes\n\n<div style="color:red">a</div> a < b\n',
    "a filter and a mask, with no HTML",
    '<p style="text-align:center">x</p>\n\nThe `C:\\clipboard` filter\n',
    `| a${" ".repeat(150)}| b |\n\n<br>\n`,
    `$$\nx^2\n$$\n\n${"```js\nconst a = 1\n```\n\n".repeat(100)}`,
  ])
    expect(isPlainMarkdown(text)).toBe(true)
})

test("documents that would hold up the window are not", () => {
  const started = performance.now()
  for (const text of [
    "a".repeat(300_000),
    `<div>\n${"<img ".repeat(5_000)}`,
    "<b></p>".repeat(5_000),
    '<div style="filter:blur(90px)">a</div>',
    '<div style="fil\\74 er:blur(90px)">a</div>',
    "<div style='fil&#116;er:blur(90px)'>a</div>",
    `\\(${"x_1^2+".repeat(10_000)}\\)`,
    `$$\n${"x+".repeat(10_000)}\n$$`,
    "\\(".repeat(80_000),
    `<div>\n<a${" ".repeat(100_000)}>x</a></div>`,
    `<div>\n<a title=">"${" ".repeat(100_000)}>x</a></div>`,
    `<div>\n<a title="${"a".repeat(9_000)}"${" ".repeat(100_000)}>x</a></div>`,
    "```js\nx\n```\n".repeat(1_300),
    `\`\`\`ts\n${"const a = 1\n".repeat(10_000)}\`\`\`\n`,
    "a\n\n    b\n\n".repeat(5_000),
  ])
    expect(isPlainMarkdown(text)).toBe(false)
  expect(performance.now() - started).toBeLessThan(1_000)
})
