import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { HostedBar as Bar, HostedComputer } from "./hosted-composer"
import type { CloudCards as Cards } from "../../../signature/screens/tasks/cloud-cards"
import { keptView, type HostedSession, type HostedStatus } from "./hosted-model"

// The cloud computer's two-step buttons, in today's bar, the new design's bar and the card in Tasks: the real
// components over a computer that only notes what it is asked. Bun does not run Vite's Solid JSX transform, so they are
// compiled with the same installed preset; the app's contexts (language, servers, frame) are stand-ins.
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

const nothing = () => undefined
const design = { signature: false }
mock.module("@/signature/flag", () => ({
  useSignature: () => () => design.signature,
  readSignatureMirror: () => design.signature,
}))
mock.module("@/context/language", () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
mock.module("@/context/global", () => ({ useGlobal: () => ({ servers: { list: () => [] } }) }))
mock.module("@/context/platform", () => ({ usePlatform: () => ({}), PlatformProvider: nothing }))
mock.module("@/context/sdk", () => ({ useSDK: nothing }))
mock.module("@/context/server-sdk", () => ({ useServerSDK: nothing }))
mock.module("@/context/server", () => ({ ServerConnection: { key: () => "server" } }))
mock.module("@/context/sync", () => ({ useSync: () => () => ({ data: { session_working: () => false } }) }))
mock.module("@/features/local/use-cloud-in-local", () => ({ useCloudInLocal: nothing }))
mock.module("@/features/zdr/use-zdr", () => ({
  useZdrStatus: () => ({
    known: () => "read",
    answer: () => "off",
    hold: nothing,
    guest: () => false,
    ensure: async () => undefined,
  }),
}))
mock.module("@/vector-account", () => ({ onCodiumChange: () => nothing }))
mock.module("@/pages/session/session-layout", () => ({ useSessionLayout: nothing }))
mock.module("@/signature/composer/docks", () => ({ SignatureWorkLine: nothing }))
mock.module("@/signature/data/sample", () => ({ signatureSample: () => ({}) }))
mock.module("@/signature/frame/doors", () => ({ openDoor: nothing, hasDoor: () => false }))
mock.module("@/signature/frame/frame-context", () => ({ useFrameContext: () => ({ has: () => false }) }))
mock.module("@/signature/header/panels-button", () => ({ useSidePanelState: () => () => ({ open: false }) }))
mock.module("@/signature/registry/panels", () => ({ panelCommand: (id: string) => id }))
mock.module("@/signature/screens/tasks/hands-card", () => ({ From: nothing }))
mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => ({ show: nothing }) }))

let HostedBar: typeof Bar
let CloudCards: typeof Cards
const cleanups: (() => void)[] = []

// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  Bun.plugin({
    name: "hosted bar Solid DOM fixture",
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
  HostedBar = (await import("./hosted-composer")).HostedBar
  CloudCards = (await import("../../../signature/screens/tasks/cloud-cards")).CloudCards
}
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  document.body.replaceChildren()
})
afterAll(() => {
  Bun.plugin.clearAll()
  mock.restore()
})

const run: HostedSession = {
  id: `hs_${"a".repeat(26)}`,
  state: "running",
  computer: 1,
  size: "standard",
  createdAt: Date.now(),
  deadline: Date.now() + 3_600_000,
}
const ended = {
  available: true,
  onHold: false,
  sessions: [],
  kept: { state: "open", until: Date.now() + 5 * 86_400_000, disks: [{ computer: 1 }] },
} as unknown as HostedStatus

function computer(input: { live?: HostedSession[]; status?: HostedStatus }) {
  const asked: string[] = []
  const [live, setLive] = solid.createSignal(input.live ?? [])
  const value = {
    platform: { hosted: {} },
    live,
    status: () => input.status,
    kept: () => keptView(input.status),
    failure: nothing,
    overnight: () => false,
    run: nothing,
    running: nothing,
    sessionID: () => "ses_1",
    chat: () => ({ server: "server", session: undefined }),
    refresh: async () => void setLive([]),
    request: async (body: { kind: string }) => {
      asked.push(body.kind)
      return { ok: true, body: { session: run } }
    },
  } as unknown as HostedComputer
  return { asked, value }
}

/** The button under the pointer, which may be another one after the first click, as in the browser. */
const press = (words: RegExp, clicks: number) => {
  const button = [...document.querySelectorAll("button")].find((item) => words.test(item.textContent ?? ""))
  if (!button) throw new Error(`No button says ${words}: ${document.body.textContent}`)
  button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: clicks }))
}

const places = [
  { name: "today's bar", signature: false, view: (value: HostedComputer) => HostedBar({ computer: value }) },
  { name: "the new design's bar", signature: true, view: (value: HostedComputer) => HostedBar({ computer: value }) },
  {
    name: "the card in Tasks",
    signature: true,
    view: (value: HostedComputer) =>
      CloudCards({ computer: value, stops: [], onStops: () => undefined, onOpen: nothing }),
  },
]
const mount = (place: (typeof places)[number], value: HostedComputer) => {
  design.signature = place.signature
  const host = document.createElement("div")
  document.body.append(host)
  cleanups.push(web.render(() => place.view(value), host))
}

for (const place of places)
  test(`a double click on Stop asks and does not answer, in ${place.name}`, async () => {
    const fake = computer({ live: [run] })
    mount(place, fake.value)
    press(/^(Stop|.*\.stop)$/, 1)
    press(/^(Stop now|.*\.stopNow)$/, 2)
    await Bun.sleep(0)
    expect(fake.asked).toEqual([])
    press(/^(Stop now|.*\.stopNow)$/, 1)
    await Bun.sleep(0)
    expect(fake.asked).toEqual(["stop"])
  })

for (const place of places.slice(0, 2))
  test(`a double click on Download your files does not start the computer, in ${place.name}`, async () => {
    const fake = computer({ status: ended })
    mount(place, fake.value)
    press(/^Download your files$/, 1)
    press(/^(Start the computer|.*\.kept\.start)$/, 2)
    await Bun.sleep(0)
    expect(fake.asked).toEqual([])
    press(/^(Start the computer|.*\.kept\.start)$/, 1)
    await Bun.sleep(0)
    expect(fake.asked).toEqual(["download-start"])
  })

for (const place of places.slice(0, 2))
  test(`a double click on Cancel keeps the offer, in ${place.name}`, async () => {
    mount(place, computer({ status: ended }).value)
    press(/^Download your files$/, 1)
    press(/^(Cancel|.*\.kept\.cancel)$/, 1)
    press(/^(Not now|.*\.kept\.later)$/, 2)
    expect(document.body.textContent).toMatch(/Your cloud computer.s files/)
  })
