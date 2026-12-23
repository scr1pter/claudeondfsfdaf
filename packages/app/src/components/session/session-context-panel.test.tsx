import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import { resolveTemplate } from "@solid-primitives/i18n"
import type { SessionContext } from "@vectordevai/sdk/v2/client"
import { dict } from "../../i18n/en"
import type { SessionContextPanel, SessionContextPanelProps } from "./session-context-panel"

// The Context tab's breakdown, rendered in happy-dom. Bun does not run Vite's Solid JSX transform, so the real panel
// and button are compiled with the installed preset, as review-memory-panel.test.tsx does. Only the language context
// and the settings list, which needs a real browser's layout, are stood in for.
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
const translations: Record<string, string> = dict
mock.module("@/context/language", () => ({
  useLanguage: () => ({
    t: (key: string, params?: Record<string, string | number | boolean>) =>
      resolveTemplate(translations[key] ?? key, params),
    intl: () => "en-US",
  }),
}))
mock.module("@vectordevai/ui/v2/select-v2", () => ({ SelectV2: () => null }))

let Panel: typeof SessionContextPanel
const cleanups: (() => void)[] = []

beforeAll(async () => {
  Bun.plugin({
    name: "context panel Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:session-context-panel|button-v2|icon-v2|icon)\.tsx$/ }, async (args) => ({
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
  Panel = (await import("./session-context-panel")).SessionContextPanel
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const info: SessionContext = {
  state: "measured",
  tokens: 40_000,
  input: 39_000,
  window: 200_000,
  free: 140_000,
  compact: { auto: true, at: 180_000, reserved: 20_000 },
  groups: [
    { key: "system", tokens: 3_000 },
    { key: "rules", tokens: 1_000, items: [{ name: "AGENTS.md", tokens: 1_000 }] },
    { key: "mcp", tokens: 34_700, tools: 40, items: [{ name: "github", tokens: 34_700, tools: 40 }] },
    { key: "prompts", tokens: 300 },
    { key: "reply", tokens: 1_000 },
  ],
  last: { messageID: "msg_1", providerID: "acme", modelID: "one", agent: "build", time: 1 },
  codium: false,
}

function render(over: Partial<SessionContextPanelProps> = {}) {
  const calls: string[] = []
  const host = document.createElement("div")
  document.body.append(host)
  const [props, setProps] = store.createStore<SessionContextPanelProps>({
    info,
    supported: true,
    failed: false,
    unmeasured: false,
    onRetry: () => calls.push("retry"),
    model: "One",
    subagent: false,
    running: false,
    compacting: false,
    onCompact: () => calls.push("compact"),
    mcp: { github: { status: "connected" } },
    switching: undefined,
    onSwitch: (server) => calls.push(`switch ${server}`),
    ...over,
  })
  cleanups.push(web.render(() => solid.createComponent(Panel, props), host))
  const button = (name: string) =>
    [...host.querySelectorAll("button")].find((item) => (item.getAttribute("aria-label") ?? item.textContent) === name)
  return { host, calls, setProps, button, text: () => host.textContent ?? "" }
}

describe("SessionContextPanel", () => {
  test("says what a large server costs, and offers to undo turning it off", () => {
    const view = render()
    expect(view.text()).toContain("40,000 of 200,000 tokens")
    expect(view.text()).toContain("github adds 34.7K tokens to every request.")
    view.button("Turn off github")!.click()
    expect(view.calls).toEqual(["switch github"])
    view.setProps("mcp", { github: { status: "disabled" } })
    expect(view.text()).toContain("github is off from the next message.")
    view.button("Undo turning off github")!.click()
    expect(view.calls).toEqual(["switch github", "switch github"])
  })

  test("a server that is not configured here has no switch", () => {
    expect(render({ mcp: {} }).button("Turn off github")).toBeUndefined()
  })

  test("a Codium session shows shares and never a number of tokens or the window", () => {
    const view = render({ info: { ...info, codium: true } })
    expect(view.text()).toContain("20%of the context window")
    expect(view.text()).toContain("github takes 17% of the window with every request.")
    expect(view.text()).toContain("Auto-compact runs at 90% of the window.")
    const everything = view.host.innerHTML.replace(/flex-grow: ?[\d.]+/g, "")
    expect(everything).not.toMatch(/tokens to|of 200|34\.7|34,?700|40,?000|200,?000|180,?000|180K|\$/)
  })

  test("Compact now waits while the session runs", () => {
    const view = render({ running: true })
    expect(view.button("Compact now")!.disabled).toBe(true)
    expect(view.text()).toContain("Available when the run is done.")
    view.setProps("compacting", true)
    expect(view.button("Compacting")!.disabled).toBe(true)
    view.setProps({ running: false, compacting: false })
    view.button("Compact now")!.click()
    expect(view.calls).toEqual(["compact"])
  })

  test("a subagent's prompt is not called yours", () => {
    expect(render({ subagent: true }).text()).toContain("Instructions")
    expect(render({ subagent: true }).text()).not.toContain("Your messages")
  })

  test("each state without numbers says why", () => {
    const empty: SessionContext = {
      state: "empty",
      tokens: 0,
      input: 0,
      compact: { auto: true, reserved: 0 },
      groups: [],
      codium: false,
    }
    expect(render({ info: empty }).text()).toContain("Nothing to show yet.")
    const unmeasured = render({ info: empty, unmeasured: true })
    expect(unmeasured.text()).toContain("No breakdown for this session.")
    expect(unmeasured.text()).not.toContain("Nothing to show yet.")
    expect(render({ info: undefined }).host.querySelector('[role="status"]')?.getAttribute("aria-label")).toBe(
      "Reading the context",
    )
    expect(render({ info: undefined, supported: false }).text()).toContain("does not measure context")
    const failed = render({ info: undefined, failed: true })
    expect(failed.text()).toContain("Could not read the context.")
    failed.button("Try again")!.click()
    expect(failed.calls).toEqual(["retry"])
  })

  test("a model without a known window shows tokens and no percentage of it", () => {
    const view = render({ info: { ...info, window: undefined, free: undefined } })
    expect(view.text()).toContain("40,000 tokens in use")
    expect(view.text()).toContain("there is no percentage")
    expect(view.text()).not.toContain("Free space")
  })

  test("a Codium session without a known window shows neither tokens nor a share of a window", () => {
    const view = render({
      info: { ...info, codium: true, window: undefined, free: undefined, compact: { auto: true, reserved: 0 } },
    })
    expect(view.host.querySelector(".vector-context-panel-total")?.textContent).toBe("Codium")
    expect(view.text()).toContain("there is no percentage")
    expect(view.text()).toContain("github takes 87% of the context in use.")
    const everything = view.host.innerHTML.replace(/flex-grow: ?[\d.]+/g, "")
    expect(everything).not.toMatch(/of the window|tokens|34\.7|34,?700|40,?000|\$/)
  })

  test("says nothing about where auto-compact runs when the engine could not tell", () => {
    const view = render({ info: { ...info, compact: { auto: true, reserved: 0 } } })
    expect(view.text()).toContain("40,000 of 200,000 tokens")
    expect(view.text()).not.toContain("Auto-compact runs at")
    expect(view.text()).not.toContain("Auto-compact is off")
    const off = render({ info: { ...info, compact: { auto: false, reserved: 0 } } })
    expect(off.text()).toContain("Auto-compact is off in your settings.")
  })
})
