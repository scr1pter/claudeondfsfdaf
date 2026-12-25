import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { InlineCompleteInput, InlineEditSelection } from "@/components/monaco-code-editor"

// The Codespace editor asks a model by itself, without the message box: an inline edit waits, as a message does, until
// the engine has said what zero data retention allows, and a suggestion while typing is not asked for before that. The
// editor panel is the app's own; the code field, the file tree and the contexts are stand-ins, and the engine client
// records what it is asked.
const compiler = createRequire(createRequire(import.meta.url).resolve("vite-plugin-solid"))
const babel = compiler("@babel/core") as {
  transformSync(source: string, options: object): { code?: string | null } | null
}
Bun.plugin({
  name: "app Solid DOM fixture",
  setup(build) {
    // A web worker's address, which only the bundler can give.
    build.onLoad({ filter: /\.worker\.ts/ }, () => ({ contents: 'export default ""', loader: "js" }))
    // The new design's places and panels are found by the bundler too; none of them is drawn here.
    build.onLoad({ filter: /registry[\\/]load\.glob\.ts$/ }, async (args) => ({
      contents: (await Bun.file(args.path).text()).replaceAll(/import\.meta\.glob\([^)]*\)/g, "{}"),
      loader: "ts",
    }))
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

type Editor = {
  inlineComplete?: (input: InlineCompleteInput) => Promise<string | undefined>
  onInlineEdit?: (selection?: InlineEditSelection) => void
}

const CODE = "const total = 1\n"
/** What the engine was asked, in order: helper sessions, and the words sent to a model in them. */
const asked: string[] = []
const written: string[] = []
const client = {
  session: {
    create: async (input: { internal: string }) => {
      asked.push(`create ${input.internal}`)
      return { data: { id: "ses_helper" } }
    },
    prompt: async (input: { sessionID: string }) => {
      asked.push(`prompt ${input.sessionID}`)
      return { data: { parts: [{ type: "text", text: "const total = 2\n" }] } }
    },
  },
  file: {
    write: async (input: { content: string }) => {
      written.push(input.content)
      return {}
    },
    read: async () => ({ data: { type: "text", content: CODE } }),
  },
  lsp: { symbols: async () => ({ data: [] }), diagnostics: async () => ({ data: [] }) },
}
/** Each wait for the answer, and what ends it. */
const waits: ((known: boolean) => void)[] = []
const zdr = { answer: "reading" as "reading" | "failed" | "known" }
const toasts: { title?: string; description?: string }[] = []
const shown: { editor?: Editor; open?: (node: { path: string }) => void } = {}
const cleanups: (() => void)[] = []
let modules: Awaited<ReturnType<typeof load>>

async function load() {
  return {
    solid: await import("solid-js"),
    web: await import("solid-js/web"),
    panel: await import("@/pages/session/session-side-panel"),
    ask: await import("@/features/zdr/ask"),
  }
}

/** A context whose parts a test does not use: any of them reads as a function that gives nothing. */
const unused = (known: object = {}): object =>
  new Proxy(known, {
    get: (target, key) => (key in target ? target[key as keyof typeof target] : () => undefined),
  })

/** Puts a stand-in for some of a module's exports; the rest stay the app's own. */
const stand = async (path: string, exports: object) => {
  const own = { ...(await import(path)) }
  mock.module(path, () => ({ ...own, ...exports }))
}

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  const file = { loaded: true, content: { type: "text", content: CODE } }
  mock.module("@/components/monaco-code-editor", () => ({
    MonacoCodeEditor: (props: Editor) => {
      shown.editor = props
      return null
    },
  }))
  await stand("@/components/file-tree", {
    default: (props: { onFileClick: (node: { path: string }) => void }) => {
      shown.open = props.onFileClick
      return null
    },
  })
  const nothing = () => null
  mock.module("@/components/prompt-input", () => ({ PromptInput: nothing }))
  mock.module("@/components/session", () => ({ SessionContextTab: nothing, SortableTab: nothing, FileVisual: nothing }))
  mock.module("@/components/session-context-usage", () => ({ SessionContextUsage: nothing }))
  mock.module("@/pages/session/file-tabs", () => ({ FileTabContent: nothing }))
  await stand("@/pages/session/preview-panel", { PreviewPanel: nothing, setPreviewRequest: nothing })
  mock.module("@/pages/session/composer", () => ({ createPromptInputController: () => unused() }))
  await stand("@/context/sdk", {
    useSDK: () => () => ({
      client,
      directory: "/repo",
      url: "http://engine.test",
      scope: "local",
      event: { on: () => () => undefined, listen: () => () => undefined },
    }),
  })
  await stand("@/context/server-sdk", {
    useServerSDK: () => () => ({
      scope: "local",
      client,
      event: { on: () => () => undefined, listen: () => () => undefined },
    }),
  })
  await stand("@/context/server-sync", { useServerSync: () => () => unused({ queryOptions: {} }) })
  await stand("@/context/sync", {
    useSync: () => () => ({
      data: { message: {}, part: {}, session: [], session_status: {}, config: {}, agent: [] },
      session: { get: () => undefined, sync: async () => undefined },
    }),
  })
  await stand("@/context/local", {
    useLocal: () => ({
      model: {
        current: () => ({ id: "coder", name: "Coder", provider: { id: "acme" } }),
        variant: { current: () => undefined, list: () => [] },
      },
      agent: { current: () => ({ name: "build" }), list: () => [] },
      zdr: {
        answer: () => zdr.answer,
        confirm: () => new Promise<boolean>((resolve) => waits.push(resolve)),
      },
    }),
  })
  await stand("@/context/settings", {
    useSettings: () => ({
      ready: () => true,
      shell: { signature: () => false },
      editor: unused({ aiAutocomplete: () => true }),
      general: unused(),
      visibility: unused(),
    }),
  })
  await stand("@/context/file", {
    useFile: () => ({
      get: () => file,
      load: async () => undefined,
      tree: unused({ refresh: async () => undefined, children: () => [], state: () => ({}) }),
    }),
    selectionFromLines: () => undefined,
  })
  for (const [path, hook] of [
    ["@/context/command", "useCommand"],
    ["@/context/prompt", "usePrompt"],
    ["@/context/layout", "useLayout"],
    ["@/pages/session/session-layout", "useSessionLayout"],
    ["@vectordevai/ui/context/dialog", "useDialog"],
  ])
    await stand(path!, { [hook!]: () => unused() })
  await stand("@/context/language", {
    useLanguage: () => ({ t: (key: string) => key, intl: () => "en-US" }),
  })
  await stand("@/utils/toast", { showToast: (toast: (typeof toasts)[number]) => void toasts.push(toast) })
  modules = await load()
  // The panel brings the whole conversation view with it.
}
beforeEach(() => {
  for (const list of [asked, written, waits, toasts]) list.length = 0
  zdr.answer = "reading"
  shown.editor = undefined
  shown.open = undefined
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** The editor panel with one file open. */
async function openEditor() {
  const root = document.createElement("div")
  document.body.append(root)
  cleanups.push(
    modules.web.render(
      () =>
        modules.solid.createComponent(modules.panel.CodespaceWorkbench, {
          modified: () => [],
          kinds: () => new Map(),
          empty: () => null,
          diffs: () => [],
          focusReviewDiff: () => undefined,
          onClose: () => undefined,
          embedded: true,
        }),
      root,
    ),
  )
  await Bun.sleep(5)
  shown.open!({ path: "total.ts" })
  await Bun.sleep(5)
}

/** Ends the oldest wait. */
async function answer(known: boolean) {
  expect(waits).toHaveLength(1)
  waits.splice(0)[0]!(known)
  await Bun.sleep(20)
}

test("an inline edit waits for the answer", async () => {
  await openEditor()
  shown.editor!.onInlineEdit!()
  await Bun.sleep(5)
  const input = document.querySelector<HTMLInputElement>('input[placeholder^="Describe how to change"]')!
  input.value = "Make it two"
  input.dispatchEvent(new Event("input", { bubbles: true }))
  const press = async () => {
    input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
    await Bun.sleep(5)
  }

  await press()
  expect(asked).toEqual([])
  await answer(false)
  expect(asked).toEqual([])
  expect(toasts.at(-1)?.description).toBe(modules.ask.ZDR_UNKNOWN)

  // What was asked for is still in the field, so pressing again is enough.
  await press()
  expect(asked).toEqual([])
  await answer(true)
  expect(asked).toEqual(["create codespace.edit", "prompt ses_helper"])
  expect(written).toEqual(["const total = 2\n"])
})

test("a suggestion while typing is asked for only once the answer is known", async () => {
  await openEditor()
  const suggest = () =>
    shown.editor!.inlineComplete!({
      path: "total.ts",
      language: "typescript",
      prefix: "const total = ",
      suffix: "",
      cursorLine: 1,
    })

  for (const state of ["reading", "failed"] as const) {
    zdr.answer = state
    await suggest()
    expect(asked, state).toEqual([])
  }
  // Nobody pressed anything, so nothing waits either.
  expect(waits).toEqual([])

  // Known, and the engine is asked once more before the words leave: it may know of a change the app has not heard of.
  zdr.answer = "known"
  for (const [known, sent] of [
    [false, []],
    [true, ["create codespace.autocomplete", "prompt ses_helper"]],
  ] as const) {
    const suggestion = suggest()
    await Bun.sleep(200)
    expect(asked).toEqual([])
    await answer(known)
    await suggestion
    expect(asked).toEqual([...sent])
  }
})
