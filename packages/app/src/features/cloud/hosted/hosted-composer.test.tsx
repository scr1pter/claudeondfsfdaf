import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { createVectorClient } from "@vectordevai/sdk/v2/client"
import type { JSX } from "solid-js"
import type { DialogRunOnCloudComputer, HostedRunButton, useHostedComputer } from "./hosted-composer"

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

/** What the engine answers to GET /zdr; undefined: it answers nothing usable. */
const engine = { enabled: false as boolean | undefined, asked: 0 }
/** The conversation the button stands in, and whether it started under zero data retention. */
const chat = { started: false, read: true }
const status = () => ({
  enabled: engine.enabled,
  web: true,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
  models: [],
})
const flags = { backgroundSubagents: true, zeroDataRetention: true }
const client = createVectorClient({
  baseUrl: "http://127.0.0.1:9",
  fetch: (async (request: Request) => {
    const path = new URL(request.url).pathname
    if (path === "/experimental/capabilities") return Response.json(flags)
    if (path !== "/zdr") return Response.json({}, { status: 404 })
    engine.asked++
    return engine.enabled === undefined ? Response.json({}, { status: 500 }) : Response.json(status())
  }) as unknown as typeof fetch,
})
const server = { type: "http", http: { url: "http://127.0.0.1:9" } }
const sync = {
  capabilities: () => ({ ...flags, answered: true }),
  capabilitiesState: () => "answered",
  rereadCapabilities: async () => undefined,
  session: {
    get: () => (chat.read ? { id: "ses_fixture", metadata: chat.started ? { "vector.zdr": true } : {} } : undefined),
    resolve: async () => undefined,
  },
}
const sdk = { client, server, event: { listen: () => () => undefined } }
/** Whether Vector Local lets the job go, asked last. */
const local = { shut: false, asked: 0 }
const toasts: string[] = []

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
let Dialog: typeof DialogRunOnCloudComputer
let Button: typeof HostedRunButton
let hostedComputer: typeof useHostedComputer

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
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
  mock.module("@/context/sdk", () => ({ useSDK: () => () => ({ client }) }))
  mock.module("@/context/server-sdk", () => ({ useServerSDK: () => () => sdk }))
  mock.module("@/context/server-sync", () => ({ useServerSync: () => () => sync }))
  mock.module("@/context/server", () => ({
    useServer: () => ({ current: server }),
    ServerConnection: { key: () => "server" },
  }))
  mock.module("@/context/global", () => ({
    useGlobal: () => ({ servers: { list: () => [server] }, ensureServerCtx: () => ({ sdk, sync }) }),
  }))
  mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
  mock.module("@/signature/flag", () => ({ useSignature: () => () => false, readSignatureMirror: () => false }))
  // The new design's parts, which this one does not draw.
  mock.module("@/signature/frame/doors", () => ({ hasDoor: () => false, openDoor: () => undefined }))
  mock.module("./signature-hosted-bar", () => ({ SignatureHostedBar: () => undefined }))
  mock.module("@/features/local/use-cloud-in-local", () => ({
    useCloudInLocal: () => async () => {
      local.asked++
      return local.shut
    },
  }))
  mock.module("@/vector-account", () => ({ onCodiumChange: () => () => undefined }))
  mock.module("@/utils/toast", () => ({
    showToast: (toast: { title: string }) => void toasts.push(toast.title),
  }))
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
  Dialog = module.DialogRunOnCloudComputer
  hostedComputer = module.useHostedComputer
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
  sent.length = 0
  toasts.length = 0
  shown.dialog = undefined
  Object.assign(engine, { enabled: false, asked: 0 })
  Object.assign(chat, { started: false, read: true })
  Object.assign(local, { shut: false, asked: 0 })
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

/** The composer's button for one conversation, and the dialog it opens. */
async function composer(off?: string) {
  const root = document.createElement("div")
  document.body.append(root)
  const mount = (render: () => JSX.Element) => cleanups.push(web.render(render, root))
  mount(() => {
    const computer = hostedComputer(() => "ses_fixture")
    return Button({
      computer,
      get off() {
        return off
      },
      onRun: () => void (shown.dialog = () => Dialog({ computer, prompt: "Tidy the docs" })),
    })
  })
  await Bun.sleep(20)
  return {
    button: root.querySelector<HTMLButtonElement>('[data-action="prompt-hosted"]')!,
    open: async () => {
      mount(shown.dialog!)
      await Bun.sleep(20)
    },
    start: async () => {
      const start = [...root.querySelectorAll("button")].findLast((item) => item.textContent?.trim() === "Start")!
      expect(start.disabled).toBe(false)
      start.click()
      await Bun.sleep(40)
    },
  }
}

const job = {
  kind: "start",
  size: "standard",
  jobMinutes: 60,
  prompt: "Tidy the docs",
  title: "Tidy the docs",
  session: "ses_fixture",
}

describe("Run on my cloud computer under zero data retention", () => {
  test("the button says why it would refuse, and can still be pressed to ask the engine again", async () => {
    const why = ZdrCopy.outside("cloud-computer", "on")
    const page = await composer(why)
    expect(page.button.disabled).toBe(false)
    expect(page.button.title).toBe(why)
    // It keeps its name, and the title, which differs from it, is read out as its description.
    expect(page.button.getAttribute("aria-label")).toBe("Run on my cloud computer")
  })

  for (const [hold, said, set] of [
    ["on, also with the web let in", "vxs.commands.cloud.zdr", () => (engine.enabled = true)],
    ["off now, in a conversation that started under it", "vxs.commands.cloud.zdr.started", () => (chat.started = true)],
    ["not known", "vxs.commands.cloud.unread", () => (engine.enabled = undefined)],
    ["off, in a conversation that was not read", "vxs.commands.cloud.unread", () => (chat.read = false)],
  ] as const)
    test(`Start sends nothing while it is ${hold}, and says so`, async () => {
      set()
      const page = await composer()
      page.button.click()
      await page.open()
      await page.start()
      expect(words()).toEqual([])
      expect(toasts.filter((title) => title !== "vxs.commands.cloud.checking")).toEqual([said])
      expect(local.asked).toBe(0)
    })

  test("the engine's own answer decides when the app has not heard of a change", async () => {
    const page = await composer()
    page.button.click()
    await page.open()
    engine.enabled = true
    await page.start()
    expect(words()).toEqual([])
    expect(toasts).toEqual(["vxs.commands.cloud.zdr"])
  })

  test("with it off the prompt goes as before, naming its conversation for the main process", async () => {
    const page = await composer()
    expect(page.button.title).toBe("Run on my cloud computer")
    page.button.click()
    await page.open()
    await page.start()
    expect(words()).toEqual([job])
    expect(toasts).toEqual([])
    expect(local.asked).toBe(1)
  })

  test("Vector Local is asked last, and keeps the job too", async () => {
    local.shut = true
    const page = await composer()
    page.button.click()
    await page.open()
    const asked = engine.asked
    await page.start()
    expect(engine.asked).toBeGreaterThan(asked)
    expect(local.asked).toBe(1)
    expect(words()).toEqual([])
  })
})
