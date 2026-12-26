import { describe, expect, test } from "bun:test"
import path from "path"
import { codeToHtml } from "shiki"
import { sanitizeMarkdown } from "@vectordevai/session-ui/markdown-cache"
import { VectorTheme } from "@vectordevai/ui/context/marked"

// Chat renders math with the session UI's own KaTeX, which the app does not depend on directly.
const katex = (await import(Bun.resolveSync("katex", path.join(import.meta.dir, "../../session-ui")))).default

describe("untrusted Markdown network isolation", () => {
  test("removes elements and attributes that can initiate requests", () => {
    const html = sanitizeMarkdown(`
      <img src="https://attacker.test/pixel" srcset="https://attacker.test/2x 2x">
      <picture><source srcset="https://attacker.test/source"><img src="/pixel"></picture>
      <video src="https://attacker.test/video" poster="https://attacker.test/poster"></video>
      <audio src="https://attacker.test/audio"></audio>
      <iframe src="https://attacker.test/frame"></iframe>
      <object data="https://attacker.test/object"></object>
      <svg><use href="https://attacker.test/icon.svg#x"></use></svg>
      <div style="background:url(https://attacker.test/style)">safe text</div>
    `)

    for (const value of ["attacker.test", "<img", "<source", "<video", "<audio", "<iframe", "<object", "style="]) {
      expect(html).not.toContain(value)
    }
    expect(html).toContain("safe text")
  })

  test("keeps the inline styles KaTeX math and Shiki code need", async () => {
    const math = katex.renderToString("\\frac{a}{b}^2")
    const code = await codeToHtml("const answer = 42", { lang: "ts", theme: "github-light" })

    for (const html of [math, code]) {
      const styles = html.match(/style="[^"]*"/g) ?? []
      expect(styles.length).toBeGreaterThan(0)
      expect(sanitizeMarkdown(html).match(/style="[^"]*"/g) ?? []).toEqual(styles)
    }
  })

  test("removes a style that loads a resource however it is spelled", () => {
    const html = sanitizeMarkdown(`
      <span style="color:#d73a49">kept</span>
      <span style="background-image: image-set('https://attacker.test/a.png' 1x)">set</span>
      <span style="background:u\\72l(https://attacker.test/escaped)">escaped</span>
      <span style="background:&#117;rl(https://attacker.test/entity)">entity</span>
      <span style="cursor:URL (https://attacker.test/cursor), auto">cursor</span>
    `)

    expect(html).toContain('style="color:#d73a49"')
    expect(html).not.toContain("attacker.test")
    expect(html.match(/style=/g)).toHaveLength(1)
    for (const text of ["kept", "set", "escaped", "entity", "cursor"]) expect(html).toContain(text)
  })

  test("keeps only navigable web links and isolates their opener", () => {
    const html = sanitizeMarkdown(`
      <a href="javascript:alert(1)" target="_blank">bad</a>
      <a href="data:text/html,bad">data</a>
      <a href="https://example.test/path">good</a>
    `)

    expect(html).not.toContain("javascript:")
    expect(html).not.toContain("data:text")
    expect(html).toContain('href="https://example.test/path"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain("noopener")
    expect(html).toContain("noreferrer")
  })
})

describe("untrusted Markdown keeps to its place", () => {
  test("cannot lie over the app with a style, a class or a name the app gives its own parts", () => {
    const html = sanitizeMarkdown(`
      <a href="https://example.test/" class="external-link" style="position:fixed;inset:0;z-index:99999">one</a>
      <a href="https://example.test/" class="external-link fixed inset-0 z-50">two</a>
      <div style="color:red;/**/position:fixed;top:0;transform:scale(99);POSITION : absolute">three</div>
      <div data-component="dialog-overlay" data-vxs-help role="dialog" aria-modal="true">four</div>
      <span class="katex"><span class="katex-html fixed" style="position:relative;position:fixed">five</span></span>
      <code class="language-ts\tfixed">six</code>
    `)

    for (const value of ["fixed", "absolute", "inset", "z-", "transform", "data-", "role", "aria-modal"]) {
      expect(html).not.toContain(value)
    }
    for (const text of ["one", "two", "three", "four", "five", "six"]) expect(html).toContain(text)
    expect(html.match(/class="external-link"/g)).toHaveLength(2)
    expect(html).toContain('style="color:red;top:0"')
  })

  test("has no controls: a button in a form would load the app again, a label would press another control", () => {
    for (const tag of ["form", "button", "textarea", "select", "option", "label", "dialog"])
      expect(sanitizeMarkdown(`<${tag} for="somewhere">words</${tag}>`)).toBe("words")
  })

  test("keeps every class KaTeX draws with", async () => {
    const file = Bun.resolveSync("katex/dist/katex.css", path.join(import.meta.dir, "../../session-ui"))
    const css = await Bun.file(file).text()
    const names = new Set(css.replace(/url\([^)]*\)/g, "").match(/(?<=\.)[a-z][a-z\d-]*(?=[^{}]*\{)/gi))
    expect(names.size).toBeGreaterThan(100)
    const all = `<span class="${[...names].join(" ")}">x</span>`
    expect(sanitizeMarkdown(all)).toBe(all)
  })

  test("keeps every style KaTeX draws with", () => {
    const formulas = [
      "\\sqrt[3]{x^2} + \\sum_{i=1}^{n} \\int_0^1 \\frac{a}{b} \\dfrac{\\partial f}{\\partial x}",
      "\\left( \\begin{array}{c|c:c} 1 & 2 & 3 \\\\ \\hline 4 & 5 & 6 \\\\ \\hdashline 7 & 8 & 9 \\end{array} \\right)",
      "\\begin{cases} x & y \\\\ z & w \\end{cases} \\quad \\begin{aligned} a &= b \\\\ c &= d \\end{aligned}",
      "\\overbrace{a+b}^{n} \\underbrace{c}_{m} \\overline{x} \\underline{y} \\widehat{abc} \\vec{v} \\xrightarrow[b]{a}",
      "\\boxed{x} \\fcolorbox{red}{yellow}{y} \\colorbox{aqua}{z} \\textcolor{red}{w} \\cancel{x} \\sout{y} \\angl{n}",
      "\\raisebox{1em}{a} \\rule[1em]{2em}{3em} \\pmb{x} \\Huge x \\tiny y \\Bigg( \\bigcup \\llap{a} \\rlap{b} \\tag{1}",
      "\\begin{CD} A @>a>> B \\\\ @VbVV @AAcA \\\\ C @= D \\end{CD}",
    ]
    for (const formula of formulas) {
      const html = katex.renderToString(formula, { displayMode: true, output: "html" })
      const styles = html.match(/ style="[^"]*"/g) ?? []
      expect(styles.length).toBeGreaterThan(5)
      expect(sanitizeMarkdown(html).match(/ style="[^"]*"/g)).toEqual(styles)
    }
  })

  test("leaves coloured code, links and tables as the renderer wrote them", async () => {
    const code = await codeToHtml("# *one* **two**\n[three](four)", { lang: "md", theme: VectorTheme, tabindex: false })
    const link =
      '<a href="https://example.test/" title="t" class="external-link" target="_blank" rel="noopener noreferrer">x</a>'
    const table = '<table><thead><tr><th align="right">a</th></tr></thead></table>'

    for (const html of [code, link, table, '<pre><code class="language-ts">x</code></pre>', "<ul><li>x</li></ul>"])
      expect(sanitizeMarkdown(html)).toBe(html)
  })
})
