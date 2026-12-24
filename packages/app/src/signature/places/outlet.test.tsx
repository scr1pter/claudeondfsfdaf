import { afterAll, afterEach, beforeAll, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"

// The real outlet and the real router on happy-dom, compiled with the installed Solid preset (as memory-backup.test.tsx
// does). Only the settings, the words and the file registry (import.meta.glob, which Bun does not have) are replaced.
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

const [ready, setReady] = solid.createSignal(false)
const [on, setOn] = solid.createSignal(true)
const cleanups: (() => void)[] = []
/** What the place asks of the frame. */
const asked: string[] = []
const frame = { trigger: (command: string) => asked.push(command), navigate: (href: string) => asked.push(href) }
const follows = { on: false }
const loaded: {
  router?: typeof import("@solidjs/router")
  PlaceOutlet?: typeof import("./outlet").PlaceOutlet
  VxsRouteHeader?: typeof import("@vectordevai/ui/signature/recipes/route-header").VxsRouteHeader
  createLeave?: typeof import("./leave").createLeave
  createPlaceClose?: typeof import("../screens/connections/close-place").createPlaceClose
  createClose?: typeof import("../screens/automations/close").createClose
  /** The app's own history, which Back goes through. */
  history?: typeof import("../sidebar/top/history")
} = {}

beforeAll(async () => {
  Bun.plugin({
    name: "place outlet Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/](?:places[\\/]outlet|recipes[\\/]route-header)\.tsx$/ }, async (args) => ({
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
  mock.module("@/context/settings", () => ({ useSettings: () => ({ ready, shell: { signature: on } }) }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@vectordevai/ui/signature/icon", () => ({ VxsIcon: () => null }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({}) }))
  mock.module("../frame/stores", () => ({ useShellSidebar: () => ({ mode: () => "expanded" }) }))
  mock.module("./part-boundary", () => ({ PartBoundary: (props: { children: unknown }) => props.children }))
  mock.module("../header/live-popover", () => ({ LivePill: () => null }))
  mock.module("../frame/frame-context", () => ({ useFrameContext: () => frame }))
  mock.module("../registry/load.glob", () => ({
    places: new Map([
      ["example", { id: "example", header: "none", component: (props: { rest: string }) => `example ${props.rest}` }],
      ["closing", { id: "closing", header: "none", component: Closing }],
      ["automated", { id: "automated", header: "none", component: Automated }],
      ["connected", { id: "connected", header: "none", component: Connected }],
    ]),
  }))
  loaded.router = await import("@solidjs/router")
  loaded.PlaceOutlet = (await import("./outlet")).PlaceOutlet
  loaded.VxsRouteHeader = (await import("@vectordevai/ui/signature/recipes/route-header")).VxsRouteHeader
  loaded.createLeave = (await import("./leave")).createLeave
  loaded.createPlaceClose = (await import("../screens/connections/close-place")).createPlaceClose
  loaded.createClose = (await import("../screens/automations/close")).createClose
  loaded.history = await import("../sidebar/top/history")
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  asked.splice(0)
  document.body.replaceChildren()
  setReady(false)
  setOn(true)
  follows.on = false
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** The router's own way to go somewhere, and the page that is drawn only once the test says so. */
const route: { navigate?: (path: string) => void; arrive?: () => void; close?: () => void } = {}
function Slow() {
  const [chat] = solid.createResource(() => new Promise<string>((resolve) => (route.arrive = () => resolve("slow"))))
  return solid.createComponent(solid.Show, {
    get when() {
      return chat()
    },
    keyed: true,
    children: "slow",
  })
}

/** A place with a header of its own, as Settings and Vectorscope have it. */
function Closing() {
  route.navigate = loaded.router!.useNavigate()
  const leave = loaded.createLeave!(frame, "closing")
  return solid.createComponent(loaded.VxsRouteHeader!, { title: "Closing", closeLabel: "Close", onClose: leave.run })
}

/** A place that closes as Connections does. */
function Connected() {
  const location = loaded.router!.useLocation()
  loaded.createPlaceClose!(
    { ...frame, pathname: () => location.pathname } as unknown as Parameters<
      typeof loaded.createPlaceClose & object
    >[0],
    "connected",
  )
  // The frame follows the address too, and its effect can come after the one of the place.
  if (follows.on) solid.createEffect(() => loaded.history!.followHistory(location.pathname))
  return "Connected"
}

/** A place that closes as Automations does: it says what its screen is told. */
function Automated() {
  route.navigate = loaded.router!.useNavigate()
  const close = loaded.createClose!(frame as unknown as Parameters<typeof loaded.createClose & object>[0])
  route.close = close.run
  return solid.createMemo(() => `${close.hidden() ? "hidden" : "shown"} ${close.leaving() ? "leaving" : "in use"}`)
}

/** The app opened at an address, as a reload or a link does it. */
function open(address: string) {
  const router = loaded.router!
  const history = router.createMemoryHistory()
  history.set({ value: address })
  const root = document.createElement("div")
  document.body.append(root)
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(router.MemoryRouter, {
          history,
          root: (props) =>
            solid.createComponent(solid.Suspense, {
              get children() {
                return props.children
              },
            }),
          get children() {
            return [
              solid.createComponent(router.Route, { path: "/slow", component: Slow }),
              solid.createComponent(router.Route, { path: "/", component: () => "home" }),
              solid.createComponent(router.Route, { path: "/place/:id/*rest", component: loaded.PlaceOutlet }),
            ]
          },
        }),
      root,
    ),
  )
  return { path: () => history.get(), text: () => root.textContent, go: (path: string) => history.set({ value: path }) }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

test("a place opened by its address waits for the settings and then shows", async () => {
  const app = open("/place/example/one/two")
  await settle()
  expect([app.path(), app.text()]).toEqual(["/place/example/one/two", ""])
  setReady(true)
  await settle()
  expect([app.path(), app.text()]).toEqual(["/place/example/one/two", "example one/two"])
})

test("an unknown place goes Home, but not before the settings have loaded", async () => {
  const app = open("/place/nowhere")
  await settle()
  expect(app.path()).toBe("/place/nowhere")
  setReady(true)
  await settle()
  expect([app.path(), app.text()]).toEqual(["/", "home"])
})

test("with the switch off a place goes Home", async () => {
  setOn(false)
  const app = open("/place/example")
  setReady(true)
  await settle()
  expect([app.path(), app.text()]).toEqual(["/", "home"])
})

const escape = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))

test("opened by its address, Escape goes Home, and gives the focus back once the place is gone", async () => {
  setReady(true)
  // The first test that uses the history: nothing is in it yet.
  expect(loaded.history!.historyPath()).toBeUndefined()
  document.body.innerHTML = "<button>Opened it</button>"
  const opener = document.querySelector("button")!
  opener.focus()
  const app = open("/place/closing")
  await settle()
  opener.blur()
  escape()
  expect(asked).toEqual(["/"])
  app.go("/")
  await new Promise((resolve) => setTimeout(resolve, 80))
  expect(document.activeElement).toBe(opener)
})

test("Escape presses Close, which leaves once however often it is pressed, past all of the place's pages", async () => {
  setReady(true)
  for (const path of ["/session", "/place/closing/one", "/place/closing/two"]) loaded.history!.followHistory(path)
  const app = open("/place/closing/two")
  await settle()
  escape()
  // Both pages of the place at once, before either could land: what follows the address then sees one way back.
  expect(asked).toEqual(["common.goBack", "common.goBack"])
  expect(loaded.history!.historyPath()).toBe("/session")
  escape()
  await settle()
  escape()
  app.go("/")
  await settle()
  escape()
  expect(asked).toEqual(["common.goBack", "common.goBack"])
})

// The first takes all its steps at once, so only the session arrives. The second goes page by page.
for (const [place, arrives] of [
  ["closing", "/session"],
  ["connected", "/place/connected/one"],
] as const)
  test(`Close never counts a page it goes back past as a new one: ${place}`, async () => {
    setReady(true)
    while (loaded.history!.canBack()) loaded.history!.historyBack(() => {})
    asked.splice(0)
    for (const path of ["/session", `/place/${place}/one`, `/place/${place}/two`]) loaded.history!.followHistory(path)
    follows.on = true
    const app = open(`/place/${place}/two`)
    await settle()
    escape()
    app.go(arrives)
    await settle()
    expect(asked).toEqual(["common.goBack", "common.goBack"])
    expect(loaded.history!.historyPath()).toBe("/session")
  })

test("a page of the place that is asked for on the way out stays, and can be closed again", async () => {
  setReady(true)
  for (const path of ["/session", "/place/closing/one"]) loaded.history!.followHistory(path)
  const app = open("/place/closing/one")
  await settle()
  escape()
  expect(asked).toEqual(["common.goBack"])
  app.go("/place/closing/two")
  loaded.history!.followHistory("/place/closing/two")
  // Longer than a step back is waited for.
  await new Promise((resolve) => setTimeout(resolve, 700))
  expect([app.path(), ...asked]).toEqual(["/place/closing/two", "common.goBack"])
  escape()
  expect(asked).toEqual(["common.goBack", "common.goBack"])
  expect(loaded.history!.historyPath()).toBe("/session")
})

test("while another page is on its way, Escape does not take a step back in its place", async () => {
  setReady(true)
  for (const path of ["/session", "/place/closing"]) loaded.history!.followHistory(path)
  const app = open("/place/closing")
  await settle()
  route.navigate!("/slow")
  await settle()
  expect(app.path()).toBe("/place/closing")
  escape()
  // Longer than a step back is waited for.
  await new Promise((resolve) => setTimeout(resolve, 700))
  expect([app.path(), ...asked]).toEqual(["/place/closing"])
  route.arrive!()
  await settle()
  expect([app.path(), app.text(), ...asked]).toEqual(["/slow", "slow"])
})

test("Automations stands again, with nothing to write in, while the page Close goes back to is slow", async () => {
  setReady(true)
  for (const path of ["/slow", "/place/automated"]) loaded.history!.followHistory(path)
  const app = open("/place/automated")
  await settle()
  expect(app.text()).toBe("shown in use")
  route.close!()
  expect(asked).toEqual(["common.goBack"])
  // The step itself, as the titlebar takes it.
  route.navigate!("/slow")
  await settle()
  expect([app.path(), app.text()]).toEqual(["/place/automated", "hidden leaving"])
  await new Promise((resolve) => setTimeout(resolve, 600))
  expect([app.path(), app.text()]).toEqual(["/place/automated", "shown leaving"])
  // Pressed again meanwhile, it takes no second step.
  route.close!()
  route.arrive!()
  await settle()
  expect([app.path(), app.text(), ...asked]).toEqual(["/slow", "slow", "common.goBack"])
})

test("a Close of Automations that goes nowhere ends at Home", async () => {
  setReady(true)
  for (const path of ["/session", "/place/automated"]) loaded.history!.followHistory(path)
  open("/place/automated")
  await settle()
  route.close!()
  await new Promise((resolve) => setTimeout(resolve, 600))
  expect(asked).toEqual(["common.goBack", "/"])
})
