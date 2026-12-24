import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { Part } from "@vectordevai/sdk/v2/client"

// What the rows of a research run read of their chat, on the real rows' own hook, compiled with the installed Solid
// preset as the share dialog's test does. Only the contexts are replaced.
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

const reads = { count: 0 }
const [messages, setMessages] = solid.createSignal<{ id: string; role: string; parentID?: string }[]>([])
const part = (id: string, tool: string, metadata: object) =>
  ({ id, type: "tool", tool, state: { status: "completed", metadata, time: { start: 1, end: 2 } } }) as unknown as Part
const parts: Record<string, Part[]> = {
  msg_1: [part("prt_1", "research_plan", { runID: "run_1", approved: true })],
  msg_2: [part("prt_2", "research_plan", { runID: "run_2", approved: true })],
}

beforeAll(() => {
  Bun.plugin({
    name: "research rows Solid DOM fixture",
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
  const store = {
    data: {
      message: {
        get ses_1() {
          reads.count++
          return messages()
        },
      },
      part: parts,
    },
  }
  // As the app's: every row that asks gets an accessor of its own, which answers with the repository's one store.
  mock.module("@/context/sync", () => ({ useSync: () => solid.createMemo(() => store) }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/signature/flag", () => ({ useSignature: () => () => true }))
  mock.module("./use-research-run", () => ({ useResearchRun() {} }))
  mock.module("./use-research-browsers", () => ({ stoppedHere: () => false }))
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

test("the rows of one chat read it once for them all, as long as one of them is there", async () => {
  const { useRunGroups } = await import("./research-rows")
  setMessages([{ id: "msg_1", role: "assistant", parentID: "msg_0" }])
  const rows = Array.from({ length: 12 }, () =>
    solid.createRoot((dispose) => ({ groups: useRunGroups(() => "ses_1"), dispose })),
  )
  const seen = () =>
    rows.map((row) =>
      row
        .groups()
        .map((group) => group.runID)
        .join(),
    )
  expect(new Set(seen())).toEqual(new Set(["run_1"]))
  expect(reads.count).toBe(1)

  // The row that was there first can go before the others.
  rows.shift()!.dispose()
  setMessages((list) => [...list, { id: "msg_2", role: "assistant", parentID: "msg_0" }])
  expect(new Set(seen())).toEqual(new Set(["run_1,run_2"]))
  expect(reads.count).toBe(2)

  rows.forEach((row) => row.dispose())
  setMessages([])
  expect(reads.count).toBe(2)
  const again = solid.createRoot((dispose) => ({ groups: useRunGroups(() => "ses_1"), dispose }))
  expect(again.groups()).toEqual([])
  again.dispose()
})
