import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { ImportSigninsAPI } from "@/features/browser-agent/import-signins"

// The real row and its dialog over a desktop that refuses a second import while one runs, as cookie-import does. Bun
// does not run Vite's Solid JSX transform, so they are compiled with the same installed preset; the app's contexts
// (language, frame, running work) are stand-ins.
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

const nothing = () => undefined
const work = { commands: 0 }
const asked: { onConfirm: () => void }[] = []
mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
mock.module("../../frame/frame-context", () => ({ useFrameContext: () => ({ t: (key: string) => key }) }))
mock.module("@/components/settings-v2/use-running-work", () => ({
  useRunningWork: () => ({ currentWork: async () => ({ commands: work.commands }) }),
}))
mock.module("../../settings/pages/stop-work", () => ({
  useStopWorkQuestion: () => ({ ask: (question: { onConfirm: () => void }) => asked.push(question), dialog: nothing }),
}))
mock.module("../../settings/search-index", () => ({ settingsRest: nothing }))

const desktop = { imports: 0, answer: nothing as () => void }
const loaded = { ImportSignins: undefined as unknown as typeof import("./import-signins").ImportSignins }
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "import sign-ins Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /packages[\\/](app|ui)[\\/]src[\\/].*\.tsx$/ }, async (args) => ({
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
  window.api = {
    importSignins: {
      supported: true,
      imported: async () => ({ ok: true, sites: [] }),
      listProfiles: async () => ({ ok: true, profiles: [{ id: "Default", name: "Home" }] }),
      listSites: async () => ({ ok: true, sites: [{ site: "github.com", cookies: 1, mayAskAgain: false }] }),
      removeImported: async () => ({ ok: true, removed: 0 }),
      importSites: ({ sites }) => {
        desktop.imports++
        if (desktop.imports > 1) return Promise.resolve({ ok: false, reason: "busy" })
        return new Promise((resolve) => {
          desktop.answer = () => resolve({ ok: true, sites: sites.map((site) => ({ site, ok: true })) })
        })
      },
    } satisfies ImportSigninsAPI,
  } as unknown as typeof window.api
  loaded.ImportSignins = (await import("./import-signins")).ImportSignins
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  asked.length = 0
  desktop.imports = 0
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const button = (words: string) =>
  [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === words)!
const picked = async () => {
  const root = document.body.appendChild(document.createElement("div"))
  cleanups.push(web.render(() => loaded.ImportSignins(), root))
  button("vxs.browser.import.open").click()
  await Bun.sleep(20)
  document.querySelector<HTMLInputElement>('[data-part="site"] input')!.click()
  await Bun.sleep(0)
}

test("a second press on Import while Vector looks what is running starts nothing more", async () => {
  work.commands = 0
  await picked()
  const run = button("vxs.browser.import.run")
  run.click()
  run.click()
  await Bun.sleep(20)
  expect(desktop.imports).toBe(1)
  expect(document.body.textContent).not.toContain("vxs.browser.import.stopped")
  desktop.answer()
  await Bun.sleep(20)
  expect(button("vxs.browser.import.finish")).toBeDefined()
})

test("a second press asks no second time what may stop", async () => {
  work.commands = 1
  await picked()
  const run = button("vxs.browser.import.run")
  run.click()
  run.click()
  await Bun.sleep(20)
  expect(asked).toHaveLength(1)
  // Cancelled, it can be asked again.
  run.click()
  await Bun.sleep(20)
  expect(asked).toHaveLength(2)
})
