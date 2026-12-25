import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"

// The real frame, compiled with the installed Solid preset (as route-stage.test.tsx does). Each of its parts is
// replaced by its own name.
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

const loaded: { Frame?: typeof import("./frame-root").SignatureFrame } = {}
const part = (name: string) => () => document.createTextNode(`${name} `)

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "frame Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]frame[\\/]frame-root\.tsx$/ }, async (args) => ({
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
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/context/settings", () => ({ useSettings: () => ({ current: { keybinds: {} } }) }))
  mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => ({ active: undefined }) }))
  mock.module("@vectordevai/ui/signature/recipes/toast", () => ({
    VxsToastRegion: part("toasts"),
    forgetToastFocus: () => {},
  }))
  mock.module("../registry/load.glob", () => ({
    commands: { options: () => [], overrides: () => [] },
    places: { match: () => undefined },
  }))
  mock.module("@solidjs/router", () => ({ useLocation: () => ({ pathname: "/" }) }))
  mock.module("../sidebar/footer/update", () => ({
    SidebarUpdate: (props: { children: unknown }) => props.children,
  }))
  mock.module("../sidebar/sidebar", () => ({ SignatureSidebar: part("sidebar") }))
  mock.module("./feeds", () => ({ SignatureFeeds: part("feeds") }))
  mock.module("./session-tabs", () => ({ SessionTabs: part("tabs") }))
  mock.module("./hidden-chrome", () => ({ HiddenSidebarChrome: part("chrome") }))
  mock.module("./overlays", () => ({ SignatureOverlays: part("overlays") }))
  mock.module("./frame-context", () => ({ useFrameContext: () => ({}) }))
  mock.module("./stores", () => ({ useShellSidebar: () => ({ mode: () => "rail", column: () => 52 }) }))
  mock.module("./window-material", () => ({ useWindowMaterialAttribute: () => {} }))
  const command = await import("@/context/command")
  mock.module("@/context/command", () => ({ ...command, useCommand: () => ({ register: () => {} }) }))
  loaded.Frame = (await import("./frame-root")).SignatureFrame
}

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  delete document.documentElement.dataset.vxsSurface
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

function parts(surface?: "chat" | "browser") {
  if (surface) document.documentElement.dataset.vxsSurface = surface
  const root = document.createElement("div")
  document.body.append(root)
  cleanups.push(web.render(() => solid.createComponent(loaded.Frame!, {}), root))
  return root.textContent.trim().split(" ")
}

test("the main window has the sidebar, its buttons and the session tabs", () => {
  expect(parts()).toEqual(["sidebar", "chrome", "overlays", "feeds", "tabs", "toasts"])
})

test("a copy of the app has no sidebar, which would read every repository and lead its keys to other sessions", () => {
  expect(parts("chat")).toEqual(["overlays", "feeds", "toasts"])
  expect(parts("browser")).toEqual(["overlays", "feeds", "toasts"])
})
