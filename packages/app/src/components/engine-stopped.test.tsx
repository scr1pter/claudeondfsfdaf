import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { JSX } from "solid-js"
import type { EngineStoppedGate } from "./engine-stopped"

// The gate around the app on happy-dom: the real component, compiled with the installed Solid preset as the settings
// pages' tests do, against a platform that reports the engine stopping. Only the contexts, the button, the logo and the
// launch screen's hand-off are replaced. This is not browser acceptance.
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

const BUILTIN = { type: "sidecar", variant: "base", http: { url: "http://127.0.0.1:4096" } }
const REMOTE = { type: "http", http: { url: "https://build-box.example.com" } }
const contexts: { platform: object; server: object } = { platform: {}, server: {} }
const yielded: string[] = []
let Gate: typeof EngineStoppedGate
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "engine stopped gate Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]components[\\/]engine-stopped\.tsx$/ }, async (args) => ({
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
  const server = await import("@/context/server")
  mock.module("@/context/server", () => ({ ...server, useServer: () => contexts.server }))
  mock.module("@/context/platform", () => ({ usePlatform: () => contexts.platform }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/features/launch/launch-yield", () => ({
    LaunchYield: (props: { reason: string }) => {
      yielded.push(props.reason)
      return null
    },
  }))
  mock.module("./native-window-chrome", () => ({ NativeWindowChrome: () => null }))
  mock.module("@vectordevai/ui/logo", () => ({ Splash: () => null }))
  mock.module("@vectordevai/ui/signature/vector-logo", () => ({ VectorLogo: () => null }))
  const button = (props: { onClick?: () => void; children?: JSX.Element }) => {
    const element = document.createElement("button")
    element.type = "button"
    element.addEventListener("click", () => props.onClick?.())
    web.insert(element, () => props.children)
    return element
  }
  mock.module("@vectordevai/ui/button", () => ({ Button: button }))
  mock.module("@vectordevai/ui/signature/recipes/button", () => ({ VxsButton: button }))
  Gate = (await import("./engine-stopped")).EngineStoppedGate
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  localStorage.removeItem("vector.signature.v1")
  yielded.length = 0
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** The gate around a stand-in app, against a desktop whose engine stops when the test says so. */
function mount(current: object) {
  const listeners = new Set<() => void>()
  const restarts: number[] = []
  contexts.server = { current }
  contexts.platform = {
    platform: "desktop",
    restart: async () => {
      restarts.push(Date.now())
    },
    onEngineExited: (cb: () => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
  }
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(Gate, {
          get children() {
            const app = document.createElement("main")
            app.textContent = "The app"
            return app
          },
        }),
      host,
    ),
  )
  return {
    host,
    restarts,
    listeners,
    stop: () => listeners.forEach((listener) => listener()),
    button: (text: string) =>
      [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === text),
  }
}

describe("the engine stopping while Vector runs", () => {
  test.each([
    ["new", "1"],
    ["old", "0"],
  ])(
    "with the built-in engine active, the app gives way to the %s design's stopped page, whose Restart restarts Vector",
    (_design, mirror) => {
      localStorage.setItem("vector.signature.v1", mirror)
      const page = mount(BUILTIN)
      expect(page.host.textContent).toContain("The app")
      page.stop()
      expect(page.host.querySelector('[role="alert"]')?.textContent).toContain("app.engine.stopped")
      expect(page.host.textContent).not.toContain("The app")
      expect(yielded).toEqual(["unreachable"])
      page.button("error.page.action.restart")!.click()
      expect(page.restarts).toHaveLength(1)
    },
  )

  test("with another server active, the app carries on", () => {
    const page = mount(REMOTE)
    page.stop()
    expect(page.host.textContent).toContain("The app")
    expect(page.host.querySelector('[role="alert"]')).toBeNull()
  })

  test("the gate stops listening once it is gone", () => {
    const page = mount(BUILTIN)
    expect(page.listeners.size).toBe(1)
    for (const cleanup of cleanups.splice(0)) cleanup()
    expect(page.listeners.size).toBe(0)
  })
})
