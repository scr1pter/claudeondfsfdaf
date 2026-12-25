import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { MemorySettings } from "@vectordevai/sdk/v2/client"
import type { Component } from "solid-js"
import type { Brain } from "./brain"

// An answer that arrives after the person moved on to another repository or server, on the real Memory page state and
// its real parts, compiled with the installed Solid preset as the share dialog's test does. Every engine is a fake that
// answers when the test says so.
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

type Call = { directory: string; name: string; input: unknown; answer: (data: unknown) => void }
const calls: Call[] = []
const cleared: unknown[][] = []
const [directory, setDirectory] = solid.createSignal("/repositories/one")
const cleanups: (() => void)[] = []

const engine = (directory: string) => {
  const call = (name: string) => (input: unknown) =>
    new Promise((resolve) => calls.push({ directory, name, input, answer: (data) => resolve({ data }) }))
  return {
    memory: {
      settings: { get: call("settings.get"), update: call("settings.update") },
      eraseSession: call("eraseSession"),
      import: call("import"),
      update: call("update"),
      research: { get: call("research.get"), export: call("research.export") },
    },
    file: { read: call("file.read"), write: call("file.write") },
  }
}
const engines = new Map<string, ReturnType<typeof engine>>()
const engineOf = (directory: string) => {
  const known = engines.get(directory) ?? engine(directory)
  engines.set(directory, known)
  return known
}

// At the top of the file, not in a hook or a test: a busy machine may need longer to load the app than those have.
{
  Bun.plugin({
    name: "moved on Solid DOM fixture",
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
  const server = { key: "local", current: { type: "http", http: { url: "http://127.0.0.1:4096" } } }
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t }) }))
  mock.module("@/context/global", () => ({
    useGlobal: () => ({
      ensureServerCtx: () => ({
        sdk: { createClient: (input: { directory: string }) => engineOf(input.directory) },
      }),
    }),
  }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({}) }))
  mock.module("@/context/server", () => ({ useServer: () => server, ServerConnection: { local: () => true } }))
  mock.module("@/context/sdk", () => ({
    useSDK: () => () => ({ directory: directory(), client: engineOf(directory()) }),
  }))
  mock.module("@/context/sync", () => ({ useSync: () => () => ({ data: { message: {}, part: {} } }) }))
  // Parts of the page that reach the whole app, of which these tests use nothing.
  mock.module("@/components/settings-v2/memory", () => ({ errorMessage: String, PRIVATE: "" }))
  mock.module("@/features/memory/local-memory-panel", () => ({ formatBytes: String, localMemoryApi() {} }))
  mock.module("@/utils/session-route", () => ({ sessionHref: String }))
  mock.module("./review-memory", () => ({ ReviewMemory: () => null }))
  mock.module("@/utils/toast", () => ({ showToast() {} }))
  mock.module("@/features/economics/economics-repository", () => ({
    clearOutcomes: async (...input: unknown[]) => void cleared.push(input),
  }))
  mock.module("@/signature/frame/frame-context", () => ({ useFrameContext: () => ({ t }) }))
  mock.module("@/signature/settings/page-data", () => ({
    useSettingsFolder: () => ({ folder: directory, state: () => "known" }),
  }))
}
const page = await import("./brain")
const { eraseSession } = await import("./memory")
const { Transfer } = await import("./memory-tools")
const { useResearchReport } = await import("@/features/research/use-research-report")

beforeEach(() => {
  calls.length = 0
  cleared.length = 0
  setDirectory("/repositories/one")
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))
const last = (name: string) => calls.findLast((call) => call.name === name)!

/** The page's state, with `part` drawn in it. */
async function open(part?: () => Promise<Component>) {
  const component = await part?.()
  const root = document.createElement("div")
  document.body.append(root)
  let brain: Brain | undefined
  cleanups.push(
    web.render(() => {
      brain = page.createBrain()
      return solid.createComponent(page.BrainContext.Provider, {
        value: brain,
        get children() {
          return component && solid.createComponent(component, {})
        },
      })
    }, root),
  )
  return { brain: brain!, root }
}

test("settings saved for one repository are not shown for the next one", async () => {
  const { brain } = await open()
  last("settings.get").answer({ modelLearner: "off", facets: {} } as unknown as MemorySettings)
  await settle()
  const saved = brain.configure({ modelLearner: "always" }, "Saved")
  expect(brain.settings()?.modelLearner).toBe("always")

  setDirectory("/repositories/two")
  await settle()
  last("settings.get").answer({ modelLearner: "local-only", facets: {} })
  await settle()
  last("settings.update").answer({ modelLearner: "always", facets: {} })
  await saved
  expect(last("settings.update").directory).toBe("/repositories/one")
  expect(brain.settings()?.modelLearner).toBe("local-only")
  expect(brain.status()).toBeUndefined()
})

test("erasing a session clears the recommendations of its own repository", async () => {
  const { brain } = await open()
  const erased = eraseSession(brain, "ses_1")
  setDirectory("/repositories/two")
  last("eraseSession").answer(3)
  await erased
  expect(cleared).toEqual([["/repositories/one", { sessionID: "ses_1" }]])
})

test("an import waits for approval only in the repository it was made in", async () => {
  const { root } = await open(async () => {
    return () => solid.createComponent(Transfer, { scope: "repository", onImported() {} })
  })
  const choose = () => {
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["- Use Bun"], "memory.md")] })
    input.dispatchEvent(new window.Event("change", { bubbles: true }) as never)
  }
  const approve = () =>
    [...root.querySelectorAll("button")].some((item) => item.textContent!.includes("transfer.approve"))
  const imported = {
    entries: [{ id: "mem_1", status: "proposed", origin: "import", text: "Use Bun" }],
    known: 0,
    refused: 0,
    over: 0,
  }
  choose()
  await settle()
  last("import").answer(imported)
  await settle()
  expect(approve()).toBe(true)
  setDirectory("/repositories/two")
  await settle()
  expect(approve()).toBe(false)

  // Also when the answer comes after the person moved on.
  choose()
  await settle()
  setDirectory("/repositories/one")
  last("import").answer(imported)
  await settle()
  expect(last("import").directory).toBe("/repositories/two")
  expect(approve()).toBe(false)
})

test("a report is saved into the repository it was saved from", async () => {
  const report = solid.createRoot((dispose) => {
    cleanups.push(dispose)
    return useResearchReport({ status: "completed", metadata: { runID: "run_1", version: 1 } } as never)
  })
  await settle()
  last("research.get").answer({ run: { id: "run_1", question: "Which cache?", created_at: 0 }, sources: [] })
  await settle()
  report.save()
  await settle()
  setDirectory("/repositories/two")
  last("research.export").answer("# Caches")
  await settle()
  // A file of that name with other words in it is left alone, in the same repository.
  expect(last("file.read").directory).toBe("/repositories/one")
  last("file.read").answer({ type: "text", content: "Written by hand" })
  await settle()
  const free = last("file.read")
  expect(free).toMatchObject({ directory: "/repositories/one", input: { directory: "/repositories/one" } })
  free.answer({ type: "text", content: "" })
  await settle()
  expect(last("file.write")).toMatchObject({
    directory: "/repositories/one",
    input: { directory: "/repositories/one", path: (free.input as { path: string }).path, content: "# Caches" },
  })
  expect((free.input as { path: string }).path).toEndWith("-2.md")
})
