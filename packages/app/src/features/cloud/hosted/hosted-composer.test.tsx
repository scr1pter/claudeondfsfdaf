import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import type { JSX } from "solid-js"
import type { HostedHold, HostedRunButton, useHostedComputer } from "./hosted-composer"

// The composer's "Run on my cloud computer" on happy-dom: the real button, start dialog and design-system button,
// compiled with the installed Solid preset, against a recording main process. Only the app's contexts and the dialog's
// frame are replaced. Under zero data retention the words must stay here, so every request the screens make is kept.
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

const sent: Record<string, unknown>[] = []
const platform = {
  vectorAccount: {
    codium: async () => ({ signedIn: true, customer: true, listed: ["computer"], entitlements: { hosted: {} } }),
  },
  hosted: {
    request: async (input: Record<string, unknown>) => {
      sent.push(input)
      if (input.kind !== "status") return { ok: false as const, message: "Not in this test." }
      const plan = { computers: 1, hours: 20, jobMinutes: 240, diskDays: 7, sizes: ["standard"] }
      return { ok: true as const, body: { available: true, access: "start", plan, sessions: [] } }
    },
  },
}
const words = () => sent.filter((input) => input.kind === "start" || input.kind === "queue")
const shown = { dialog: undefined as (() => JSX.Element) | undefined }
const cleanups: (() => void)[] = []
let Button: typeof HostedRunButton
let hostedComputer: typeof useHostedComputer

beforeAll(async () => {
  Bun.plugin({
    name: "hosted composer Solid DOM fixture",
    setup(build) {
      build.onLoad({ filter: /(?:hosted-composer|button-v2)\.tsx$/ }, async (args) => ({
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
  mock.module("@/context/platform", () => ({ usePlatform: () => platform }))
  mock.module("@/context/sdk", () => ({ useSDK: () => () => ({ client: {} }) }))
  mock.module("@/vector-account", () => ({ onCodiumChange: () => () => undefined }))
  mock.module("@/utils/toast", () => ({ showToast: () => undefined }))
  mock.module("@vectordevai/ui/context/dialog", () => ({
    useDialog: () => ({ show: (render: () => JSX.Element) => void (shown.dialog = render), close: () => undefined }),
  }))
  mock.module("@vectordevai/ui/dialog", () => ({
    Dialog: (props: { children?: JSX.Element }) => {
      const frame = document.createElement("div")
      frame.setAttribute("role", "dialog")
      web.insert(frame, () => props.children)
      return frame
    },
  }))
  const module = await import("./hosted-composer")
  Button = module.HostedRunButton
  hostedComputer = module.useHostedComputer
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  sent.length = 0
  shown.dialog = undefined
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** The composer's button for one conversation, with zero data retention as `hold` says it. */
async function composer(hold: HostedHold) {
  const root = document.createElement("div")
  document.body.append(root)
  const mount = (render: () => JSX.Element) => cleanups.push(web.render(render, root))
  mount(() =>
    Button({
      computer: hostedComputer(() => "ses_fixture", hold),
      prompt: () => "Tidy the docs",
    }),
  )
  await Bun.sleep(20)
  return {
    button: root.querySelector<HTMLButtonElement>('[data-action="prompt-hosted"]')!,
    start: async () => {
      mount(shown.dialog!)
      await Bun.sleep(20)
      const start = [...root.querySelectorAll("button")].findLast((item) => item.textContent?.trim() === "Start")!
      const enabled = !start.disabled
      start.click()
      await Bun.sleep(20)
      return { enabled, error: root.querySelector(".hosted-error")?.textContent }
    },
  }
}

describe("Run on my cloud computer under zero data retention", () => {
  for (const held of ["on", "started", "unknown"] as const)
    test(`the button is off and says why (${held})`, async () => {
      const page = await composer({ shown: () => held, now: async () => held })
      expect(page.button.disabled).toBe(true)
      expect(page.button.title).toBe(ZdrCopy.outside("cloud-computer", held))
      // It keeps its name, and the title, which differs from it, is read out as its description.
      expect(page.button.getAttribute("aria-label")).toBe("Run on my cloud computer")
      page.button.click()
      expect(shown.dialog).toBeUndefined()
      expect(words()).toEqual([])
    })

  test("a dialog already open sends nothing once the setting turns on", async () => {
    const [held, setHeld] = solid.createSignal<ZdrCopy.Hold>()
    const page = await composer({ shown: held, now: async () => held() })
    page.button.click()
    setHeld("on")
    expect(await page.start()).toEqual({ enabled: false, error: ZdrCopy.outside("cloud-computer", "on") })
    expect(words()).toEqual([])
  })

  test("the engine's own answer decides when the app has not heard of a change", async () => {
    const page = await composer({ shown: () => undefined, now: async () => "on" })
    page.button.click()
    expect(await page.start()).toEqual({ enabled: true, error: ZdrCopy.outside("cloud-computer", "on") })
    expect(words()).toEqual([])
  })

  test("with it off the prompt goes as before, naming its conversation for the main process", async () => {
    const page = await composer({ shown: () => undefined, now: async () => undefined })
    expect(page.button.disabled).toBe(false)
    expect(page.button.title).toBe("Run on my cloud computer")
    page.button.click()
    await page.start()
    expect(words()).toEqual([
      {
        kind: "start",
        size: "standard",
        jobMinutes: 60,
        prompt: "Tidy the docs",
        title: "Tidy the docs",
        session: "ses_fixture",
      },
    ])
  })
})
