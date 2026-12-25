import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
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

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "settings select row Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:parts[\\/]page|select-v2)\.tsx$/ }, async (args) => ({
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
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const steer = { value: "steer", label: "Steer" }
const queue = { value: "queue", label: "Queue" }

function mount(host: HTMLElement, options = () => [steer, queue], onChange: (value: string) => void = () => undefined) {
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(Row, {
          title: "Follow-up behavior",
          get options() {
            return options()
          },
          value: "steer",
          onChange,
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

/** Chooses an option of the open list from the keyboard, and waits until a list has closed. */
async function choose(label: string) {
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === label,
  )!
  option.focus()
  option.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
  await new Promise((resolve) => setTimeout(resolve, 200))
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

  test("its list stays open, with the focus on the same option, when its options are read again", async () => {
    const host = document.createElement("div")
    document.body.append(host)
    const [options, setOptions] = solid.createSignal([steer])
    const trigger = mount(host, options)
    await open(trigger)
    const shown = () => [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent)
    expect(shown()).toEqual(["Steer"])

    setOptions([{ ...steer }, queue])
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(shown()).toEqual(["Steer", "Queue"])
    expect(trigger.getAttribute("aria-expanded")).toBe("true")
    expect(document.activeElement?.textContent).toBe("Steer")

    // A choice still closes it, also of the option that is chosen already.
    await choose("Steer")
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
  })

  test("a choice that changes its options at once closes it", async () => {
    const host = document.createElement("div")
    document.body.append(host)
    const [options, setOptions] = solid.createSignal([steer, queue])
    const chosen: string[] = []
    const trigger = mount(host, options, (value) => {
      chosen.push(value)
      if (value === "queue") setOptions([steer])
    })
    await open(trigger)
    await choose("Queue")
    expect(chosen[0]).toBe("queue")
    expect(options()).toEqual([steer])
    expect(trigger.getAttribute("aria-expanded")).toBe("false")
  })
})
