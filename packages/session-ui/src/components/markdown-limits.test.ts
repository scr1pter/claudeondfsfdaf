import { expect, test } from "bun:test"
import { katexExtension } from "@vectordevai/ui/context/marked-math"
import { Marked } from "marked"
import { createTally, plainTags } from "./markdown-limits"

const fits = (text: string) => {
  const tally = createTally()
  new Marked(katexExtension).use({ walkTokens: tally.see }).parse(text)
  return tally.fits()
}

test("ordinary documents are drawn", () => {
  for (const text of [
    '# Notes\n\n<div style="color:red">a</div> a < b\n',
    "a filter and a mask, with no HTML",
    '<table><tr><td colspan="2" style="padding: 4px; border: 1px solid #ccc">x</td></tr></table>',
    '<p style="text-align:center">x</p>\n\nThe `C:\\clipboard` filter\n',
    `| a${" ".repeat(150)}| b |\n\n<br>\n`,
    `$$\nx^2\n$$\n\n${"```js\nconst a = 1\n```\n\n".repeat(100)}`,
    `\`\`\`ts\n${"const a = 1\n".repeat(10_000)}\`\`\`\n`,
    // What is shown as code is no HTML, no formula and no other block.
    'So:\n\n```tsx\n<div style={{ position: "absolute" }}>{{ ...open, [props.id]: true }}</div>\n```\n',
    'Use a `<br>`, or <br> here:\n\n```html\n<div style="position:relative;z-index:2">\n```\n',
    `\`\`\`html\n${"<li>a</li>\n\n    b $$ \\(\n".repeat(600)}\`\`\`\n`,
  ])
    expect(fits(text)).toBe(true)
})

test("documents that would hold up the window are not", () => {
  for (const text of [
    "<b></p>".repeat(1_000),
    `<div style="columns:1px 100000;height:1px">${"a ".repeat(20_000)}</div>`,
    `<table>${"<tr><td colspan=1000 rowspan=60000>a</td></tr>".repeat(90)}</table>`,
    '<table><tr><td rowspan="&#54;0000">a</td></tr></table>',
    '<div style="filter:blur(90px)">a</div>',
    '<div style="fil\\74 er:blur(90px)">a</div>',
    "<div style='fil&#116;er:blur(90px)'>a</div>",
    `<div title='style=' color:red style="columns:1px 9999;height:1px" x=''>a</div>`,
    '[`<p style="columns:1px 9999">`](a)',
    `\\(${"x_1^2+".repeat(2_000)}\\)`,
    `$$\n${"x+".repeat(5_000)}\n$$`,
    "\\(x\\) ".repeat(300),
    "```js\nx\n```\n".repeat(500),
    "a\n\n    b\n\n".repeat(500),
  ])
    expect(fits(text)).toBe(false)
})

test("cleaning would go over a long gap in a tag again and again", () => {
  const started = performance.now()
  for (const text of [
    `<div>\n${"<img ".repeat(5_000)}`,
    `<div>\n<a${" ".repeat(100_000)}>x</a></div>`,
    `<div>\n<a title=">"${" ".repeat(100_000)}>x</a></div>`,
    `<div>\n<a title="${"a".repeat(9_000)}"${" ".repeat(100_000)}>x</a></div>`,
  ])
    expect(plainTags(text)).toBe(false)
  expect(performance.now() - started).toBeLessThan(1_000)
})
