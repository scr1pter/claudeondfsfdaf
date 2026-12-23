import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { SelectRow } from "./parts/page"

// Bun does not run Vite's Solid JSX transform. Compile the real row and select with the installed preset, then let Bun
// strip TypeScript. Kobalte's list itself is the installed browser build.
const compiler = createRequire(createRequire(import.meta.url).resolve("vite-plugin-solid"))
const babel = compiler("@babel/core") as {
  transformSync(source: string, options: object): { code?: string | null } | null
}
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserWeb = "solid-js/web/dist/web.js"
const web: typeof import("solid-js/web") = await import(browserWeb)
mock.module("solid-js/web", () => web)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

let Row: typeof SelectRow
const cleanups: (() => void)[] = []

beforeAll(async () => {
  Bun.plugin({
    name: "settings select row Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:parts\/page|select-v2)\.tsx$/ }, async (args) => ({
        contents:
          babel.transformSync(await Bun.file(args.path).text(), {
            filename: args.path,
            babelrc: false,
            configFile: false,
            parserOpts: { plugins: ["typescript", "jsx"] },
            presets: [[compiler.resolve("babel-preset-solid"), { generate: "dom", hydratable: false }]],
          })?.code ?? "",
        loader: "ts",
      }))
      build.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }))
    },
  })
  Row = (await import("./parts/page")).SelectRow
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

function mount(host: HTMLElement) {
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(Row, {
          title: "Follow-up behavior",
          options: [
            { value: "steer", label: "Steer" },
            { value: "queue", label: "Queue" },
          ],
          value: "steer",
          onChange: () => undefined,
        }),
      host,
    ),
  )
  return host.querySelector<HTMLElement>('[data-component="select-v2"]')!
}

async function open(trigger: HTMLElement) {
  trigger.focus()
  trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  return document.querySelector<HTMLElement>('[data-slot="select-v2-content"]')
}

describe("Settings select row", () => {
  test("in a dialog, its list opens inside the dialog's content, within the focus and layer the dialog keeps", async () => {
    const content = document.createElement("div")
    content.dataset.slot = "dialog-content"
    const host = document.createElement("div")
    content.append(host)
    document.body.append(content)
    const list = await open(mount(host))
    expect(list).not.toBeNull()
    expect(content.contains(list)).toBe(true)
    // Beside the row, not in it: the row's own box would cut the list off.
    expect(host.contains(list)).toBe(false)
    expect([...list!.querySelectorAll('[role="option"]')].map((option) => option.textContent)).toEqual([
      "Steer",
      "Queue",
    ])
  })

  test("outside a dialog, its list opens over the page", async () => {
    const host = document.createElement("div")
    document.body.append(host)
    const list = await open(mount(host))
    expect(list).not.toBeNull()
    expect(host.contains(list)).toBe(false)
  })
})
