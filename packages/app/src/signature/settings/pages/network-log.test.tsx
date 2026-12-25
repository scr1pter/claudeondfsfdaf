import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { EgressEvent, ZdrStatus } from "@vectordevai/sdk/v2/client"
import type { Component } from "solid-js"

// The network log of the new look, opened from Vector Local and from Zero data retention: the real dialog and the real
// page, compiled with the installed Solid preset as the share dialog's test does. The engine and the app's contexts
// answer from what the test holds.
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

const event = (index: number): EgressEvent => ({
  id: `ege_${index}`,
  time: Date.UTC(2026, 11, 1, 9, 0, index),
  source: "provider",
  purpose: "inference",
  class: "internet",
  origin: "https://api.example.com",
  method: "POST",
  decision: "allow",
  rule: "local-off",
  reason: "Ready for zero data retention",
  session_id: `ses_${index}`,
  carried: { personal: 0, documents: 0, repository: 0 },
  settings: ["zdr"],
})

const engine = { events: [] as EgressEvent[], asked: [] as unknown[], opened: [] as string[] }
const client = {
  local: {
    egress: {
      list: async (query: unknown) => {
        engine.asked.push(query)
        return { data: engine.events, response: { status: 200 } }
      },
    },
  },
}
const zdr = { status: undefined as unknown as ZdrStatus }
const cleanups: (() => void)[] = []

beforeAll(() => {
  Bun.plugin({
    name: "network log Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:app|ui)[\\/]src[\\/].*(?<!\.test)\.tsx$/ }, async (args) => ({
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
  const t = (key: string) => key
  const sync = {
    data: { provider: { all: new Map() } },
    capabilities: () => ({ zeroDataRetention: true }),
    session: { peek: (id: string) => (id === "ses_1" ? { id, title: "Fix the login" } : undefined) },
    // Opening a repository's store that is not open drops the one that was used least.
    child: (directory: string) => {
      engine.opened.push(directory)
      return [{ session: [{ id: "ses_1", title: "Fix the login" }] }]
    },
  }
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t }) }))
  mock.module("@/context/layout", () => ({
    useLayout: () => ({
      projects: { list: () => Array.from({ length: 40 }, (_, index) => ({ worktree: `/repositories/${index}` })) },
    }),
  }))
  mock.module("@/context/server-sync", () => ({
    useServerSync: () => () => sync,
    useOptionalServerSync: () => () => sync,
  }))
  mock.module("@/features/zdr/use-zdr", () => ({
    useZdrStatus: () => ({
      status: () => zdr.status,
      client: () => client,
      guest: () => false,
      loading: () => false,
      settled: () => true,
      failure: () => undefined,
      refresh() {},
      set() {},
    }),
    zdrChange: async () => ({}),
  }))
  mock.module("../../frame/frame-context", () => ({
    useFrameContext: () => ({ t, overlays: { open() {}, close() {} } }),
  }))
  // Both find their files with Vite.
  mock.module("../../registry/settings-pages", () => ({ defineSettingsPage: (page: object) => page }))
  mock.module("../../overlays/zdr-confirm.overlay", () => ({
    askZdr: async () => false,
    rememberFocus: () => () => {},
  }))
  mock.module("../search-index", () => ({ settingsEntry: () => ({}) }))
})
beforeEach(() => {
  engine.events = [event(1), event(2), event(3)]
  engine.asked = []
  engine.opened = []
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

function show<T extends object>(component: Component<T>, props: T) {
  const root = document.createElement("div")
  document.body.append(root)
  cleanups.push(web.render(() => solid.createComponent(component, props as never), root))
  return root
}
const log = () => document.querySelector('[role="table"]')
async function until(done: () => boolean) {
  for (let attempt = 0; attempt < 400 && !done(); attempt++) await new Promise((resolve) => setTimeout(resolve, 2))
  expect(done()).toBe(true)
}

test("a row names its session without opening a repository", async () => {
  const { NetworkLogDialog } = await import("./local-dialogs")
  show(NetworkLogDialog, { client, sources: [], retainDays: 30, onClose() {} } as never)
  await until(() => !!log())
  const sessions = [...document.querySelectorAll('[role="cell"][data-part="session"]')].map((cell) => cell.textContent)
  expect(sessions.map((text) => text!.trim())).toContain("Fix the login")
  expect(engine.opened).toEqual([])
})

test("a model call says what it was for", async () => {
  const { NetworkLogDialog } = await import("./local-dialogs")
  engine.events = [
    { ...event(1), agent: "build" },
    { ...event(2), agent: "title" },
  ]
  show(NetworkLogDialog, { client, retainDays: 30, view: "zdr", onClose() {} } as never)
  await until(() => !!log())
  const calls = [...document.querySelectorAll('[role="cell"][data-part="what"] small')].map((line) => line.textContent)
  expect(calls).toEqual(["Conversation title", "Agent: build"])
})

test("once both settings wrote to the log, it can be narrowed to what one of them decided", async () => {
  const { NetworkLogDialog } = await import("./local-dialogs")
  const by = () =>
    [...document.querySelectorAll('[role="group"][aria-label="vxs.settings.local.log.setting"] button')].map(
      (button) => button as HTMLButtonElement,
    )
  show(NetworkLogDialog, { client, retainDays: 30, view: "zdr", onClose() {} } as never)
  await until(() => !!log())
  expect(by()).toEqual([])
  for (const cleanup of cleanups.splice(0)) cleanup()

  engine.events = [event(1), { ...event(2), settings: ["local"], rule: "listed" }]
  show(NetworkLogDialog, { client, retainDays: 30, view: "zdr", onClose() {} } as never)
  await until(() => by().length === 3)
  const rows = () => document.querySelectorAll('[role="row"][data-decision]').length
  expect(rows()).toBe(2)
  by()[1]!.click()
  await until(() => rows() === 1)
  by()[0]!.click()
  await until(() => rows() === 2)
})

test("Zero data retention opens the log it keeps, with what it kept from before this Vector started", async () => {
  const page = (await import("./zdr.page")).default as unknown as { component: Component }
  const status = { enabled: true, web: false, models: [], held: [], problems: [], unreadable: [], legacy: [] }
  zdr.status = { ...status, log: { retain_days: 14, problem: "The log could not be written." } } as never
  const root = show(page.component, {})
  await until(() => !!root.querySelector('[data-action="settings-zdr-open-log"]'))
  expect(root.textContent).toContain("14 days")
  expect(root.textContent).toContain("The log could not be written.")
  root.querySelector<HTMLButtonElement>('[data-action="settings-zdr-open-log"]')!.click()
  await until(() => !!log())
  expect(engine.asked[0]).toEqual({ kept: true })
})

test("an engine that keeps no log for zero data retention gets no card", async () => {
  const page = (await import("./zdr.page")).default as unknown as { component: Component }
  zdr.status = { enabled: true, web: false, models: [], held: [], problems: [], unreadable: [], legacy: [] } as never
  const root = show(page.component, {})
  await until(() => !!root.querySelector('[data-vxs-setting="zdr.enabled"]'))
  expect(root.querySelector('[data-action="settings-zdr-open-log"]')).toBeNull()
})
