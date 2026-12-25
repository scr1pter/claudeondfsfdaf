import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { LocalAddedServer, LocalRecommendation, LocalServer } from "@vectordevai/sdk/v2/client"
import type { JSX } from "solid-js"
import type { DialogLocalSetup } from "./setup-wizard"
import type { LocalStatusReader } from "./use-local"

// Bun does not run Vite's Solid JSX transform, so the real wizard and the Add server flow it calls (useLocalChange) are
// compiled with the installed preset, as the share dialog's test does. Only the dialog frame, the button, toasts and
// the app's status reader are replaced; the engine is a recording fake whose memory read the test releases.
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

let Setup: typeof DialogLocalSetup
const cleanups: (() => void)[] = []
// The stand-in button's handlers by data-action, so a test can call one past a disabled button, as a click that lands
// before the button re-renders would.
const handlers = new Map<string, (event?: MouseEvent) => void>()

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "setup wizard Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:setup-wizard|allow-dialog)\.tsx$/ }, async (args) => ({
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
  const frame = (props: { children?: JSX.Element }) => {
    const element = document.createElement("div")
    web.insert(element, () => props.children)
    return element
  }
  mock.module("@vectordevai/ui/context/dialog", () => ({
    useDialog: () => ({ push: () => undefined, show: () => undefined, close: () => undefined }),
  }))
  mock.module("@vectordevai/ui/v2/dialog-v2", () => ({
    DialogV2: frame,
    DialogHeader: frame,
    DialogBody: frame,
    DialogFooter: frame,
    DialogTitleGroup: () => null,
  }))
  // Kobalte's button is not part of the add flow under test: a plain button with the same props stands in.
  mock.module("@vectordevai/ui/v2/button-v2", () => ({
    ButtonV2: (props: {
      children?: JSX.Element
      disabled?: boolean
      onClick?: (event?: MouseEvent) => void
      "data-action"?: string
    }) => {
      const button = document.createElement("button")
      if (props["data-action"]) button.dataset.action = props["data-action"]
      if (props["data-action"]) handlers.set(props["data-action"], (event) => props.onClick?.(event))
      button.addEventListener("click", (event) => props.onClick?.(event))
      solid.createRenderEffect(() => (button.disabled = props.disabled === true))
      web.insert(button, () => props.children)
      return button
    },
  }))
  mock.module("@/utils/toast", () => ({ showToast: () => undefined }))
  mock.module("./local.css", () => ({}))
  mock.module("./use-local", () => ({ useLocalStatus: () => undefined }))
  mock.module("@/context/server", () => ({
    ServerConnection: { key: () => "local" },
    useServer: () => ({ projects: { last: () => "/other/server/repository", list: () => [] } }),
  }))
  Setup = (await import("./setup-wizard")).DialogLocalSetup
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const server: LocalServer = {
  kind: "ollama",
  name: "Ollama",
  origin: "http://127.0.0.1:11434",
  baseURL: "http://127.0.0.1:11434/v1",
  class: "this-computer",
  encrypted: false,
  models: [{ id: "qwen3:8b", context: 32_768, tools: true }],
  pin: { kind: "ollama" },
}

