import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { LocalAddedServer, LocalRecommendation, LocalServer } from "@vectordevai/sdk/v2/client"
import type { JSX } from "solid-js"
import type { DialogLocalSetup } from "./setup-wizard"
import type { LocalStatusReader } from "./use-local"

// Bun does not run Vite's Solid JSX transform, so the real wizard and the Add server flow it calls (useLocalChange) are
// compiled with the installed preset, as the share dialog's test does. Only the dialog frame, the button, toasts and
// the app's status reader are replaced; the engine is a recording fake whose memory read the test releases.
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

let Setup: typeof DialogLocalSetup
const cleanups: (() => void)[] = []
// The stand-in button's handlers by data-action, so a test can call one past a disabled button, as a click that lands
// before the button re-renders would.
const handlers = new Map<string, () => void>()

beforeAll(async () => {
  Bun.plugin({
    name: "setup wizard Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:setup-wizard|allow-dialog)\.tsx$/ }, async (args) => ({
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
  const frame = (props: { children?: JSX.Element }) => {
    const element = document.createElement("div")
    web.insert(element, () => props.children)
    return element
  }
  mock.module("@vectordevai/ui/context/dialog", () => ({
    useDialog: () => ({ push: () => undefined, show: () => undefined, close: () => undefined }),
  }))
  mock.module("@vectordevai/ui/v2/dialog-v2", () => ({
    DialogV2: frame,
    DialogHeader: frame,
    DialogBody: frame,
    DialogFooter: frame,
    DialogTitleGroup: () => null,
  }))
  // Kobalte's button is not part of the add flow under test: a plain button with the same props stands in.
  mock.module("@vectordevai/ui/v2/button-v2", () => ({
    ButtonV2: (props: { children?: JSX.Element; disabled?: boolean; onClick?: () => void; "data-action"?: string }) => {
      const button = document.createElement("button")
      if (props["data-action"]) button.dataset.action = props["data-action"]
      if (props["data-action"]) handlers.set(props["data-action"], () => props.onClick?.())
      button.addEventListener("click", () => props.onClick?.())
      solid.createRenderEffect(() => (button.disabled = props.disabled === true))
      web.insert(button, () => props.children)
      return button
    },
  }))
  mock.module("@/utils/toast", () => ({ showToast: () => undefined }))
  mock.module("./local.css", () => ({}))
  mock.module("./use-local", () => ({ useLocalStatus: () => undefined }))
  Setup = (await import("./setup-wizard")).DialogLocalSetup
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const server: LocalServer = {
  kind: "ollama",
  name: "Ollama",
  origin: "http://127.0.0.1:11434",
  baseURL: "http://127.0.0.1:11434/v1",
  class: "this-computer",
  encrypted: false,
  models: [{ id: "qwen3:8b", context: 32_768, tools: true }],
  pin: { kind: "ollama" },
}

const settle = async (until: () => boolean) => {
  for (const _ of Array.from({ length: 50 })) {
    if (until()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error("The wizard did not get there")
}

test("Add stays busy while this computer's memory is read, so a second click adds nothing again", async () => {
  const adds: string[] = []
  const memory = Promise.withResolvers<{ data: LocalRecommendation }>()
  const added: LocalAddedServer = {
    provider: "ollama",
    models: ["qwen3:8b"],
    server,
    status: {} as LocalAddedServer["status"],
  }
  // The engine: Find servers finds Ollama on this computer, Add server lists it, and the memory read waits.
  const client = {
    local: {
      detect: async () => ({ data: [server] }),
      recommend: () => memory.promise,
      servers: {
        add: async (input: { url: string }) => {
          adds.push(input.url)
          return { data: added }
        },
      },
    },
  }
  const reader = {
    client: () => client,
    status: () => undefined,
    set: () => undefined,
    remote: () => undefined,
  } as unknown as LocalStatusReader
  const root = document.createElement("div")
  document.body.append(root)
  cleanups.push(web.render(() => solid.createComponent(Setup, { reader }), root))
  const button = () => root.querySelector<HTMLButtonElement>('[data-action="local-setup-add"]')

  await settle(() => button()?.disabled === false)
  button()!.click()
  await settle(() => adds.length === 1)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(button()?.disabled).toBe(true)
  expect(button()?.textContent).toBe("Adding…")
  // A disabled button takes no click, so its handler is called directly: add() itself must refuse while it is busy.
  handlers.get("local-setup-add")!()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(adds).toEqual([server.baseURL])

  memory.resolve({
    data: {
      hardware: { summary: "32 GB", kind: "unified", total: 32, usable: 24 },
      tier: "medium",
      summary: "",
      label: "",
      date: "",
      roles: {},
      alternatives: [],
    },
  })
  await settle(() => root.querySelector('[aria-label="Models"]') !== null)
  expect(adds).toEqual([server.baseURL])
  expect(root.querySelector('[data-model="qwen3:8b"]')).not.toBeNull()
})
