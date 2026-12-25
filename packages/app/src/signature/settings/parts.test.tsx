import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { SettingsOption, SettingsSelect } from "./parts"

// Bun does not run Vite's Solid JSX transform. Compile the real control and its menu with the installed preset, then
// let Bun strip TypeScript. Kobalte's menu itself is the installed browser build.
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

let Select: typeof SettingsSelect
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "signature settings select Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:settings[\\/]parts|signature[\\/]icon|recipes[\\/][a-z-]+)\.tsx$/ }, async (args) => ({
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
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  // The page's note about its server loads every place of the app through Vite; the list has no part in it.
  mock.module("./server-scope", () => ({ SettingsServerNote: () => null }))
  Select = (await import("./parts")).SettingsSelect
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const settled = (time = 100) => new Promise((resolve) => setTimeout(resolve, time))
const key = (name: string) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })
  // A browser names the event it is handling, which tells the menu what opened it. Happy DOM does not.
  Object.assign(window, { event })
  document.activeElement!.dispatchEvent(event)
  Object.assign(window, { event: undefined })
}

test("a list keeps the focus on its row when its options are read again while it is open", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  const [options, setOptions] = solid.createSignal<SettingsOption<string>[]>([{ value: "auto", label: "Automatic" }])
  const chosen: string[] = []
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(Select, {
          "aria-label": "Terminal Shell",
          value: "auto",
          get options() {
            return options()
          },
          onChange: (value: string) => void chosen.push(value),
        }),
      host,
    ),
  )
  const trigger = host.querySelector("button")!
  const rows = () => [...document.querySelectorAll('[role="menuitemradio"]')].map((row) => row.textContent)
  trigger.focus()
  key("Enter")
  await settled()
  expect(rows()).toEqual(["Automatic"])
  expect(document.activeElement?.textContent).toBe("Automatic")

  setOptions([
    { value: "auto", label: "Automatic" },
    { value: "bash", label: "bash" },
  ])
  await settled()
  expect(rows()).toEqual(["Automatic", "bash"])
  expect(trigger.getAttribute("aria-expanded")).toBe("true")
  expect(document.activeElement?.textContent).toBe("Automatic")
  key("ArrowDown")
  await settled()
  expect(document.activeElement?.textContent).toBe("bash")
  key("Enter")
  await settled(300)
  expect(chosen).toEqual(["bash"])
})

test("a key pressed the moment a list opens goes on from the checked row, and is not undone", async () => {
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(Select, {
          "aria-label": "New sites",
          value: "ask",
          options: ["allow", "ask", "block"].map((value) => ({ value, label: value })),
          onChange: () => {},
        }),
      host,
    ),
  )
  host.querySelector("button")!.focus()
  key("Enter")
  // The menu's own first focus, a frame before the checked row's.
  while (!document.activeElement?.closest('[role="menu"]')) await settled(0)
  key("ArrowDown")
  await settled()
  expect(document.activeElement?.textContent).toBe("block")
})
