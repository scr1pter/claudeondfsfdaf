import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test, vi } from "bun:test"
import { createRequire } from "node:module"
import { resolveTemplate } from "@solid-primitives/i18n"
import type { Computer } from "@vectordevai/schema/computer"
import type { PermissionRequest } from "@vectordevai/sdk/v2"
import type { FakeComputer } from "../../../features/computer/fake-platform"
import { dict } from "../../../i18n/en"
import type { HandsCard as Card } from "./hands-card"
import type { handsCard as CardOf } from "./model"

// The real card in Tasks over the real rules it shares with today's card (computer-holder.ts, whose own tests are
// computer-card.test.tsx). Compiled with the installed Solid preset, as there; only app contexts are stand-ins.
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
const ui = await import("@vectordevai/ui/i18n/en")
const translations: Record<string, string> = { ...dict, ...ui.dict }
const t = (key: string, params?: Record<string, string | number | boolean>) =>
  resolveTemplate(translations[key] ?? key, params)
mock.module("@/context/language", () => ({ useLanguage: () => ({ t }) }))

const HOLDER = "ses_holder"
const appKey = "app:macos:com.apple.iwork.numbers"
const said = {
  replies: [] as unknown[],
  aborts: [] as unknown[],
  toasts: [] as unknown[],
}
const request = {
  id: "per_a",
  sessionID: HOLDER,
  permission: "computer_app",
  patterns: [appKey],
  always: [appKey],
  metadata: {
    action: "use_app",
    level: "interact",
    target: { appName: "Numbers", appKey, platform: "macos", verified: true, category: "office" },
    canAlways: true,
  },
} satisfies PermissionRequest
const state = (patch: Partial<Computer.ComputerState> = {}): Computer.ComputerState => ({
  phase: "working",
  backend: "local-macos",
  mode: "foreground",
  holder: { sessionID: HOLDER, directory: "/elsewhere", title: "Receipts", startedAt: Date.now(), actions: 1 },
  apps: [{ key: appKey, name: "Numbers" }],
  queue: [],
  escStops: true,
  stopChord: "⌘⇧Esc",
  lease: 1,
  reduceMotion: false,
  ...patch,
})

let HandsCard: typeof Card
let handsCard: typeof CardOf
let stateModule: typeof import("../../../features/computer/use-computer-state")
let fake: typeof import("../../../features/computer/fake-platform")
const cleanups: (() => void)[] = []
const frames = [] as (() => void)[]

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "hands card Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /packages[\\/](app|ui)[\\/]src[\\/].*\.tsx$/ }, async (args) => ({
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
  mock.module("@/context/sdk", () => ({
    useSDK: () => () => ({
      directory: "/repo",
      client: {
        permission: { reply: async (input: unknown) => void said.replies.push(input) },
        session: { abort: async (input: unknown) => void said.aborts.push(input) },
      },
    }),
  }))
  mock.module("@/context/sync", () => ({
    useSync: () => () => ({ data: { permission: { [HOLDER]: [request] } } }),
  }))
  mock.module("@/utils/toast", () => ({ showToast: (toast: unknown) => said.toasts.push(toast) }))
  stateModule = await import("../../../features/computer/use-computer-state")
  fake = await import("../../../features/computer/fake-platform")
  HandsCard = (await import("./hands-card")).HandsCard
  handsCard = (await import("./model")).handsCard
}
beforeEach(() => {
  vi.useFakeTimers()
  spyOn(globalThis, "requestAnimationFrame").mockImplementation((paint) => frames.push(() => paint(0)))
})
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  for (const list of Object.values(said)) list.length = 0
  frames.length = 0
  vi.useRealTimers()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** The card another conversation sees while the holder, in another folder, has the computer. */
function mount(shown: Computer.ComputerState) {
  const host = document.body.appendChild(document.createElement("div"))
  const desktop: FakeComputer = fake.createFakeComputer()
  cleanups.push(
    web.render(() => {
      const value = stateModule.createComputerState({
        desktop,
        listen: () => () => undefined,
        working: () => true,
        checkInput: () => undefined,
      })
      return solid.createComponent(stateModule.ComputerStateContext.Provider, {
        value,
        get children() {
          return solid.createComponent(HandsCard, {
            view: handsCard(shown, "ses_here")!,
            rootID: "ses_here",
            run: () => undefined,
            onWatch: () => undefined,
            onOpen: () => undefined,
            onReview: () => undefined,
            onPress: () => undefined,
          })
        },
      })
    }, host),
  )
  return {
    desktop,
    button: (label: string) =>
      [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === label)!,
  }
}
const click = (target: HTMLElement) =>
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }))
const flush = async () => {
  for (const _ of Array(5)) await Promise.resolve()
}

test("Allow waits 700 ms from the frame that shows the ask, and answers it once", async () => {
  const view = mount(
    state({
      phase: "asking",
      ask: { requestID: "per_a", directory: "/elsewhere", kind: "app", title: "Allow?", canAlways: false, shownAt: 1 },
    }),
  )
  vi.advanceTimersByTime(5_000)
  expect(view.button("Allow once").disabled).toBe(true)
  frames.forEach((paint) => paint())
  vi.advanceTimersByTime(699)
  click(view.button("Allow once"))
  expect(said.replies).toEqual([])
  vi.advanceTimersByTime(1)
  click(view.button("Allow once"))
  click(view.button("Deny"))
  await flush()
  expect(said.replies).toEqual([{ requestID: "per_a", reply: "once", directory: "/elsewhere" }])
})

test("Stop reaches a holder in another folder when the desktop cannot stop it", async () => {
  const errors = spyOn(console, "error").mockImplementation(() => {})
  const view = mount(state())
  view.desktop.command = () => Promise.reject(new Error("helper gone"))
  click(view.button("Stop"))
  await flush()
  expect(said.aborts).toEqual([{ sessionID: HOLDER, directory: "/elsewhere" }])
  expect(said.toasts).toEqual([])
  errors.mockRestore()
})
