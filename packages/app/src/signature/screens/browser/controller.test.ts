import { afterEach, expect, mock, test } from "bun:test"

// The browser's own controller over a desktop that answers as the main process does, with Solid's browser build, whose
// effects run. The session's contexts say nothing here but for one message that was sent, in the last test.
const browserSolid = "solid-js/dist/solid.js"
const solid: typeof import("solid-js") = await import(browserSolid)
mock.module("solid-js", () => solid)
const browserStore = "solid-js/store/dist/store.js"
const store: typeof import("solid-js/store") = await import(browserStore)
mock.module("solid-js/store", () => store)

const nothing = () => undefined
mock.module("@solidjs/router", () => ({ useLocation: () => ({ pathname: "/server/c2VydmVy/session/ses_a" }) }))
mock.module("@vectordevai/ui/context/dialog", () => ({ useDialog: () => ({}) }))
mock.module("@/context/command", () => ({ useCommand: () => ({ trigger: nothing }) }))
mock.module("@/context/permission", () => ({
  usePermission: () => ({ autoResponds: () => false, settle: async () => true }),
}))
const stops: unknown[] = []
const computer = { supported: true, command: async (...command: unknown[]) => void stops.push(command) }
mock.module("@/context/platform", () => ({ usePlatform: () => ({ openLink: nothing, computer }) }))
mock.module("@/context/prompt", () => ({ usePrompt: () => ({}) }))
const given: unknown[] = []
const off = { response: { ok: true }, data: { enabled: false, models: [], held: [] } }
mock.module("@/context/sdk", () => ({
  useSDK: () => () => ({
    directory: "/work",
    client: {
      session: {
        abort: async (input: unknown) => (stops.push(input), {}),
        promptAsync: async (input: unknown) => (given.push(input), {}),
      },
      zdr: { get: async () => off },
    },
  }),
}))
const messages: Record<string, object[]> = {}
mock.module("@/context/sync", () => ({
  useSync: () => () => ({
    data: { message: messages, part: {}, permission: {}, question: {}, session_working: () => false },
    session: { get: () => undefined },
  }),
}))
mock.module("@/features/onboarding/onboarding-progress", () => ({ setOnboardingFlag: nothing }))
mock.module("@/pages/session/preview-panel", () => ({
  openPanels: new Map<string, number>(),
  PREVIEW_PROBE_PORTS: [],
  PREVIEW_URL_STORAGE_PREFIX: "preview:",
  probePreviewUrl: async () => false,
}))
mock.module("@/utils/toast", () => ({ showToast: nothing }))
mock.module("./use-dev-servers", () => ({ createDevServers: () => ({ elsewhere: () => false }) }))

const NOTES = "http://localhost:3000/notes"
const desktop = {
  page: { id: "tab_1", url: NOTES, title: "Notes", active: true, loading: false, private: false },
  tell: undefined as undefined | ((event: object) => void),
  act: undefined as undefined | ((event: object) => void),
  commands: [] as string[],
  goes(url: string) {
    desktop.page.url = url
    desktop.tell?.({ contextId: "ses_a", tabId: "tab_1", url, title: "Notes", loading: false })
  },
}
const saved = () => localStorage.getItem("preview:ses_a")
const loaded = { create: undefined as unknown as typeof import("./controller").createBrowserController }
// At the top of the file, not in a hook: a busy machine may need longer to load the app than a hook has.
{
  window.api = {
    runBrowserAgent: async (input: { command: string; shared?: boolean }) => {
      desktop.commands.push(input.command)
      if (input.command === "setShared") {
        desktop.page.private = !input.shared
        // The page event comes before the answer, and does not say that the page is private.
        desktop.goes(desktop.page.url)
      }
      const { private: hidden, ...page } = desktop.page
      return { ok: true, tabs: [hidden ? { ...page, private: true } : page] }
    },
    onBrowserAgentPageEvent: (tell: (event: object) => void) => {
      desktop.tell = tell
      return nothing
    },
    onBrowserAgentActivity: (act: (event: object) => void) => {
      desktop.act = act
      return nothing
    },
  } as unknown as typeof window.api
  loaded.create = (await import("./controller")).createBrowserController
}
const running: { end?: () => void } = {}
afterEach(() => {
  running.end?.()
  localStorage.clear()
  desktop.commands.length = 0
})
const shows = async () => {
  const browser = solid.createRoot((dispose) => {
    running.end = dispose
    return loaded.create({
      ctx: { t: (key: string) => key, session: { id: "ses_a" } },
      contextId: "ses_a",
      sessionKey: "ses_a",
    } as unknown as Parameters<typeof loaded.create>[0])
  })
  await Bun.sleep(20)
  desktop.goes(NOTES)
  return browser
}

test("a page made Private leaves no address to open again as a shared page", async () => {
  const browser = await shows()
  expect(saved()).toBe(NOTES)
  browser.share(false)
  await Bun.sleep(20)
  expect(browser.private()).toBe(true)
  expect(saved()).toBeNull()
  desktop.goes("http://localhost:3000/notes/2")
  expect(saved()).toBeNull()
  // Shared again, it opens again as before.
  browser.share(true)
  await Bun.sleep(20)
  expect(saved()).toBe("http://localhost:3000/notes/2")
})

test("a page another window takes leaves a blank tab here, and choosing its tab takes it back", async () => {
  const browser = await shows()
  const act = (here: boolean) =>
    desktop.act?.({
      contextId: "ses_a",
      url: NOTES,
      title: "Notes",
      tabs: 1,
      busy: false,
      shown: true,
      closed: false,
      here,
    })
  act(true)
  expect(browser.blank()).toBe(false)
  // Its view stands in the other window now: without a word there would be nothing here under the page's own tab.
  act(false)
  expect(browser.blank()).toBe(true)
  expect(browser.tabs()).toHaveLength(1)
  await Bun.sleep(20)
  desktop.commands.length = 0
  browser.pick(browser.tabs()[0]!)
  await Bun.sleep(20)
  expect(browser.blank()).toBe(false)
  expect(desktop.commands).toContain("attach")
})

test("the pane's Stop stops this computer's mouse and keyboard before the engine is asked", async () => {
  const browser = await shows()
  stops.length = 0
  browser.stop()
  expect(stops).toEqual([["stop", { sessionID: "ses_a" }], { sessionID: "ses_a" }])
})

test("Stop right after Give back keeps the page with the user, and Vector does not start again", async () => {
  messages.ses_a = [{ id: "msg_1", role: "user", time: { created: 1 }, agent: "build", model: {} }]
  const browser = await shows()
  browser.takeOver()
  await Bun.sleep(20)
  browser.giveBack()
  browser.stop()
  await Bun.sleep(20)
  expect(given).toEqual([])
  browser.giveBack()
  await Bun.sleep(20)
  expect(given).toHaveLength(1)
})
