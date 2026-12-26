import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { ComponentProps } from "solid-js"
import { LEGACY_WIDTH_KEY, SIDEBAR_STORAGE_KEY } from "./sidebar-store"

// The frame's real stores under the real settings and the real storage. Solid is the browser build, and the shared
// context helper (the one file with JSX here) is compiled with the installed Solid preset, as places/outlet.test.tsx
// does.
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

type Platform = typeof import("@/context/platform")
type App = {
  settings: ReturnType<typeof import("@/context/settings").useSettings>
  sidebar: ReturnType<typeof import("./stores").useShellSidebar>
}
const loaded: {
  settings?: typeof import("@/context/settings")
  platform?: Platform
  stores?: typeof import("./stores")
} = {}
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "frame stores Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]ui[\\/]src[\\/]context[\\/].*\.tsx$/ }, async (args) => ({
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
  loaded.platform = await import("@/context/platform")
  loaded.settings = await import("@/context/settings")
  loaded.stores = await import("./stores")
}
const stop = () => {
  for (const cleanup of cleanups.splice(0)) cleanup()
}
const resize = (width: number) => {
  window.innerWidth = width
  window.dispatchEvent(new Event("resize"))
}
afterEach(() => {
  stop()
  localStorage.clear()
  resize(1360)
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** A start of the app, until its settings are read: the stores mounted as app.tsx does, and a reader of the sidebar. */
async function start() {
  stop()
  const app: Partial<App> = {}
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(loaded.platform!.PlatformProvider, {
          value: { platform: "web" } as ComponentProps<Platform["PlatformProvider"]>["value"],
          get children() {
            return solid.createComponent(loaded.settings!.SettingsProvider, {
              get children() {
                return [
                  solid.createComponent(loaded.stores!.SignatureStores, {}),
                  solid.createComponent(() => {
                    app.settings = loaded.settings!.useSettings()
                    app.sidebar = loaded.stores!.useShellSidebar()
                    return undefined
                  }, {}),
                ]
              },
            })
          },
        }),
      document.createElement("div"),
    ),
  )
  while (!app.settings!.ready()) await Bun.sleep(1)
  return app as App
}
const saved = () => JSON.parse(localStorage.getItem(SIDEBAR_STORAGE_KEY) ?? "{}") as Record<string, unknown>

test("the old sidebar's width is carried over when the redesign is switched on, not at a start with it off", async () => {
  localStorage.setItem("settings.v3", JSON.stringify({ shell: { signatureChoice: false } }))
  localStorage.setItem(LEGACY_WIDTH_KEY, "320")
  await start()
  // Later the person drags today's sidebar, then switches the redesign on.
  localStorage.setItem(LEGACY_WIDTH_KEY, "420")
  const app = await start()
  expect(saved().carried).not.toBe(true)
  app.settings.shell.setSignature(true)
  expect(app.sidebar.width()).toBe(420)
  // Once: a width chosen in the redesign is not overwritten by the old one.
  app.sidebar.setWidth(300)
  localStorage.setItem(LEGACY_WIDTH_KEY, "440")
  expect((await start()).sidebar.width()).toBe(300)
})

test("the width an earlier build started at is not taken for a chosen one", async () => {
  const started = async (stored: object, legacy = "320") => {
    localStorage.clear()
    localStorage.setItem("settings.v3", JSON.stringify({ shell: { signatureChoice: true } }))
    localStorage.setItem(LEGACY_WIDTH_KEY, legacy)
    localStorage.setItem(SIDEBAR_STORAGE_KEY, JSON.stringify({ mode: "expanded", collapsed: "hidden", ...stored }))
    return (await start()).sidebar.width()
  }
  expect(await started({ width: 383, carried: true })).toBe(300)
  expect(await started({ width: 264 })).toBe(300)
  expect(await started({ width: 340, carried: true })).toBe(340)
  // The same width dragged in today's design, or chosen since, is the person's own.
  expect(await started({ width: 383, carried: true }, "383")).toBe(383)
  expect(await started({ width: 383, carried: true, start: 300 })).toBe(383)
})

test("a narrow window draws less than what is stored, and only a choice made in it is stored", async () => {
  const app = await start()
  app.settings.shell.setSignature(true)
  const drawn = () => [app.sidebar.mode(), app.sidebar.column()]
  app.sidebar.setWidth(440)
  resize(800)
  expect(drawn()).toEqual(["expanded", 380])
  // A drag that ends on what showed, and one that does not.
  app.sidebar.settle({ mode: "expanded", width: 380 })
  expect(saved()).toMatchObject({ mode: "expanded", width: 440 })
  app.sidebar.settle({ mode: "expanded", width: 300 })
  expect(saved()).toMatchObject({ mode: "expanded", width: 300 })

  resize(600)
  expect(drawn()).toEqual(["rail", 52])
  app.sidebar.settle({ mode: "rail" })
  expect(saved()).toMatchObject({ mode: "expanded", width: 300, collapsed: "hidden" })
  // The rail stands in for the full sidebar, so the toggle opens that one, for as long as the window is narrow.
  app.sidebar.toggle()
  expect(drawn()).toEqual(["expanded", 228])
  resize(1360)
  expect(drawn()).toEqual(["expanded", 300])
  resize(600)
  expect(drawn()).toEqual(["rail", 52])

  // Hidden is hidden in any window.
  app.sidebar.setMode("hidden")
  expect(drawn()).toEqual(["hidden", 0])
  app.sidebar.toggle()
  expect(drawn()).toEqual(["expanded", 228])
  app.sidebar.toggle()
  expect(drawn()).toEqual(["hidden", 0])
  expect(saved()).toMatchObject({ mode: "hidden", width: 300, collapsed: "hidden" })
})
