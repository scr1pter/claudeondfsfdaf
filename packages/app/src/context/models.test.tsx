import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { ModelsProvider, useModels } from "./models"

// The real provider, compiled with the installed Solid preset, over the browser's storage. Only the server's model list
// and the platform are stand-ins.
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

let Models: { ModelsProvider: typeof ModelsProvider; useModels: typeof useModels }
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "models provider Solid DOM fixture",
    setup(build) {
      build.onLoad(
        { filter: /[\\/](app[\\/]src[\\/]context[\\/]models|ui[\\/]src[\\/]context[\\/]helper)\.tsx$/ },
        async (args) => ({
          contents:
            babel.transformSync(await Bun.file(args.path).text(), {
              filename: args.path,
              babelrc: false,
              configFile: false,
              parserOpts: { plugins: ["typescript", "jsx"] },
              presets: [[compiler.resolve("babel-preset-solid"), { generate: "dom", hydratable: false }]],
            })?.code ?? "",
          loader: "ts",
        }),
      )
    },
  })
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "web" }) }))
  mock.module("@/hooks/use-providers", () => ({ useProviders: () => ({ connected: () => [] }) }))
  Models = await import("./models")
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  localStorage.clear()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** The app's shape: its own provider (Home), and a draft's provider nested below it while the draft is open. */
function mount() {
  const seen: { home?: ReturnType<typeof useModels>; draft?: ReturnType<typeof useModels> } = {}
  const [open, setOpen] = solid.createSignal(true)
  const read = (name: "home" | "draft") => () => {
    seen[name] = Models.useModels()
    return null
  }
  const provider = (children: () => unknown) =>
    solid.createComponent(Models.ModelsProvider, {
      get children() {
        return children() as never
      },
    })
  cleanups.push(
    web.render(
      () =>
        provider(() => [
          solid.createComponent(read("home"), {}),
          solid.createMemo(() => (open() ? provider(() => solid.createComponent(read("draft"), {})) : undefined)),
        ]) as never,
      document.createElement("div"),
    ),
  )
  return { home: seen.home!, draft: seen.draft!, closeDraft: () => setOpen(false) }
}

const model = (modelID: string) => ({ providerID: "scripted", modelID })

test("a model picked in a draft is the one Home uses next, and Home keeps it when it saves", async () => {
  const app = mount()
  app.draft.recent.push(model("picked"))
  app.draft.variant.set(model("picked"), "high")
  app.closeDraft()
  await Bun.sleep(0)
  expect(app.home.recent.list()).toEqual([model("picked")])
  expect(app.home.variant.get(model("picked"))).toBe("high")

  app.home.setVisibility(model("hidden"), false)
  for (const cleanup of cleanups.splice(0)) cleanup()
  const again = mount()
  await Bun.sleep(0)
  expect(again.home.recent.list()).toEqual([model("picked")])
  expect(again.draft.visible(model("hidden"))).toBe(false)
})
