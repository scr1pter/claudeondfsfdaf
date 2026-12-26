import { afterAll, afterEach, expect, mock, setSystemTime, test } from "bun:test"
import { createRequire } from "node:module"
import type { Component } from "solid-js"
import { oneKey } from "./one-press"

// Buttons that ask before they delete, merge or stop, pressed as a browser presses a double click: the second click
// goes to whatever stands at that place after the first, and counts as the second of a pair (`detail` 2). The real
// components, compiled with the installed Solid preset as the share dialog's test does; only their contexts are replaced.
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

const cleanups: (() => void)[] = []
const forgotten: string[] = []

// At the top of the file, not in a hook or a test: a busy machine may need longer to load the app than those have.
{
  Bun.plugin({
    name: "one press Solid DOM fixture",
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
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  // The shell's list of its own parts, which Vite makes.
  mock.module("@/signature/registry/load.glob", () => ({
    commands: {},
    feeds: {},
    overlays: {},
    panels: {},
    places: {},
  }))
  mock.module("@/features/research/use-research-report", () => ({
    useResearchReport: () => ({
      runID: () => "run_1",
      data: () => ({
        run: { id: "run_1", session_id: "ses_1", question: "Which cache?", kept: true },
        report: "# Caches\n\nOne.",
        sources: [],
      }),
      guest: () => false,
      busy: () => false,
      forgotten: () => false,
      forget: async () => void forgotten.push("run_1"),
    }),
  }))
  // The report's own text, which needs Vite's worker for its code blocks, is not drawn here.
  mock.module("@/features/research/report-article", () => ({ ResearchReportArticle: () => null, showCited() {} }))
}
const { RemoveButton } = await import("@/signature/screens/connections/mcp-dialog")
const { SignatureReportCard } = await import("@/features/research/signature-report-card")
const { MergeCard } = await import("@/signature/screens/vectorscope/review/pane")
const { ReviewCard } = await import("@/signature/screens/vectorscope/review/review")
const { MergeButton } = await import("@/features/cloud/ops/ops-settings")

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
  return (text: string) =>
    [...root.querySelectorAll("button")].findLast((button) => button.textContent!.trim() === text)!
}
const click = (button: HTMLElement, detail: number) =>
  button.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail }) as never)

test("Remove on an MCP server or a plugin removes at the second press, not at a double click", async () => {
  const [confirming, setConfirming] = solid.createSignal(false)
  const removed: string[] = []
  const button = show(RemoveButton, {
    name: "github",
    question: "Remove server?",
    get confirming() {
      return confirming()
    },
    pending: false,
    onAsk: () => setConfirming(true),
    onRemove: () => removed.push("github"),
    t: (key: string) => key,
  } as never)
  click(button("vxs.connections.remove"), 1)
  click(button("Remove server?"), 2)
  expect(removed).toEqual([])
  click(button("Remove server?"), 1)
  expect(removed).toEqual(["github"])
})

test("Forget in a report card forgets once its question was answered, not at a double click", async () => {
  const button = show(SignatureReportCard, { input: {}, metadata: {}, onOpen() {}, onForgotten() {} } as never)
  click(button("vxs.research.report.forget"), 1)
  // The last button of the row is now the one that forgets, at the place of the first.
  click(button("vxs.research.report.forget"), 2)
  expect(forgotten).toEqual([])
  // Nor at a press that comes too soon after it.
  click(button("vxs.research.report.forget"), 1)
  expect(forgotten).toEqual([])
  setSystemTime(Date.now() + 400)
  click(button("vxs.research.report.forget"), 1)
  expect(forgotten).toEqual(["run_1"])
  setSystemTime()
})

test("Merge in Vectorscope merges once its question was answered, not at a double click", async () => {
  const [confirming, setConfirming] = solid.createSignal(false)
  const merged: string[] = []
  const button = show(MergeCard, {
    state: {
      merge: async () => void merged.push("#7"),
      model: {
        busy: () => undefined,
        reviewing: () => false,
        mergeStrategy: () => "squash",
        setMergeStrategy() {},
        confirmingMerge: confirming,
        setConfirmingMerge: setConfirming,
      },
    },
  } as never)
  click(button("vxs.vectorscope.merge.ask"), 1)
  click(button("vxs.vectorscope.merge.confirm.squash"), 2)
  expect(merged).toEqual([])
  // Nor at a press that comes too soon after it.
  click(button("vxs.vectorscope.merge.confirm.squash"), 1)
  expect(merged).toEqual([])
  setSystemTime(Date.now() + 400)
  click(button("vxs.vectorscope.merge.confirm.squash"), 1)
  expect(merged).toEqual(["#7"])
  setSystemTime()
})

test("Approve and merge in Cloud operations merges at the second press, not at a double click", async () => {
  const merged: string[] = []
  const button = show(MergeButton, { label: "Approve and merge", busy: false, onMerge: () => merged.push("#7") })
  click(button("Approve and merge"), 1)
  click(button("Merge with my GitHub sign-in"), 2)
  expect(merged).toEqual([])
  click(button("Merge with my GitHub sign-in"), 1)
  expect(merged).toEqual(["#7"])
})

test("a double click on Review starts the review and does not stop it", async () => {
  const [reviewing, setReviewing] = solid.createSignal(false)
  const stopped: string[] = []
  // Whatever else the card asks about has no answer yet.
  const quiet = (known: Record<string, unknown>) =>
    new Proxy(known, { get: (target, key) => target[String(key)] ?? (() => undefined) })
  const button = show(ReviewCard, {
    state: quiet({
      choice: () => ({ model: "provider/model", sends: [] }),
      reviewAgain: async () => void setReviewing(true),
      model: quiet({ panel: { changes: { files: 1 } }, reviewing, stopReview: () => stopped.push("stopped") }),
    }),
  } as never)
  click(button("vxs.vectorscope.changes.review"), 1)
  click(button("vxs.vectorscope.stop"), 2)
  expect(stopped).toEqual([])
  click(button("vxs.vectorscope.stop"), 1)
  expect(stopped).toEqual(["stopped"])
})

test("a held Enter presses once, and other keys keep repeating", () => {
  const pressed = (init: KeyboardEventInit) => {
    const event = new window.KeyboardEvent("keydown", { cancelable: true, ...(init as object) })
    oneKey(event as never)
    return !event.defaultPrevented
  }
  expect(pressed({ key: "Enter" })).toBe(true)
  expect(pressed({ key: "Enter", repeat: true })).toBe(false)
  expect(pressed({ key: "Tab", repeat: true })).toBe(true)
})
