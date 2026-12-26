import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"

// The real Solid, the real router and the real Suspense of a route, compiled with the installed Solid preset (as
// places/outlet.test.tsx does). Only the settings are replaced.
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

const [on, setOn] = solid.createSignal(true)
const cleanups: (() => void)[] = []
const loaded: { router?: typeof import("@solidjs/router"); RouteStage?: typeof import("./route-stage").RouteStage } = {}

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "route stage Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /[\\/]frame[\\/]route-stage\.tsx$/ }, async (args) => ({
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
  mock.module("@/context/settings", () => ({ useSettings: () => ({ ready: () => true, shell: { signature: on } }) }))
  loaded.router = await import("@solidjs/router")
  loaded.RouteStage = (await import("./route-stage")).RouteStage
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  setOn(true)
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const answer = () => Promise.withResolvers<string>()
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

/**
 * Two pages under one Suspense without a fallback, as the shell has it (pages/layout-new.tsx). The first can start a
 * read of its own (`late`); the second reads `first` as soon as it is made and `later` once asked to.
 */
async function open(address: string) {
  const router = loaded.router!
  const reads = { late: answer(), first: answer(), later: answer() }
  const [late, setLate] = solid.createSignal(false)
  const [later, setLater] = solid.createSignal(false)
  const counts = { draft: 0, session: 0 }
  const root = document.createElement("div")
  document.body.append(root)
  const stage = (page: () => import("solid-js").JSX.Element) => () =>
    solid.createComponent(loaded.RouteStage!, {
      get children() {
        return solid.createComponent(page, {})
      },
    })
  const read = (source: () => boolean, value: Promise<string>) => {
    const [data] = solid.createResource(source, () => value)
    return solid.createMemo(() => data.latest ?? "")
  }
  const draft = () => {
    counts.draft++
    const shown = read(late, reads.late.promise)
    return [solid.createMemo(() => `draft ${shown()}`)] as unknown as import("solid-js").JSX.Element
  }
  const session = () => {
    counts.session++
    const first = read(() => true, reads.first.promise)
    const second = read(later, reads.later.promise)
    return [solid.createMemo(() => `session ${first()} ${second()}`)] as unknown as import("solid-js").JSX.Element
  }
  // One route that draws another page for another address, as a draft's repository or a session's does (app.tsx).
  const place = () => {
    const params = router.useParams<{ name: string }>()
    return solid.createComponent(solid.Show, {
      get when() {
        return params.name
      },
      keyed: true,
      children: (name: unknown) =>
        stage(() => {
          const shown = name === "one" ? read(late, reads.late.promise) : read(() => true, reads.first.promise)
          return [solid.createMemo(() => `${name} ${shown()}`)] as unknown as import("solid-js").JSX.Element
        })(),
    })
  }
  const history = router.createMemoryHistory()
  history.set({ value: address })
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
              solid.createComponent(router.Route, { path: "/draft", component: stage(draft) }),
              solid.createComponent(router.Route, { path: "/session", component: stage(session) }),
              solid.createComponent(router.Route, { path: "/place/:name", component: stage(place) }),
            ]
          },
        }),
      root,
    ),
  )
  await settle()
  return {
    reads,
    counts,
    setLate,
    setLater,
    text: () => root.textContent?.trim(),
    go: (to: string) => history.set({ value: to }),
  }
}

test("a move that begins while the page waits for a read ends on the new page", async () => {
  const page = await open("/draft")
  expect(page.text()).toBe("draft")
  page.setLate(true)
  page.go("/session")
  await settle()
  page.reads.late.resolve("late")
  await settle()
  page.reads.first.resolve("read")
  await settle()
  expect(page.text()).toBe("session read")
})

test("the old page stays until the new one has been read, and the new one is made once", async () => {
  const page = await open("/draft")
  page.go("/session")
  await settle()
  expect(page.text()).toBe("draft")
  page.reads.first.resolve("read")
  await settle()
  expect(page.text()).toBe("session read")
  page.setLater(true)
  await settle()
  page.reads.later.resolve("again")
  await settle()
  expect(page.text()).toBe("session read again")
  expect(page.counts).toEqual({ draft: 1, session: 1 })
})

test("a move inside one route, to a page of its own, ends on the new page too", async () => {
  for (const order of ["late", "new"] as const) {
    const page = await open("/place/one")
    expect(page.text()).toBe("one")
    page.setLate(true)
    page.go("/place/two")
    await settle()
    const answers = [() => page.reads.late.resolve("late"), () => page.reads.first.resolve("read")]
    for (const answer of order === "late" ? answers : answers.toReversed()) {
      answer()
      await settle()
    }
    expect(page.text()).toBe("two read")
  }
})

test("a page of the same route is shown although the old one's read never ends", async () => {
  const page = await open("/place/one")
  page.setLate(true)
  page.go("/place/two")
  await settle()
  page.reads.first.resolve("read")
  await settle()
  expect(page.text()).toBe("two read")
})

test("turning the design on or off leaves the open page as it is", async () => {
  const page = await open("/draft")
  setOn(false)
  await settle()
  setOn(true)
  await settle()
  expect(page.text()).toBe("draft")
  expect(page.counts.draft).toBe(1)
})

test("today's design keeps the one Suspense it has", async () => {
  setOn(false)
  const page = await open("/draft")
  page.go("/session")
  await settle()
  expect(page.text()).toBe("draft")
  page.reads.first.resolve("read")
  await settle()
  expect(page.text()).toBe("session read")
})
