import { expect, test } from "bun:test"
import { createRequire } from "node:module"
import { createComponent } from "solid-js"
import { renderToString } from "solid-js/web"

// Astro compiles the page's Solid files itself; here they are compiled to strings, as it does on the server.
const solid = createRequire(
  createRequire(createRequire(import.meta.url).resolve("@astrojs/solid-js")).resolve("vite-plugin-solid"),
)
const babel = solid("@babel/core") as {
  transformSync(source: string, options: object): { code?: string | null } | null
}
Bun.plugin({
  name: "share page's solid files",
  setup(build) {
    build.onLoad({ filter: /components[\\/]share[\\/]content-markdown\.tsx$/ }, async (args) => ({
      contents:
        babel.transformSync(await Bun.file(args.path).text(), {
          filename: args.path,
          babelrc: false,
          configFile: false,
          parserOpts: { plugins: ["typescript", "jsx"] },
          presets: [[solid.resolve("babel-preset-solid"), { generate: "ssr", hydratable: false }]],
        })?.code ?? "",
      loader: "ts",
    }))
  },
})
const { ContentMarkdown } = await import("../src/components/share/content-markdown")

test("HTML in a shared answer is shown as words: it covers nothing and holds nothing to press", () => {
  const html = renderToString(() =>
    createComponent(ContentMarkdown, {
      text: [
        '<a href="https://example.test/" class="fixed inset-0" style="position:fixed;inset:0;z-index:99999"> </a>',
        '<form action="https://example.test/"><button>Show details</button></form>',
        'Words <a target="_top" href="https://example.test/">in a line</a> and <b style="margin:-900px">more</b>.',
      ].join("\n\n"),
    }),
  )

  expect(html).toContain("Show details")
  expect(html).toContain("&lt;form")
  expect(html).not.toMatch(/<(?!\/?(?:div|p|span)\b)/)
  expect(html).not.toMatch(/<[^>]*\s(?:style|class|href|target)=/)
})
