import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { FreeModelsCard } from "./free-models-card"

// The card in the Help panel on happy-dom: the real component, compiled with the installed Solid preset as the settings
// pages' tests do, against a server that keeps one acceptance. Only the contexts are replaced. This is not browser
// acceptance.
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

const server = { training: false }
let Card: typeof FreeModelsCard
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "free models card Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]components[\\/]free-models-card\.tsx$/ }, async (args) => ({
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
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "web" }) }))
  mock.module("@/context/server-sdk", () => ({
    useServerSDK: () => () => ({
      client: {
        provider: {
          freeModels: {
            consent: async () => ({ data: { training: server.training } }),
            setConsent: async (input: { freeModelConsent: { training: boolean } }) => {
              server.training = input.freeModelConsent.training
              return { data: { training: server.training } }
            },
          },
        },
      },
    }),
  }))
  Card = (await import("./free-models-card")).FreeModelsCard
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

// The Help panel, and the card in it, are mounted from the app's start.
test("an acceptance given while the panel was closed shows when it opens, and can be withdrawn there", async () => {
  const [open, setOpen] = solid.createSignal(false)
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(Card, {
          get open() {
            return open()
          },
        }),
      host,
    ),
  )
  const accepted = () => host.querySelector('[data-slot="free-models-training-consent"]')
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
  await settle()
  server.training = true
  setOpen(true)
  await settle()
  expect(accepted()?.textContent).toContain("You accepted that free models")

  accepted()!.querySelector("button")!.click()
  await settle()
  expect(server.training).toBe(false)
  expect(accepted()).toBeNull()
})
