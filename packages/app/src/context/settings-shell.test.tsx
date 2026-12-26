import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { ComponentProps } from "solid-js"

// The Signature switch in a settings.v3 that an older build wrote, read by the real SettingsProvider from the real
// storage. Solid is the browser build, and the shared context helper (the one file with JSX here) is compiled with the
// installed Solid preset, as places/outlet.test.tsx does.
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

type Platform = typeof import("./platform")
type Settings = ReturnType<typeof import("./settings").useSettings>
const loaded: { settings?: typeof import("./settings"); platform?: Platform } = {}
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "settings provider Solid DOM fixture",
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
  loaded.platform = await import("./platform")
  loaded.settings = await import("./settings")
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  localStorage.clear()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** The app's start with these settings on disk; with none given, a restart with what is there. */
function start(saved?: object): Settings {
  for (const cleanup of cleanups.splice(0)) cleanup()
  if (saved) localStorage.setItem("settings.v3", JSON.stringify(saved))
  const context: { settings?: Settings } = {}
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(loaded.platform!.PlatformProvider, {
          value: { platform: "web" } as ComponentProps<Platform["PlatformProvider"]>["value"],
          get children() {
            return solid.createComponent(loaded.settings!.SettingsProvider, {
              get children() {
                context.settings = loaded.settings!.useSettings()
                return undefined
              },
            })
          },
        }),
      document.createElement("div"),
    ),
  )
  return context.settings!
}
const saved = () => JSON.parse(localStorage.getItem("settings.v3")!) as { shell?: object }
/** What the build with this default would show for the settings now on disk. */
const shows = (byDefault: boolean) => loaded.settings!.readSignature(start().current.shell, byDefault)

// A release before the redesign has no shell group. Every build of the redesign until now wrote its default, false,
// into the file of anyone who had changed a setting; true was only ever there because a person turned it on.
const release = { general: { autoSave: false } }
const oldOff = { general: { autoSave: false }, shell: { signature: false } }
const oldOn = { general: { autoSave: false }, shell: { signature: true } }

test("without a choice the switch is at the default, and a start stores nothing that nobody chose", () => {
  expect(start(release).shell.signature()).toBe(loaded.settings!.SIGNATURE_DEFAULT)
  expect(saved()).toMatchObject({ general: { autoSave: false }, shell: {} })
  expect(saved().shell).toEqual({})
  // Another setting changed later writes the whole file again.
  start().general.setAutoSave(true)
  expect(saved()).toMatchObject({ general: { autoSave: true }, shell: {} })
  expect(saved().shell).toEqual({})
})

for (const byDefault of [false, true]) {
  describe(`with the default ${byDefault ? "on" : "off"}`, () => {
    test("nobody chose: a release's file, and the false an earlier build stored, follow the default", () => {
      for (const file of [release, oldOff]) {
        start(file)
        expect(shows(byDefault)).toBe(byDefault)
        start().resetAll()
        expect(shows(byDefault)).toBe(byDefault)
      }
    })

    test("a true from an earlier build stays on, also through Restore default settings", () => {
      start(oldOn)
      expect(shows(byDefault)).toBe(true)
      start().resetAll()
      expect(shows(byDefault)).toBe(true)
    })

    test("a choice made now is kept, on or off, whatever was stored before, also through Restore default settings", () => {
      for (const file of [release, oldOff, oldOn])
        for (const choice of [true, false]) {
          const settings = start(file)
          settings.shell.setSignature(choice)
          expect(settings.shell.signature()).toBe(choice)
          expect(shows(byDefault)).toBe(choice)
          start().resetAll()
          expect(shows(byDefault)).toBe(choice)
          expect(start().shell.signature()).toBe(choice)
          expect(start().general.autoSave()).toBe(true)
        }
    })
  })
}
