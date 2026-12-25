import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { JSX } from "solid-js"
import type { DialogProvider, useDialog } from "@vectordevai/ui/context/dialog"

// The dialog stack on happy-dom: the real provider, compiled with the installed Solid preset as the settings pages'
// tests do. Kobalte's primitives are replaced by plain elements: its focus trap and Chromium's handling of a removed
// control are proven in the browser (e2e/acceptance/models/connect.spec.ts).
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

let Provider: typeof DialogProvider
let use: typeof useDialog
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "dialog stack Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]context[\\/]dialog\.tsx$/ }, async (args) => ({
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
    },
  })
  const plain = (props: { children?: JSX.Element }) => solid.createMemo(() => props.children) as unknown as JSX.Element
  mock.module("@kobalte/core/dialog", () => ({
    Dialog: Object.assign(plain, { Portal: plain, Overlay: () => document.createElement("div") }),
  }))
  const mod = await import("@vectordevai/ui/context/dialog")
  Provider = mod.DialogProvider
  use = mod.useDialog
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
const frame = (text = "") => {
  const content = document.createElement("div")
  content.setAttribute("role", "dialog")
  content.tabIndex = -1
  content.textContent = text
  return content
}

/** Opens a dialog that holds two buttons and returns them with its content element. */
async function open() {
  const content = frame()
  const keep = document.createElement("button")
  const disconnect = document.createElement("button")
  content.append(keep, disconnect)
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(
    web.render(
      () =>
        Provider({
          get children() {
            const dialog = use()
            solid.onMount(() => void dialog.show(() => content))
            return null
          },
        }),
      host,
    ),
  )
  await settle()
  expect(content.isConnected).toBe(true)
  disconnect.focus()
  return { content, keep, disconnect }
}

test("a dialog takes the focus of its focused control when that control leaves the page", async () => {
  const { content, disconnect } = await open()
  // A browser blurs the control before it takes it out.
  disconnect.blur()
  disconnect.remove()
  await settle()
  expect(document.activeElement).toBe(content)
})

test("a dialog leaves focus alone when its control stays, or when something else took it", async () => {
  const { keep, disconnect } = await open()
  disconnect.blur()
  await settle()
  expect(document.activeElement).toBe(document.body)

  disconnect.focus()
  disconnect.blur()
  disconnect.remove()
  keep.focus()
  await settle()
  expect(document.activeElement).toBe(keep)
})

test("an open list keeps the focus when the option that had it leaves; the dialog takes it once the list is gone", async () => {
  const { content } = await open()
  const list = document.createElement("ul")
  list.setAttribute("role", "listbox")
  list.tabIndex = -1
  const options = [document.createElement("li"), document.createElement("li")]
  for (const option of options) option.tabIndex = -1
  list.append(...options)
  content.append(list)
  options[0]!.focus()
  options[0]!.blur()
  options[0]!.remove()
  await settle()
  expect(document.activeElement).toBe(list)

  options[1]!.focus()
  options[1]!.blur()
  list.remove()
  await settle()
  expect(document.activeElement).toBe(content)
})

test("a dialog takes the focus from an option that leaves a list which cannot hold it", async () => {
  const { content } = await open()
  const list = document.createElement("ul")
  list.setAttribute("role", "listbox")
  // A browser refuses the focus to an element without a tab index; happy-dom gives it to any.
  list.focus = () => undefined
  const option = document.createElement("li")
  option.tabIndex = -1
  list.append(option)
  content.append(list)
  option.focus()
  option.blur()
  option.remove()
  await settle()
  expect(document.activeElement).toBe(content)
})

const Place = solid.createContext("the app")

/** The dialogs of the app's frame, outside every page, and of a page with a context of its own. */
function openers() {
  const found: { app?: ReturnType<typeof useDialog>; page?: ReturnType<typeof useDialog> } = {}
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(
    web.render(
      () =>
        Provider({
          get children() {
            found.app = use()
            return Place.Provider({
              value: "the page",
              get children() {
                found.page = use()
                return null
              },
            })
          },
        }),
      host,
    ),
  )
  return { app: found.app!, page: found.page! }
}
const shown = () => [...document.querySelectorAll('[role="dialog"]')].map((item) => item.textContent)

test("a dialog a page opens while another is still closing has the page's contexts", async () => {
  const dialog = openers()
  await dialog.app.show(() => frame("settings"))
  dialog.app.close()
  await dialog.page.show(() => frame(solid.useContext(Place)))
  expect(shown()).toEqual(["the page"])
})

test("a dialog opened from inside another belongs where that one was opened", async () => {
  const dialog = openers()
  const inside: { dialog?: ReturnType<typeof useDialog> } = {}
  await dialog.page.show(() =>
    Place.Provider({
      value: "the first dialog",
      get children() {
        inside.dialog = use()
        return frame("first")
      },
    }),
  )
  await inside.dialog!.show(() => frame(solid.useContext(Place)))
  expect(shown()).toEqual(["the page"])
})
