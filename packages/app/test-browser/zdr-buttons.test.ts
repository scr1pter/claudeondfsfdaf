import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { Component } from "solid-js"

// The buttons that ask a model without going through the message box: each waits, as a message does, until the engine
// has said what zero data retention allows. The components and the command are the app's own; the contexts around them
// are stand-ins, and the engine client records what it is asked.
const compiler = createRequire(createRequire(import.meta.url).resolve("vite-plugin-solid"))
const babel = compiler("@babel/core") as {
  transformSync(source: string, options: object): { code?: string | null } | null
}
Bun.plugin({
  name: "app Solid DOM fixture",
  setup(build) {
    // A web worker's address, which only the bundler can give.
    build.onLoad({ filter: /\.worker\.ts/ }, () => ({ contents: 'export default ""', loader: "js" }))
    build.onLoad({ filter: /packages[\\/](app|ui|session-ui)[\\/]src[\\/].*\.tsx$/ }, async (args) => ({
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

const SESSION = "ses_1"
/** What the engine was asked that sends words to a model. */
const sent: { route: string; sessionID?: string }[] = []
const record = (route: string) => async (input: { sessionID?: string }) => {
  sent.push({ route, sessionID: input.sessionID })
  return { data: {} }
}
/** The conversation as the window has it, and what an undo asks the engine to do with it. */
const chat: { revert?: { messageID: string }; working: boolean; time: object } = { working: false, time: {} }
const undone: string[] = []
const undo = (route: string) => async () => (undone.push(route), { data: {} })
const client = {
  session: {
    promptAsync: record("promptAsync"),
    resumeFreeModels: record("resumeFreeModels"),
    summarize: record("summarize"),
    revert: undo("revert"),
    unrevert: undo("unrevert"),
    revertChanged: async () => ({ data: { files: [] } }),
    abort: undo("abort"),
  },
  memory: {
    research: {
      list: async () => ({
        data: { runs: [{ run: { id: "run_1", session_id: SESSION, status: "running", created_at: 1 } }] },
        response: { status: 200 },
      }),
      get: async () => ({
        data: {
          run: { id: "run_1", session_id: SESSION, status: "running", created_at: 1, question: "Why?" },
          sources: [],
          notes: [],
        },
      }),
    },
  },
}
/** Each wait for the answer, and what ends it. */
const waits: ((known: boolean) => void)[] = []
const toasts: { title?: string; description?: string }[] = []
const commands: { id: string; onSelect?: () => unknown }[] = []
const cleanups: (() => void)[] = []
const params = { id: SESSION }
let modules: Awaited<ReturnType<typeof load>>

async function load() {
  return {
    solid: await import("solid-js"),
    web: await import("solid-js/web"),
    budget: await import("@/components/budget-stop"),
    free: await import("@/components/free-models-limit"),
    sources: await import("@/features/research/sources-tab"),
    commands: await import("@/pages/session/use-session-commands"),
    ask: await import("@/features/zdr/ask"),
    stop: await import("@/utils/stop-signal"),
  }
}

/** A context whose parts a test does not use: any of them reads as a function that gives nothing. */
const unused = (known: object = {}): object =>
  new Proxy(known, {
    get: (target, key) => (key in target ? target[key as keyof typeof target] : () => undefined),
  })

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  const user = {
    id: "msg_1",
    role: "user",
    sessionID: SESSION,
    time: { created: 1 },
    model: { providerID: "acme", modelID: "coder" },
  }
  const data = {
    message: { [SESSION]: [user] },
    part: {},
    session: [],
    config: {},
    agent: [],
    command: [],
    session_working: () => chat.working,
  }
  mock.module("@solidjs/router", () => ({
    useNavigate: () => () => undefined,
    useParams: () => params,
    useLocation: () => ({}),
    useSearchParams: () => [{}, () => undefined],
  }))
  mock.module("@/context/sdk", () => ({
    useSDK: () => () => ({ client, directory: "/repo", event: { on: () => () => undefined } }),
  }))
  mock.module("@/context/server-sdk", () => ({
    useServerSDK: () => () => ({ scope: "local", client }),
    createServerSdkContext: () => undefined,
  }))
  mock.module("@/context/server-sync", () => ({ useServerSync: () => () => unused() }))
  mock.module("@/context/sync", () => ({
    useSync: () => () => ({ data, session: { get: () => chat, sync: async () => undefined } }),
  }))
  mock.module("@/context/local", () => ({
    useLocal: () => ({
      model: { current: () => ({ id: "coder", provider: { id: "acme" } }), set: () => undefined },
      agent: unused(),
      zdr: {
        answer: () => "reading",
        confirm: () => new Promise<boolean>((resolve) => waits.push(resolve)),
      },
    }),
  }))
  mock.module("@/context/platform", () => ({ usePlatform: () => ({ platform: "web" }) }))
  mock.module("@/context/language", () => ({
    useLanguage: () => ({ t: (key: string) => key, intl: () => "en-US" }),
  }))
  mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => unused(), useLayersAbove: () => undefined }))
  mock.module("@/hooks/use-providers", () => ({ useProviders: () => ({ connected: () => [{ id: "openrouter" }] }) }))
  mock.module("@/utils/toast", () => ({ showToast: (toast: (typeof toasts)[number]) => void toasts.push(toast) }))
  mock.module("@/context/command", () => ({
    useCommand: () => ({ register: (_: string, list: () => typeof commands) => void commands.push(...list()) }),
  }))
  // The engine takes the mode the message box shows, which is told before anything is asked of a model.
  mock.module("@/context/permission", () => ({ usePermission: () => unused({ settle: async () => true }) }))
  const box = unused({ shell: () => false, current: () => [], cursor: () => 0, context: unused({ items: () => [] }) })
  mock.module("@/context/prompt", () => ({
    usePrompt: () => unused({ capture: () => box }),
    isPromptEqual: () => true,
    DEFAULT_PROMPT: [],
  }))
  for (const [path, hook] of [
    ["@/context/terminal", "useTerminal"],
    ["@/context/tabs", "useTabs"],
    ["@/features/followup/followup-queue", "useFollowups"],
  ])
    mock.module(path!, () => ({ [hook!]: () => unused() }))
  mock.module("@/context/file", () => ({ useFile: () => unused(), selectionFromLines: () => undefined }))
  const settings = { ready: () => true, shell: { signature: () => false }, visibility: unused(), general: unused() }
  mock.module("@/context/settings", () => ({ useSettings: () => settings }))
  mock.module("@/features/background-tasks/use-background-tasks", () => ({
    useBackgroundTasks: () => unused({ rows: () => [], tasks: () => [] }),
  }))
  mock.module("@/context/layout", () => ({
    useLayout: () => ({
      tabs: () => unused({ all: () => [], active: () => undefined }),
      view: () => unused({ terminal: unused(), reviewPanel: unused() }),
      fileTree: unused(),
    }),
  }))
  modules = await load()
}
beforeEach(() => {
  sent.length = 0
  waits.length = 0
  toasts.length = 0
  undone.length = 0
  chat.revert = undefined
  chat.working = false
  params.id = SESSION
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

function mount<P extends object>(component: Component<P>, props: P) {
  const root = document.createElement("div")
  document.body.append(root)
  cleanups.push(modules.web.render(() => modules.solid.createComponent(component, props), root))
  return {
    text: () => root.textContent ?? "",
    press: (label: string) =>
      [...root.querySelectorAll("button")].find((button) => button.textContent?.trim() === label)!.click(),
  }
}

/** Ends the oldest wait. */
async function answer(known: boolean) {
  expect(waits).toHaveLength(1)
  waits.splice(0)[0]!(known)
  await Bun.sleep(5)
}

/** Presses, is stopped while it waits, presses again, hears that the engine could not say and then that it could. */
async function pressed(press: () => unknown, told: () => string, route: string) {
  void press()
  await Bun.sleep(5)
  modules.stop.stopWaits(SESSION)
  await answer(true)
  expect(sent).toEqual([])

  void press()
  await Bun.sleep(5)
  expect(sent).toEqual([])
  await answer(false)
  expect(sent).toEqual([])
  expect(told()).toContain(modules.ask.ZDR_UNKNOWN)

  void press()
  await Bun.sleep(5)
  expect(sent).toEqual([])
  // Another conversation opened meanwhile does not get what was pressed in this one.
  params.id = "ses_2"
  await answer(true)
  expect(sent).toEqual([{ route, sessionID: SESSION }])
}

test("Continue after a budget stop waits for the answer", async () => {
  const card = mount(modules.budget.BudgetStop, {
    sessionID: SESSION,
    stop: {
      messageID: "msg_2",
      providerID: "acme",
      modelID: "coder",
      agent: "build",
      error: { message: "The run repeated itself.", reason: "loop" } as never,
    },
  })
  await pressed(() => card.press("Continue anyway"), card.text, "promptAsync")
})

test("Resume after a free-model limit waits for the answer", async () => {
  const card = mount(modules.free.FreeModelsLimit, {
    sessionID: SESSION,
    limit: { reason: "user_daily", resetAt: Date.now() + 60_000, messageID: "msg_2", modelID: "free/coder" },
  })
  await pressed(() => card.press("freeModels.limit.resume"), card.text, "resumeFreeModels")
})

test("Wrap up in Sources waits for the answer", async () => {
  const tab = mount(modules.sources.ResearchSourcesTab, { sessionID: SESSION, onOpenInBrowser: () => undefined })
  await Bun.sleep(20)
  await pressed(
    () => tab.press("Wrap up"),
    () => toasts.at(-1)?.description ?? "",
    "promptAsync",
  )
})

/** One of the conversation's own commands. */
function chosen(id: string) {
  commands.length = 0
  mount(() => {
    modules.commands.useSessionCommands({
      navigateMessageByOffset: () => undefined,
      setActiveMessage: () => undefined,
      focusInput: () => undefined,
    })
    return null
  }, {})
  return commands.find((command) => command.id === id)!
}

test("Compact waits for the answer, and asks once however often it is chosen", async () => {
  const compact = chosen("session.compact")
  void compact.onSelect?.()
  await pressed(
    () => compact.onSelect?.(),
    () => toasts.at(-1)?.description ?? "",
    "summarize",
  )
})

for (const id of ["session.undo", "session.redo"])
  test(`${id} ends what waits and what works in the conversation first, as Stop does`, async () => {
    const back = id === "session.undo" ? "revert" : "unrevert"
    if (id === "session.redo") chat.revert = { messageID: "msg_1" }
    const stops: string[] = []
    cleanups.push(modules.stop.onStop((sessionID) => void stops.push(sessionID)))
    const command = chosen(id)
    // Between two runs too: a queued message can be on its way, also in another window.
    void command.onSelect?.()
    await Bun.sleep(5)
    expect(stops).toEqual([SESSION])
    expect(undone).toEqual([back])
    chat.working = true
    void command.onSelect?.()
    await Bun.sleep(5)
    expect(stops).toEqual([SESSION, SESSION])
    expect(undone).toEqual([back, "abort", back])
  })