const settle = async (until: () => boolean) => {
  for (const _ of Array.from({ length: 50 })) {
    if (until()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error("The wizard did not get there")
}

test("Add stays busy while this computer's memory is read, so a second click adds nothing again", async () => {
  const adds: string[] = []
  const memory = Promise.withResolvers<{ data: LocalRecommendation }>()
  const added: LocalAddedServer = {
    provider: "ollama",
    models: ["qwen3:8b"],
    server,
    status: {} as LocalAddedServer["status"],
  }
  // The engine: Find servers finds Ollama on this computer, Add server lists it, and the memory read waits.
  const client = {
    local: {
      detect: async () => ({ data: [server] }),
      recommend: () => memory.promise,
      servers: {
        add: async (input: { url: string }) => {
          adds.push(input.url)
          return { data: added }
        },
      },
    },
  }
  const reader = {
    client: () => client,
    status: () => undefined,
    set: () => undefined,
    remote: () => undefined,
    repository: () => "/open/repository",
  } as unknown as LocalStatusReader
  const root = document.createElement("div")
  document.body.append(root)
  cleanups.push(web.render(() => solid.createComponent(Setup, { reader }), root))
  const button = () => root.querySelector<HTMLButtonElement>('[data-action="local-setup-add"]')

  await settle(() => button()?.disabled === false)
  button()!.click()
  await settle(() => adds.length === 1)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(button()?.disabled).toBe(true)
  expect(button()?.textContent).toBe("Adding…")
  // A disabled button takes no click, so its handler is called directly: add() itself must refuse while it is busy.
  handlers.get("local-setup-add")!()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(adds).toEqual([server.baseURL])

  memory.resolve({
    data: {
      hardware: { summary: "32 GB", kind: "unified", total: 32, usable: 24 },
      tier: "medium",
      summary: "",
      label: "",
      date: "",
      roles: {},
      alternatives: [],
    },
  })
  await settle(() => root.querySelector('[aria-label="Models"]') !== null)
  expect(adds).toEqual([server.baseURL])
  expect(root.querySelector('[data-model="qwen3:8b"]')).not.toBeNull()
})

test("a server read by its address stays, ticked as it was, when a search does not find it", async () => {
  const away: LocalServer = {
    ...server,
    name: "Rack",
    origin: "http://10.0.0.7:8000",
    baseURL: "http://10.0.0.7:8000/v1",
  }
  const searches: PromiseWithResolvers<{ data?: LocalServer[]; error?: unknown }>[] = []
  const client = {
    local: {
      detect: () => {
        searches.push(Promise.withResolvers())
        return searches.at(-1)!.promise
      },
      probe: async () => ({ data: { server: away } }),
      recommend: async () => ({ data: undefined }),
    },
  }
  const reader = {
    client: () => client,
    status: () => undefined,
    remote: () => undefined,
  } as unknown as LocalStatusReader
  const root = document.createElement("div")
  document.body.append(root)
  cleanups.push(web.render(() => solid.createComponent(Setup, { reader }), root))
  const boxes = () => [...root.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  const listed = () => boxes().map((box) => box.checked)
  const press = (label: string) =>
    [...root.querySelectorAll("button")].find((button) => button.textContent === label)!.click()

  // The first search is still going when the person reads an address, and ends after it.
  await settle(() => searches.length === 1)
  type(root.querySelector<HTMLInputElement>('[aria-label="Server address"]')!, "10.0.0.7:8000")
  press("Read server")
  await settle(() => boxes().length === 1)
  searches[0]!.resolve({ data: [server] })
  await settle(() => boxes().length === 2)
  expect(listed()).toEqual([true, true])
  expect(root.textContent).toContain("Rack")

  // The next search finds the one on this computer alone. The other stays, and stays without its tick.
  boxes()[1]!.click()
  press("Find again")
  await settle(() => searches.length === 2)
  searches[1]!.resolve({ data: [server] })
  await settle(() => !root.textContent!.includes("Looking for model servers"))
  expect(listed()).toEqual([true, false])
  expect(root.textContent).toContain("Rack")

  // A search that finds it lists it once, and one that fails keeps it.
  press("Find again")
  await settle(() => searches.length === 3)
  searches[2]!.resolve({ data: [server, away] })
  await settle(() => listed().every(Boolean))
  expect(boxes()).toHaveLength(2)
  press("Find again")
  await settle(() => searches.length === 4)
  searches[3]!.resolve({ error: {} })
  await settle(() => !root.textContent!.includes("Looking for model servers"))
  expect(root.textContent).toContain("Rack")
  expect(listed()).toEqual([true])
})

type Asked = { model?: string; role: string; directory?: string }

// A wizard at its first step over an engine whose one server answers with `models`, recording what it saves and turns
// on. Vector's agent needs 18,400 tokens there, unless `need` answers a requirement otherwise.
function open(
  models: LocalServer["models"],
  check?: string | ((model: string) => Promise<string>),
  need?: (
    input: Asked,
  ) => { error?: unknown; data?: Record<string, unknown>; response?: { status: number } } | undefined,
  checked?: number,
  save?: () => Promise<void>,
) {
  const asked: Asked[] = []
  const saved: unknown[] = []
  const changes: unknown[] = []
  const found = { ...server, models }
  const added: LocalAddedServer = {
    provider: "local-server",
    models: models.map((model) => model.id),
    server: found,
    status: {} as LocalAddedServer["status"],
  }
  const client = {
    local: {
      detect: async () => ({ data: [found] }),
      recommend: async () => ({ data: undefined }),
      servers: { add: async () => ({ data: added }) },
      requirement: async (input: Asked) => {
        asked.push(input)
        const model = models.find((item) => `local-server/${item.id}` === input.model)
        const data = {
          model: input.model,
          tokens: 18_400,
          context: model?.context ?? 0,
          output: 0,
          hosted: true,
          tools: model?.tools !== false,
        }
        const answer = need?.(input)
        if (answer?.error) return { error: answer.error, response: answer.response }
        if (!input.model && !answer?.data?.model)
          return { error: { data: { code: "not-found", message: "Choose a model for Main agent." } } }
        return { data: { ...data, ...answer?.data } }
      },
      check: async (input: { model: string }) => ({
        data: {
          model: {
            model: input.model.split("/")[1],
            result: typeof check === "function" ? await check(input.model) : check,
            requests: 1,
            checked_at: 0,
            context: checked,
          },
        },
      }),
      update: async (input: unknown) => {
        changes.push(input)
        return { data: { policy: { enabled: true, endpoints: [], web: "ask" } } }
      },
    },
    mcp: { status: async () => ({ data: {} }) },
    app: { skills: async () => ({ data: [] }) },
    global: {
      config: {
        update: async (input: { config: unknown }) => {
          saved.push(input.config)
          await save?.()
          return { data: {} }
        },
      },
    },
  }
  const reader = {
    client: () => client,
    status: () => undefined,
    set: () => undefined,
    remote: () => undefined,
    repository: () => "/open/repository",
  } as unknown as LocalStatusReader
  const root = document.createElement("div")
  document.body.append(root)
  cleanups.push(web.render(() => solid.createComponent(Setup, { reader }), root))
  const button = (action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  const next = async (label: string) => {
    await settle(() => button("local-setup-next") !== null)
    button("local-setup-next")!.click()
    await settle(() => root.querySelector(`[aria-label="${label}"]`) !== null)
  }
  const add = async () => {
    await settle(() => button("local-setup-add")?.disabled === false)
    button("local-setup-add")!.click()
    await settle(() => root.querySelector('[aria-label="Models"]') !== null)
  }
  const choose = (role: string, model: string) => {
    const select = root.querySelector<HTMLSelectElement>(`select[aria-label="${role}"]`)!
    select.value = model
    select.dispatchEvent(new window.Event("change", { bubbles: true }))
  }
  const last = async () => {
    await next("Check")
    await next("Web access")
    await next("Turn on")
  }
  return { root, saved, changes, asked, button, next, add, choose, last }
}

const type = (input: HTMLInputElement, value: string) => {
  input.value = value
  input.dispatchEvent(new window.InputEvent("input", { bubbles: true }))
}

test("a server that gives no context size is asked for one, and Turn on waits until a message would be accepted", async () => {
  const setup = open([{ id: "test-model" }])
  await setup.add()
  await setup.next("Roles")
  const field = () =>
    setup.root.querySelector<HTMLInputElement>('input[aria-label="Context size of test-model (tokens)"]')
  expect(field()).not.toBeNull()

  await setup.next("Check")
  await setup.next("Web access")
  await setup.next("Turn on")
  expect(setup.button("local-setup-enable")!.disabled).toBe(true)
  expect(setup.root.textContent).toContain("Enter the context size of test-model")

  type(field()!, "4096")
  await settle(() => setup.root.textContent!.includes("needs about 19,000"))
  expect(setup.button("local-setup-enable")!.disabled).toBe(true)

  type(field()!, "32,768")
  await settle(() => setup.button("local-setup-enable")!.disabled === false)
  setup.button("local-setup-enable")!.click()
  await settle(() => setup.root.querySelector('[data-component="local-setup-done"]') !== null)
  expect(setup.saved).toHaveLength(1)
  expect(setup.saved[0]).toMatchObject({
    model: "local-server/test-model",
    provider: { "local-server": { models: { "test-model": { limit: { context: 32_768, output: 8192 } } } } },
  })
})

test("a size the server gives that is too small for Vector's agent keeps Turn on off", async () => {
  const setup = open([{ id: "test-model", context: 4096, tools: true }])
  await setup.add()
  await setup.next("Roles")
  await setup.next("Check")
  await setup.next("Web access")
  await setup.next("Turn on")
  await settle(() => setup.root.textContent!.includes("test-model has a context of 4,096 tokens"))
  expect(setup.button("local-setup-enable")!.disabled).toBe(true)
  expect(setup.root.querySelector('input[aria-label^="Context size"]')).toBeNull()
})

test("a model that calls no tools is said plainly to do no file or command work before the person goes on", async () => {
  const setup = open([{ id: "test-model", context: 32_768 }], "no-tools")
  await setup.add()
  await setup.next("Roles")
  await setup.next("Check")
  expect(setup.root.querySelector('[data-component="local-no-tools"]')).toBeNull()
  setup.button("local-check-models")!.click()
  await settle(() => setup.root.querySelector('[data-component="local-no-tools"]') !== null)
  expect(setup.root.textContent).toContain("it reads, changes and runs nothing")
})

const enable = (setup: ReturnType<typeof open>) => setup.button("local-setup-enable")!

test("a main model that calls no tools cannot be turned on", async () => {
  const setup = open([{ id: "test-model", context: 32_768, tools: false }])
  await setup.add()
  await setup.next("Roles")
  setup.choose("Main agent", "local-server/test-model")
  await setup.last()
  await settle(() => setup.root.textContent!.includes("Choose a Main agent model that does"))
  expect(enable(setup).disabled).toBe(true)
})

test("with the main agent left to the session's model, an unknown model is not called ready", async () => {
  const setup = open([{ id: "test-model", context: 32_768, tools: true }])
  await setup.add()
  await setup.next("Roles")
  setup.choose("Main agent", "")
  await setup.last()
  await settle(() => setup.root.textContent!.includes("Choose a model for Main agent."))
  expect(enable(setup).disabled).toBe(true)
  expect(setup.asked.findLast((item) => item.role === "agent")).toMatchObject({
    role: "agent",
    model: undefined,
    directory: "/open/repository",
  })
})

test("the model a session would really use is the one checked", async () => {
  const setup = open([{ id: "test-model", context: 32_768, tools: true }], undefined, (input) =>
    input.model ? undefined : { data: { model: "cloud/big", context: 200_000, hosted: false } },
  )
  await setup.add()
  await setup.next("Roles")
  setup.choose("Main agent", "")
  await setup.last()
  await settle(() => setup.root.textContent!.includes("big is not on a model server you host"))
  expect(enable(setup).disabled).toBe(true)
})

test("a need the engine cannot say keeps Turn on off and can be tried again", async () => {
  let down = false
  const setup = open([{ id: "test-model", context: 32_768, tools: true }], undefined, () =>
    down ? { error: { data: { message: "The engine is busy." } } } : undefined,
  )
  await setup.add()
  await setup.next("Roles")
  setup.choose("Main agent", "local-server/test-model")
  await setup.next("Check")
  down = true
  await setup.next("Web access")
  await setup.next("Turn on")
  await settle(() => setup.root.textContent!.includes("The engine is busy."))
  expect(enable(setup).disabled).toBe(true)
  down = false
  setup.button("local-measure-retry")!.click()
  await settle(() => enable(setup).disabled === false)
})

test("a size is held against the engine's own number, not the rounded one it is said as", async () => {
  const setup = open([{ id: "test-model", context: 18_990, tools: true }], undefined, () => ({
    data: { tokens: 18_990 },
  }))
  await setup.add()
  await setup.next("Roles")
  await setup.last()
  await settle(() => enable(setup).disabled === false)
})

test("a role that needs more than its model has keeps Turn on off", async () => {
  const setup = open(
    [
      { id: "test-model", context: 32_768, tools: true },
      { id: "little", context: 20_000, tools: true },
    ],
    undefined,
    (input) => (input.role === "research" ? { data: { tokens: 30_000 } } : undefined),
  )
  await setup.add()
  await setup.next("Roles")
  setup.choose("Main agent", "local-server/test-model")
  setup.choose("Deep research", "local-server/little")
  await setup.last()
  await settle(() => setup.root.textContent!.includes("Deep research needs about 30,000"))
  expect(enable(setup).disabled).toBe(true)
})

test("a role whose check failed is not called ready", async () => {
  const setup = open([{ id: "test-model", context: 32_768, tools: true }], "schema-rejected")
  await setup.add()
  await setup.next("Roles")
  await setup.next("Check")
  setup.button("local-check-models")!.click()
  await settle(() => setup.root.textContent!.includes("Rejected Vector's tool definitions"))
  await setup.next("Web access")
  await setup.next("Turn on")
  await settle(() => setup.root.textContent!.includes("did not pass the check"))
  expect(enable(setup).disabled).toBe(true)
})

test("saving a size keeps the reply limit the model already has", async () => {
  const setup = open([{ id: "test-model", tools: true }], undefined, () => ({ data: { output: 2_048 } }))
  await setup.add()
  await setup.next("Roles")
  type(setup.root.querySelector<HTMLInputElement>('input[aria-label="Context size of test-model (tokens)"]')!, "32768")
  await setup.next("Check")
  expect(setup.saved[0]).toEqual({
    provider: { "local-server": { models: { "test-model": { limit: { context: 32_768, output: 2_048 } } } } },
  })
})

test("a check that ends after its model was changed says nothing about the new model", async () => {
  const works = Promise.withResolvers<string>()
  const setup = open(
    [
      { id: "slow", context: 32_768, tools: true },
      { id: "other", context: 32_768, tools: true },
    ],
    (model) => (model === "local-server/slow" ? works.promise : Promise.resolve("works")),
  )
  const rows = () =>
    [...setup.root.querySelectorAll<HTMLElement>('[data-slot="local-check-row"]')].map((row) => [
      row.dataset.model,
      row.querySelector("[data-slot=local-check-result]")!.textContent,
    ])
  await setup.add()
  await setup.next("Roles")
  for (const role of setup.root.querySelectorAll("select")) setup.choose(role.getAttribute("aria-label")!, "")
  setup.choose("Main agent", "local-server/slow")
  setup.choose("Deep research", "local-server/slow")
  await setup.next("Check")
  setup.button("local-check-models")!.click()
  await settle(() => setup.root.textContent!.includes("Checking…"))
  setup.button("local-setup-back")!.click()
  await settle(() => setup.root.querySelector('[aria-label="Roles"]') !== null)
  setup.choose("Main agent", "local-server/other")
  setup.choose("Deep research", "")
  await setup.next("Check")
  works.resolve("works")
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(rows()).toEqual([["local-server/other", "Not checked"]])
  setup.button("local-check-models")!.click()
  await settle(() => setup.root.textContent!.includes("Works with"))
  expect(rows()).toHaveLength(1)
})

test("a second press on Next while the context size is saved neither saves it again nor passes the check", async () => {
  const saving = Promise.withResolvers<void>()
  const setup = open([{ id: "test-model", tools: true }], undefined, undefined, undefined, () => saving.promise)
  await setup.add()
  await setup.next("Roles")
  type(setup.root.querySelector<HTMLInputElement>('input[aria-label="Context size of test-model (tokens)"]')!, "32768")
  const button = setup.button("local-setup-next")!
  button.click()
  // Past a disabled button too, as a click that lands before the button is drawn again would.
  handlers.get("local-setup-next")!()
  await settle(() => setup.saved.length > 0)
  expect(button.disabled).toBe(true)
  saving.resolve()
  await settle(() => setup.root.querySelector('[aria-label="Roles"]') === null)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(setup.saved).toHaveLength(1)
  expect(setup.root.querySelector('[aria-label="Check"]')).not.toBeNull()
})

test("a double click on Next moves one step", async () => {
  const setup = open([{ id: "test-model", context: 32_768, tools: true }])
  await setup.add()
  const button = setup.button("local-setup-next")!
  for (const detail of [1, 2]) button.dispatchEvent(new window.MouseEvent("click", { bubbles: true, detail }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(setup.root.querySelector('[aria-label="Roles"]')).not.toBeNull()
})

for (const [engine, answer] of [
  ["answers 404", { error: {}, response: { status: 404 } }],
  ["answers with its web page", { error: new Error("Server responded with text/html") }],
] as const)
  test(`an engine from before the measure, which ${engine}, can still be turned on`, async () => {
    const setup = open([{ id: "test-model", context: 32_768, tools: true }], undefined, () => answer)
    await setup.add()
    await setup.next("Roles")
    setup.choose("Main agent", "local-server/test-model")
    await setup.last()
    await settle(() => enable(setup).disabled === false)
    expect(setup.root.textContent).not.toContain("could not work out")
    enable(setup).click()
    await settle(() => setup.root.querySelector('[data-component="local-setup-done"]') !== null)
    expect(setup.changes).toHaveLength(1)
  })

test("the examples' label shows only when there is an example under it", async () => {
  const label = "Examples, October 2026. Check each model's licence."
  const render = async (agent: unknown) => {
    const recommendation = {
      hardware: { summary: "16 GB", kind: "cpu", total: 16, usable: 8 },
      tier: "small",
      summary: "Too small for Vector's agent.",
      label,
      date: "",
      roles: { agent },
      alternatives: [],
    } as unknown as LocalRecommendation
    const reader = {
      client: () => ({
        local: { detect: async () => ({ data: [] }), recommend: async () => ({ data: recommendation }) },
      }),
      status: () => undefined,
      set: () => undefined,
      remote: () => undefined,
    } as unknown as LocalStatusReader
    const root = document.createElement("div")
    document.body.append(root)
    cleanups.push(web.render(() => solid.createComponent(Setup, { reader }), root))
    await settle(() => root.textContent!.includes(recommendation.summary))
    return root.textContent!
  }
  expect(await render(null)).not.toContain(label)
  expect(
    await render({ name: "qwen", serve: ["Ollama"], quantization: "Q4", memory_gb: 6, licence: "Apache" }),
  ).toContain(label)
})

test("a context a later check finds replaces the size typed before it", async () => {
  const setup = open([{ id: "test-model", tools: true }], "works", undefined, 32_768)
  await setup.add()
  await setup.next("Roles")
  type(setup.root.querySelector<HTMLInputElement>('input[aria-label="Context size of test-model (tokens)"]')!, "131072")
  await setup.next("Check")
  setup.button("local-check-models")!.click()
  await settle(() => setup.root.textContent!.includes("Works with"))
  await setup.next("Web access")
  await setup.next("Turn on")
  await settle(() => enable(setup).disabled === false)
  enable(setup).click()
  await settle(() => setup.root.querySelector('[data-component="local-setup-done"]') !== null)
  expect(JSON.stringify(setup.saved.at(-1))).not.toContain("131072")
})

test("a last repository that is not there any more is measured without it", async () => {
  const setup = open([{ id: "test-model", context: 32_768, tools: true }], undefined, (input) =>
    input.directory ? { error: { name: "UnknownError", data: { message: "Unexpected server error." } } } : undefined,
  )
  await setup.add()
  await setup.next("Roles")
  await setup.last()
  await settle(() => enable(setup).disabled === false)
  expect(setup.asked.at(-1)!.directory).toBeUndefined()
})

test("a hosted current model with no context size does not count as a connected model", async () => {
  const { modelReady } = await import("./local-model")
  const unsized = (id: string) => id === "local"
  expect(modelReady("local", ["local", "cloud"], unsized)).toBe(false)
  expect(modelReady(undefined, ["local"], unsized)).toBe(false)
  expect(modelReady(undefined, ["local", "cloud"], unsized)).toBe(true)
  expect(modelReady("cloud", ["local", "cloud"], unsized)).toBe(true)
})
