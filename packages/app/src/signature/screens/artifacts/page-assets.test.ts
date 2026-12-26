import { describe, expect, test } from "bun:test"
import { capturePageInput, MAX_BYTES, MAX_FILES, toBase64, type FileContent } from "./page-assets"

const text = (content: string): FileContent => ({ type: "text", content })

async function capture(html: string, files: Record<string, FileContent>, path = "site/index.html", title?: string) {
  const read: string[] = []
  const input = await capturePageInput({
    path,
    html,
    title,
    signal: new AbortController().signal,
    read: async (name) => {
      read.push(name)
      return files[name]
    },
  })
  return { input, read, keys: Object.keys(input.assets) }
}

describe("capturePageInput", () => {
  test("sends the relative files the page names, and one level inside its styles", async () => {
    const result = await capture(
      `<link rel="stylesheet" href="./main.css?v=2"><script src="app.js"></script>
       <img src="img/a%20b.png" srcset="img/big.png 2x"><style>body{background:url('bg.svg')}</style>`,
      {
        "site/main.css": text(`@import "more.css"; .x{background:url(img/deep.png)}`),
        "site/more.css": text(".y{background:url(never.png)}"),
        "site/app.js": text("1"),
        "site/img/a b.png": { type: "binary", content: "AAAA", encoding: "base64" },
        "site/img/big.png": { type: "binary", content: "AAAA", encoding: "base64" },
        "site/img/deep.png": { type: "binary", content: "AAAA", encoding: "base64" },
        "site/bg.svg": text("<svg/>"),
      },
    )
    expect(result.keys.toSorted()).toEqual([
      "app.js",
      "bg.svg",
      "img/a b.png",
      "img/big.png",
      "img/deep.png",
      "main.css",
      "more.css",
    ])
    expect(result.read).not.toContain("site/never.png")
    expect(result.input.assets["main.css"]?.mime).toBe("text/css")
  })

  test("never asks for an address, an absolute path or a path outside the project", async () => {
    const result = await capture(
      `<img src="https://evil.test/a.png"><img src="//evil.test/a.png"><img src="/etc/a.png"><img src="file:///a.png">
       <img src="data:image/png;base64,AA"><img src="../../a.png"><img src="..%2F..%2Fa.png"><img src="..\\..\\a.png">
       <img src="%5c%5chost%5ca.png"><img src="a%00.png"><img src="%ff.png"><img src="c%3Aa.png">`,
      {},
    )
    expect(result.read).toEqual([])
  })

  test("a file beside the page's folder is served where the browser will look for it", async () => {
    const result = await capture(`<img src="../shared/logo.png">`, {
      "shared/logo.png": { type: "binary", content: "AAAA", encoding: "base64" },
    })
    expect(result.read).toEqual(["shared/logo.png"])
    expect(result.keys).toEqual(["shared/logo.png"])
  })

  test("file types a page does not draw are left out", async () => {
    expect((await capture(`<img src=".env"><script src="secrets.json"></script><img src="id_rsa">`, {})).read).toEqual(
      [],
    )
  })

  test("hostile markup of any shape takes no time", async () => {
    for (const piece of [
      "<b></p>",
      "<a><b>",
      "<img ",
      "<img src=",
      '<img src="',
      "<img src='x' ",
      "url(",
      "@import ",
      "a/",
    ]) {
      const started = performance.now()
      await capture(piece.repeat(Math.floor(1_000_000 / piece.length)), {})
      expect(performance.now() - started).toBeLessThan(1_000)
    }
  })

  test("stops at the file and size limits", async () => {
    const many = Array.from({ length: MAX_FILES + 10 }, (_, index) => `<img src="${index}.png">`).join("")
    expect((await capture(many, {})).read).toHaveLength(MAX_FILES)
    const big = "A".repeat(Math.ceil((MAX_BYTES * 0.6 * (4 / 3)) / 4) * 4)
    const files = Object.fromEntries(
      ["a", "b"].map((name) => [`site/${name}.png`, { type: "binary", content: big, encoding: "base64" } as const]),
    )
    expect((await capture(`<img src="a.png"><img src="b.png">`, files)).keys).toEqual(["a.png"])
  })

  test("draws a page made for a phone at a phone's width", async () => {
    expect((await capture("", {}, "phone-layout.html")).input.width).toBe(390)
    expect((await capture("", {}, "a.html", "Mobile cards")).input.width).toBe(390)
    expect((await capture("", {}, "microphone.html")).input.width).toBe(1024)
  })
})

test("text becomes UTF-8 base64", () => {
  expect(atob(toBase64(text("a")))).toBe("a")
  expect(toBase64(text("é"))).toBe("w6k=")
  expect(toBase64({ type: "binary", content: "w6k=", encoding: "base64" })).toBe("w6k=")
})
