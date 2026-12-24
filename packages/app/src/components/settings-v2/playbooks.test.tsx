import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { Component } from "solid-js"

// The Playbooks list of both looks, compiled with the installed Solid preset as the share dialog's test does. The
// engine is a recording fake.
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

const sent: { name: string; replace?: boolean }[] = []
const listed = [
  { name: "docs-check", version: "2", sha256: "2".repeat(64), installed: true, current: false },
  { name: "flaky-tests", version: "1", sha256: "1".repeat(64), installed: false, current: false },
]
const cleanups: (() => void)[] = []

beforeAll(() => {
  Bun.plugin({
    name: "playbooks Solid DOM fixture",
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
  const client = {
    experimental: {
      playbooks: {
        list: async () => ({ data: listed }),
        install: async (input: (typeof sent)[number]) => void sent.push(input),
      },
    },
  }
  // The rest of the Signature page, which the list does not use.
  mock.module("@/context/server-sync", () => ({ useServerSync() {} }))
  mock.module("@/signature/frame/frame-context", () => ({ useFrameContext() {} }))
  mock.module("@/signature/settings/pages/link-row", () => ({ ConnectedToolsLink() {} }))
  mock.module("@/signature/settings/pages/stop-work", () => ({ useStopWorkQuestion() {} }))
  mock.module("./use-running-work", () => ({ useRunningWork() {} }))
  mock.module("./use-workflow-form", () => ({ MODE_OPTIONS: [], useWorkflowForm() {} }))
  mock.module("@/context/server-sdk", () => ({ useServerSDK: () => () => ({ client }) }))
  mock.module("@/context/language", () => ({
    useLanguage: () => ({
      t: (key: string, values?: Record<string, string>) => [key, ...Object.values(values ?? {})].join(" "),
    }),
  }))
})
beforeEach(() => void (sent.length = 0))
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

async function settle() {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 1))
}

const looks = {
  today: async () => (await import("./playbooks")).SettingsPlaybooks,
  signature: async () => (await import("@/signature/settings/pages/playbooks")).Playbooks,
} satisfies Record<string, () => Promise<Component>>

for (const [look, load] of Object.entries(looks))
  test(`${look}: a file that differs is named and replaced only once the person says so`, async () => {
    const component = await load()
    const root = document.createElement("div")
    document.body.append(root)
    cleanups.push(web.render(() => solid.createComponent(component, {}), root))
    await settle()
    // The buttons of the rows, in the order of the list.
    const button = (row: number) => [...root.querySelectorAll("button")].slice(-listed.length)[row]!
    const click = (row: number, detail: number) =>
      button(row).dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true, detail }) as never)
    click(0, 1)
    await settle()
    expect(sent).toEqual([])
    expect(root.querySelector('[role="status"]')?.textContent ?? "").toContain("docs-check.json")
    click(0, 2)
    await settle()
    expect(sent).toEqual([])
    // A press on another one takes the question back.
    click(1, 1)
    await settle()
    expect(sent).toMatchObject([{ name: "flaky-tests", replace: false }])
    expect(root.querySelector('[role="status"]')).toBeNull()
    click(0, 1)
    await settle()
    expect(sent).toHaveLength(1)
    click(0, 1)
    await settle()
    expect(sent).toMatchObject([{ name: "flaky-tests" }, { name: "docs-check", replace: true }])
  })
