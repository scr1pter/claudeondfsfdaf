import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
import type { LocalProvider, useLocal } from "./local"

// The model a conversation keeps, on the real provider over the browser's storage. While zero data retention is on the
// engine lists only the models it allows, so a saved one can be missing for that reason, which only GET /zdr says.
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

const listed = { id: "test-model", name: "Test Model", variants: {}, provider: { id: "scripted" } }
/** The one a conversation ran on before, which is not the app's default. */
const ran = { ...listed, id: "chat-model", name: "Chat Model", variants: { low: {}, medium: {}, max: {} } }
const free = { ...listed, id: "acme/coder:free", name: "Free Model", provider: { id: "openrouter" } }
const scripted = { id: "scripted", models: { [listed.id]: listed, [ran.id]: ran } }
const saved = { providerID: "archive", modelID: "mythos-preview" }
const refused = (enabled: boolean) => ({ enabled, models: [{ ...saved, status: "not-available" }] })
const [zdr, setZdr] = solid.createSignal<{ settled: boolean; status?: unknown }>({ settled: false })
const toasts: { description?: string }[] = []
const cleanups: (() => void)[] = []
const [routeID, setRouteID] = solid.createSignal("ses_saved")
const route = {
  get id() {
    return routeID()
  },
  set id(id) {
    setRouteID(id)
  },
}
/** The messages that were read, by conversation, and the models used last. */
const read: Record<string, object[]> = {}
const recent: { providerID: string; modelID: string }[] = []
let Local: { LocalProvider: typeof LocalProvider; useLocal: typeof useLocal }

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "local provider Solid DOM fixture",
    setup(build) {
      build.onLoad(
        { filter: /[\\/](app[\\/]src[\\/]context[\\/]local|ui[\\/]src[\\/]context[\\/]helper)\.tsx$/ },
        async (args) => ({
          contents:
            babel.transformSync(await Bun.file(args.path).text(), {
              filename: args.path,
              babelrc: false,
              configFile: false,
              parserOpts: { plugins: ["typescript", "jsx"] },
              presets: [[compiler.resolve("babel-preset-solid"), { generate: "dom", hydratable: false }]],
            })?.code ?? "",
          loader: "ts",
        }),
      )
    },
  })
  const sync = {
    data: {
      agent: [
        { name: "build", mode: "primary" },
        { name: "docs", mode: "primary" },
      ],
      config: {},
      message: read,
      provider_ready: true,
      provider_loaded: true,
    },
  }
  mock.module("@solidjs/router", () => ({ useParams: () => route }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "web" }) }))
  mock.module("@/utils/toast", () => ({ showToast: (toast: { description?: string }) => void toasts.push(toast) }))
  mock.module("@/features/zdr/use-zdr", () => ({
    useZdrStatus: () => ({ settled: () => zdr().settled, status: () => zdr().status as ZdrStatus | undefined }),
  }))
  mock.module("@/hooks/use-providers", () => ({
    useProviders: () => ({
      all: () => new Map([[scripted.id, scripted]]),
      connected: () => [scripted],
      default: () => ({ scripted: listed.id }),
      hosted: () => [],
    }),
  }))
  mock.module("@/context/models", () => ({
    useModels: () => ({
      ready: () => true,
      list: () => [listed, ran, free],
      find: (key: { modelID: string }) => [listed, ran, free].find((item) => item.id === key.modelID),
      recent: { list: () => recent, push: () => undefined },
      variant: { get: () => undefined, set: () => undefined },
      setVisibility: () => undefined,
    }),
  }))
  mock.module("./language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("./sdk", () => ({ useSDK: () => () => ({ directory: "/repo" }) }))
  mock.module("./sync", () => ({ useSync: () => () => sync }))
  mock.module("./server-sdk", () => ({ useServerSDK: () => () => ({ scope: "local" }) }))
  Local = await import("./local")
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  localStorage.clear()
  toasts.length = 0
  recent.length = 0
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

function mount() {
  const seen: { local?: ReturnType<typeof useLocal> } = {}
  cleanups.push(
    web.render(
      () =>
        solid.createComponent(Local.LocalProvider, {
          get children() {
            seen.local = Local.useLocal()
            return null
          },
        }),
      document.createElement("div"),
    ),
  )
  return seen.local!
}

/** The open conversation's model choice, saved as one the engine's list does not have now. */
function open() {
  setZdr({ settled: false })
  const local = mount()
  local.model.set(saved)
  return local.model
}

test("a saved model the list doesn't have stays the choice until the engine has said why", async () => {
  const model = open()
  await Bun.sleep(0)
  expect(model.selected()).toEqual(saved)
  // No other model stands in for it: a message sent now would go to a model nobody chose.
  expect(model.current()).toBeUndefined()

  setZdr({ settled: true, status: refused(true) })
  await Bun.sleep(0)
  expect(model.selected()).toEqual(saved)
  expect(model.current()).toBeUndefined()
  expect(toasts).toEqual([])
})

test("a saved model that is gone for another reason gives way once the engine has said so", async () => {
  const model = open()
  await Bun.sleep(0)
  expect(toasts).toEqual([])
  setZdr({ settled: true, status: refused(false) })
  await Bun.sleep(0)
  expect(model.selected()).toEqual({ providerID: "scripted", modelID: "test-model" })
  expect(model.current()?.id).toBe("test-model")
})

// The page of a conversation can stand before its messages are read, with the app's own choices in the chips.
const last = {
  agent: "docs",
  model: { providerID: scripted.id, modelID: ran.id, variant: "medium" },
}
for (const pick of [
  { what: "nothing", change: () => {}, now: { model: ran.id, effort: "medium", agent: "docs" } },
  {
    what: "an effort",
    change: (local) => local.model.variant.set("xhigh"),
    now: { model: ran.id, effort: "max", agent: "docs" },
  },
  {
    what: "an effort its model does not have",
    change: (local) => local.model.variant.set("high"),
    now: { model: ran.id, effort: undefined, agent: "docs" },
  },
  {
    what: "an agent",
    change: (local) => local.agent.set("build"),
    now: { model: ran.id, effort: "medium", agent: "build" },
  },
  {
    what: "a model",
    change: (local) => local.model.set({ providerID: scripted.id, modelID: listed.id }),
    now: { model: listed.id, effort: undefined, agent: "docs" },
  },
] satisfies { what: string; change: (local: ReturnType<typeof useLocal>) => void; now: object }[])
  test(`a conversation brings its model and its agent, and keeps what was chosen before it was read: ${pick.what}`, async () => {
    setZdr({ settled: true })
    route.id = `ses_read_after_${pick.what}`
    const local = mount()
    pick.change(local)
    await Bun.sleep(0)
    local.session.restore({ ...last, sessionID: route.id })
    await Bun.sleep(0)
    const shown = () => ({
      model: local.model.current()?.id,
      effort: local.model.variant.current(),
      agent: local.agent.current()?.name,
    })
    expect(shown()).toEqual(pick.now as ReturnType<typeof shown>)
    // Its next message brings nothing more: from here on the person's choices count.
    local.session.restore({
      sessionID: route.id,
      agent: "build",
      model: { providerID: scripted.id, modelID: listed.id },
    })
    await Bun.sleep(0)
    expect(shown()).toEqual(pick.now as ReturnType<typeof shown>)
  })

test("an agent chosen before the conversation was read does not move it to a free model it never ran on", async () => {
  setZdr({ settled: true })
  route.id = "ses_free_elsewhere"
  recent.push({ providerID: free.provider.id, modelID: free.id })
  const local = mount()
  expect(local.model.current()?.id).toBe(free.id)
  local.agent.set("build")
  await Bun.sleep(0)
  local.session.restore({ ...last, sessionID: route.id })
  await Bun.sleep(0)
  expect(local.agent.current()?.name).toBe("build")
  expect(local.model.current()?.id).toBe(ran.id)
  // One that is read and runs on a free model stays on it.
  local.model.set({ providerID: free.provider.id, modelID: free.id })
  local.agent.set("docs")
  await Bun.sleep(0)
  expect(local.model.current()?.id).toBe(free.id)
})

test("a conversation without messages keeps its agent when only its effort was chosen", async () => {
  setZdr({ settled: true })
  route.id = "ses_empty"
  read[route.id] = []
  const local = mount()
  local.model.variant.set("medium")
  await Bun.sleep(0)
  expect(local.agent.current()?.name).toBe("build")
  route.id = "ses_another"
  local.agent.set("docs")
  route.id = "ses_empty"
  await Bun.sleep(0)
  expect(local.agent.current()?.name).toBe("build")
})
