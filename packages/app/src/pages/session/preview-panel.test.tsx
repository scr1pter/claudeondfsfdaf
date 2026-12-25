import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { BrowserAgentInput, BrowserAgentPageEvent } from "@/features/browser-agent/types"
import type { PreviewPanel as PreviewPanelComponent } from "./preview-panel"

// Bun does not run Vite's Solid JSX transform. Compile the real panel with the same installed preset, as the
// permission dock fixture does. Only the command context and the toast are stubbed; the desktop bridge is the one
// thing the panel reaches through window.api, so the test gives it a recording one.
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

let PreviewPanel: typeof PreviewPanelComponent
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "preview panel Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /preview-panel\.tsx$/ }, async (args) => ({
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
  mock.module("@/context/command", () => ({ useCommand: () => ({ trigger: () => undefined }) }))
  mock.module("@/utils/toast", () => ({ showToast: () => undefined }))
  PreviewPanel = (await import("./preview-panel")).PreviewPanel
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  Reflect.deleteProperty(window, "api")
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

// A desktop bridge that records every command and lets the test hold a context's next attach in flight.
function desktop() {
  const sent: BrowserAgentInput[] = []
  const listeners = new Set<(event: BrowserAgentPageEvent) => void>()
  const held = new Map<string, () => void>()
  const hold = new Set<string>()
  Object.assign(window, {
    api: {
      runBrowserAgent: (input: BrowserAgentInput) => {
        sent.push(input)
        const report = { actions: [], interactives: [], inputs: [] }
        if (input.command !== "attach" || !hold.delete(input.contextId)) return Promise.resolve(report)
        return new Promise((resolve) => held.set(input.contextId, () => resolve(report)))
      },
      onBrowserAgentPageEvent: (listener: (event: BrowserAgentPageEvent) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  })
  return {
    sent,
    hold,
    release: (contextId: string) => held.get(contextId)?.(),
    // The desktop reports the page each context shows; a known URL also keeps the panel from probing ports.
    page: (contextId: string, url: string) =>
      listeners.forEach((listener) =>
        listener({ contextId, url, title: "", canGoBack: true, canGoForward: false, loading: false }),
      ),
    placement: () =>
      sent
        .filter((input) => input.command === "attach" || input.command === "detach")
        .map((input) => [input.command, input.contextId]),
  }
}

function mount(contextId: string) {
  const host = document.createElement("div")
  document.body.append(host)
  const [state, setState] = store.createStore({ contextId })
  const dispose = web.render(
    () =>
      solid.createComponent(PreviewPanel, {
        get sessionKey() {
          return state.contextId
        },
        get contextId() {
          return state.contextId
        },
        onClose: () => undefined,
      }),
    host,
  )
  cleanups.push(dispose)
  return {
    host,
    dispose,
    switchTo: (next: string) => setState("contextId", next),
    button: (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!,
    address: () => host.querySelector<HTMLInputElement>('input[aria-label="Browser address"]')!.value,
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("Preview panel", () => {
  test("a session switch detaches the browser it attached and attaches the new session's", async () => {
    const bridge = desktop()
    const view = mount("ses_a")
    bridge.page("ses_a", "http://localhost:5173/a")
    await settle()
    expect(view.address()).toBe("http://localhost:5173/a")

    view.switchTo("ses_b")
    bridge.page("ses_b", "http://localhost:5173/b")
    await settle()
    expect(bridge.placement()).toEqual([
      ["attach", "ses_a"],
      ["detach", "ses_a"],
      ["attach", "ses_b"],
    ])
    expect(view.address()).toBe("http://localhost:5173/b")

    // The controls and the page events now belong to the browser on screen.
    view.button("Go back").click()
    expect(bridge.sent.at(-1)).toEqual({ command: "goBack", contextId: "ses_b" })
    bridge.page("ses_a", "http://localhost:5173/elsewhere")
    expect(view.address()).toBe("http://localhost:5173/b")

    view.dispose()
    expect(bridge.placement().at(-1)).toEqual(["detach", "ses_b"])
  })

  test("a panel closed while its attach is in flight detaches again once the attach lands", async () => {
    const bridge = desktop()
    bridge.hold.add("ses_a")
    const view = mount("ses_a")
    view.switchTo("ses_b")
    bridge.page("ses_b", "http://localhost:5173/b")
    bridge.release("ses_a")
    await settle()
    expect(bridge.placement()).toEqual([
      ["attach", "ses_a"],
      ["detach", "ses_a"],
      ["attach", "ses_b"],
      ["detach", "ses_a"],
    ])
  })

  test("a late attach does not detach the browser a newer panel for the same session has attached", async () => {
    const bridge = desktop()
    bridge.hold.add("ses_a")
    const view = mount("ses_a")
    view.switchTo("ses_b")
    bridge.page("ses_b", "http://localhost:5173/b")
    await settle()
    view.switchTo("ses_a")
    bridge.page("ses_a", "http://localhost:5173/a")
    await settle()
    bridge.release("ses_a")
    await settle()
    expect(bridge.placement()).toEqual([
      ["attach", "ses_a"],
      ["detach", "ses_a"],
      ["attach", "ses_b"],
      ["detach", "ses_b"],
      ["attach", "ses_a"],
    ])
    expect(view.address()).toBe("http://localhost:5173/a")

    // Once that panel closes too, nothing shows the session and its browser is detached.
    view.dispose()
    expect(bridge.placement().at(-1)).toEqual(["detach", "ses_a"])
  })

  test("a Preview closed and reopened during an attach keeps the browser the reopened one attached", async () => {
    const bridge = desktop()
    bridge.hold.add("ses_a")
    const first = mount("ses_a")
    first.dispose()
    const second = mount("ses_a")
    bridge.page("ses_a", "http://localhost:5173/a")
    bridge.release("ses_a")
    await settle()
    expect(bridge.placement()).toEqual([
      ["attach", "ses_a"],
      ["detach", "ses_a"],
      ["attach", "ses_a"],
    ])
    expect(second.address()).toBe("http://localhost:5173/a")
  })

  test("at narrow widths the toolbar drops Forward and keeps Back", () => {
    const bridge = desktop()
    const view = mount("ses_a")
    // A known page keeps the panel from probing the dev-server ports on this machine.
    bridge.page("ses_a", "http://localhost:5173/a")
    expect(view.button("Go back").hasAttribute("data-vector-browser-forward")).toBe(false)
    expect(view.button("Go forward").hasAttribute("data-vector-browser-forward")).toBe(true)
  })
})
