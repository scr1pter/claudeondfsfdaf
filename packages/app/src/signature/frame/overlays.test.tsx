import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"

// The real component and the real Solid, compiled with the installed Solid preset (as route-stage.test.tsx does). Only
// the overlays there are and the server are replaced.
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

const [server, setServer] = solid.createSignal("this computer")
const frames: (() => void)[] = []
const loaded: { overlays?: typeof import("./overlays") } = {}
const closed: string[] = []

const question = (props: { name: string }) => {
  solid.onCleanup(() => closed.push(props.name))
  const element = document.createElement("p")
  element.textContent = props.name
  return element
}

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "overlays Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]frame[\\/]overlays\.tsx$/ }, async (args) => ({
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
  const { createOverlayRegistry, defineOverlay } = await import("../registry/overlays")
  mock.module("../registry/load.glob", () => ({
    overlays: createOverlayRegistry([defineOverlay({ id: "question", component: question })]),
  }))
  mock.module("../screens/browser/control-store", () => ({ surface: () => undefined }))
  mock.module("@/context/server", () => ({
    useServer: () => ({
      get key() {
        return server()
      },
    }),
  }))
  loaded.overlays = await import("./overlays")
}

afterEach(() => {
  for (const leave of frames.splice(0)) leave()
  loaded.overlays!.closeSignatureOverlay("question")
  document.body.replaceChildren()
  closed.length = 0
  setServer("this computer")
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** Draws the frame's overlays; what it gives back takes the frame away. */
function frame() {
  const leave = web.render(() => loaded.overlays!.SignatureOverlays(), document.body)
  frames.push(leave)
  return leave
}

test("an open overlay does not come back with the frame", () => {
  const leave = frame()
  loaded.overlays!.openSignatureOverlay("question", { name: "Stop the work?" })
  expect(document.body.textContent).toBe("Stop the work?")

  // The switch is turned off, or another server is picked on the screen of one that does not answer.
  leave()
  expect(closed).toEqual(["Stop the work?"])
  expect(loaded.overlays!.openSignatureOverlays()).toEqual([])
  frame()
  expect(document.body.textContent).toBe("")
})

test("an open overlay goes with the server it was opened on", () => {
  frame()
  loaded.overlays!.openSignatureOverlay("question", { name: "Stop the work?" })
  setServer("build-box")
  expect(closed).toEqual(["Stop the work?"])
  expect(document.body.textContent).toBe("")

  loaded.overlays!.openSignatureOverlay("question", { name: "Another one" })
  expect(document.body.textContent).toBe("Another one")
})
