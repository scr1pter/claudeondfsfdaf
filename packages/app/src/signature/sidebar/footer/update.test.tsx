import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { PendingUpdate } from "@/components/updater-action"

// The real part the frame mounts, compiled with the installed Solid preset (as frame-root.test.tsx does). The shell's
// bridge is replaced by a signal, and the question before a restart by its number of agents.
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

const [pending, setPending] = solid.createSignal<PendingUpdate>()
const installs: string[] = []
const agents = { running: 0 }
const loaded: { part?: typeof import("./update") } = {}

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "sidebar update Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]sidebar[\\/]footer[\\/]update\.tsx$/ }, async (args) => ({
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
  mock.module("@/context/platform", () => ({ usePlatform: () => ({}) }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("../../data/sample", () => ({ signatureSample: () => ({}) }))
  mock.module("../../frame/frame-context", () => ({
    useFrameContext: () => ({
      t: (key: string, params: { version: string }) => `${key} ${params.version}`,
      bridge: {
        update: {
          pending,
          install: () => installs.push("install"),
          runningAgents: () => agents.running,
        },
      },
    }),
  }))
  mock.module("../../screens/dialogs/restart-dialog", () => ({
    RestartDialog: (props: { stopping: number }) => {
      const question = document.createElement("div")
      question.dataset.question = String(props.stopping)
      return question
    },
  }))
  loaded.part = await import("./update")
}

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  setPending(undefined)
  installs.length = 0
  agents.running = 0
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** The part around a sidebar that takes the three forms in turn, each of them reading the update. */
function mount() {
  const part = loaded.part!
  const [form, setForm] = solid.createSignal("expanded")
  const read: { start: () => void } = { start: () => {} }
  const root = document.createElement("div")
  document.body.append(root)
  const Form = () => {
    const update = part.useSidebarUpdate()
    read.start = update.start
    return document.createTextNode(update.pending() ? update.tip() : "")
  }
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(part.SidebarUpdate, {
          get children() {
            return solid.createMemo(() => form() && solid.createComponent(Form, {})) as never
          },
        }),
      root,
    ),
  )
  const said: string[] = []
  const status = root.querySelector('[role="status"]')!
  const observer = new MutationObserver(() => said.push(status.textContent))
  observer.observe(status, { childList: true, characterData: true, subtree: true })
  cleanups.push(() => observer.disconnect())
  return { root, setForm, said, status, press: () => read.start() }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

test("an update that becomes ready is said once, and not again when the sidebar changes its form", async () => {
  const view = mount()
  setPending({ version: "2.0.1", installing: false })
  await settle()
  for (const form of ["rail", "hidden", "expanded"]) {
    view.setForm(form)
    await settle()
  }
  expect(view.said).toEqual(["Vector 2.0.1 is ready. Restart to update."])
  expect(view.status.isConnected).toBe(true)
})

test("an update that waited before the start is not said", async () => {
  setPending({ version: "2.0.1", installing: false })
  const view = mount()
  view.setForm("rail")
  await settle()
  expect(view.said).toEqual([])
  expect(view.root.textContent).toBe("vxs.sidebar.update.tip 2.0.1")
})

test("the question before a restart stays while the sidebar changes its form", async () => {
  setPending({ version: "2.0.1", installing: false })
  agents.running = 3
  const view = mount()
  view.press()
  await settle()
  view.setForm("rail")
  await settle()
  expect(view.root.querySelector<HTMLElement>("[data-question]")?.dataset.question).toBe("3")
  expect(installs).toEqual([])
})

test("while it installs, a press does nothing", async () => {
  setPending({ version: "2.0.1", installing: true })
  const view = mount()
  view.press()
  await settle()
  expect(installs).toEqual([])
  expect(view.root.querySelector("[data-question]")).toBeNull()
  expect(view.root.textContent).toBe("vxs.sidebar.update.installingTip 2.0.1")
})
