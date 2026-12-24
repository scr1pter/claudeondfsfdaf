import { EventEmitter } from "node:events"
import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import type { BrowserWindow, WebContents, WebPreferences } from "electron"
import { liveViewPartition } from "./hosted-client"

// The rules on the page that shows the cloud computer's screen, installed for real on inert native edges: the live
// view window and the Cloud computer pane must both have every one of them. No Electron process or window is created.

const RUN = `hs_${"a".repeat(26)}`
const ORIGIN = "https://vh-abc-6080.sandbox.example"
const ELSEWHERE = "https://elsewhere.example/path?secret=1#more"
const TARGET = { url: `${ORIGIN}/#vt=vvt1.a.b`, origin: ORIGIN, mode: "view", session: RUN } as const

type Answer = { cancel?: boolean }
type Listener = (details: object, callback: (answer: Answer) => void) => void

class FakeSession extends EventEmitter {
  cleared = 0
  request?: (contents: unknown, permission: string, callback: (allowed: boolean) => void) => void
  check?: () => boolean
  listener?: Listener
  webRequest = { onBeforeRequest: (listener: Listener) => void (this.listener = listener) }
  setPermissionRequestHandler(handler: FakeSession["request"]) {
    this.request = handler
  }
  setPermissionCheckHandler(handler: FakeSession["check"]) {
    this.check = handler
  }
  clearStorageData() {
    this.cleared += 1
    return Promise.resolve()
  }
  /** Whether a request to `url` leaves this session. */
  sends(url: string) {
    const answers: Answer[] = []
    this.listener?.({ id: 1, url, method: "GET", resourceType: "mainFrame", webContentsId: 1 }, (answer) => {
      answers.push(answer)
    })
    if (answers.length !== 1) throw new Error("The session did not answer the request once.")
    return !answers[0]!.cancel
  }
}

// Electron answers one session for one partition, for as long as the app runs.
const sessions = new Map<string, FakeSession>()
function sessionOf(preferences: WebPreferences = {}) {
  const partition = preferences.partition ?? ""
  const known = sessions.get(partition) ?? new FakeSession()
  sessions.set(partition, known)
  return known
}

class FakeContents extends EventEmitter {
  loads: string[] = []
  open?: () => { action: string }
  constructor(readonly session: FakeSession) {
    super()
  }
  setWindowOpenHandler(handler: () => { action: string }) {
    this.open = handler
  }
  getURL() {
    return this.loads.at(-1) ?? ""
  }
  loadURL(url: string) {
    this.loads.push(url)
    return Promise.resolve()
  }
  isDestroyed() {
    return false
  }
  setIgnoreMenuShortcuts() {}
  setBackgroundColor() {}
  close() {
    this.emit("destroyed")
  }
}

const windows: FakeWindow[] = []
const pages: { contents: FakeContents; preferences: WebPreferences }[] = []
class FakeWindow extends EventEmitter {
  readonly id = 7
  readonly contentView = { addChildView() {}, removeChildView() {} }
  readonly webContents: FakeContents
  sent: unknown[][] = []
  destroyed = false
  held = false
  constructor(options: { webPreferences?: WebPreferences } = {}) {
    super()
    this.webContents = Object.assign(new FakeContents(sessionOf(options.webPreferences)), {
      getZoomFactor: () => 1,
      send: (...message: unknown[]) => void this.sent.push(message),
      isFocused: () => false,
    })
    windows.push(this)
    pages.push({ contents: this.webContents, preferences: options.webPreferences ?? {} })
  }
  getContentBounds() {
    return { x: 0, y: 0, width: 1000, height: 800 }
  }
  isDestroyed() {
    return this.destroyed
  }
  isFocused() {
    return true
  }
  isVisible() {
    return true
  }
  loadURL(url: string) {
    return this.webContents.loadURL(url)
  }
  setTitle() {}
  isMinimized() {
    return false
  }
  focus() {}
  /** A page can hold this up, with a `beforeunload` of its own. */
  close() {
    if (this.held) return
    this.destroy()
  }
  destroy() {
    this.destroyed = true
    this.emit("closed")
  }
}
class FakeView {
  readonly webContents: FakeContents
  constructor(options: { webPreferences: WebPreferences }) {
    this.webContents = Object.assign(new FakeContents(sessionOf(options.webPreferences)), { isFocused: () => false })
    pages.push({ contents: this.webContents, preferences: options.webPreferences })
  }
  setBackgroundColor() {}
  setBorderRadius() {}
  setVisible() {}
  setBounds() {}
}
mock.module("electron", () => ({
  app: { isPackaged: true, getPath: () => "/nonexistent" },
  BrowserWindow: FakeWindow,
  WebContentsView: FakeView,
  // Named by a module another file of the same run loads.
  shell: {},
}))
const logged: unknown[][] = []
mock.module("./logging", () => ({ write: (...line: unknown[]) => void logged.push(line) }))
const { endLiveViewControl, hardenLiveView, hostedPanes, openLiveViewWindow } = await import("./hosted-window")

afterAll(() => mock.restore())
afterEach(() => {
  Egress.configure(LocalPolicy.OFF)
  windows.splice(0).forEach((window) => window.close())
  sessions.clear()
  pages.length = 0
  logged.length = 0
})

const BOUNDS = { x: 0, y: 0, width: 640, height: 400 }
async function openPane(panes: ReturnType<typeof hostedPanes>, owner: FakeWindow) {
  const answer = await panes.open(
    owner as unknown as BrowserWindow,
    { id: RUN, mode: "view", bounds: BOUNDS },
    async (show) => {
      show(TARGET)
      return { ok: true }
    },
  )
  expect(answer).toEqual({ ok: true })
}

// Each way the screen is shown: its page, and what closes it.
const SHOWN = {
  async window() {
    openLiveViewWindow(TARGET)
    const window = windows.at(-1)!
    return { ...pages.at(-1)!, close: () => window.close() }
  },
  async pane() {
    const panes = hostedPanes()
    const owner = new FakeWindow()
    await openPane(panes, owner)
    return { ...pages.at(-1)!, close: () => panes.close(owner as unknown as BrowserWindow, RUN) }
  },
}

describe.each(["window", "pane"] as const)("the live view's rules in the %s", (kind) => {
  const show = async () => await SHOWN[kind]()

  test("every permission is denied, no window opens, no download starts and the title stays Vector's", async () => {
    const page = await show()
    const allowed: boolean[] = []
    for (const permission of ["media", "clipboard-read", "fullscreen", "notifications"])
      page.contents.session.request?.(page.contents, permission, (answer) => void allowed.push(answer))
    expect(allowed).toEqual([false, false, false, false])
    expect(page.contents.session.check?.()).toBe(false)
    expect(page.contents.open?.()).toEqual({ action: "deny" })
    expect(prevented(page.contents.session, "will-download")).toBe(true)
    expect(prevented(page.contents, "page-title-updated")).toBe(true)
  })

  test("the page goes nowhere but the viewer's own origin, and only the refused origin is logged", async () => {
    const page = await show()
    for (const event of ["will-navigate", "will-redirect", "will-frame-navigate"]) {
      expect([event, prevented(page.contents, event, `${ORIGIN}/viewer.js`)]).toEqual([event, false])
      expect(logged).toEqual([])
      expect([event, prevented(page.contents, event, ELSEWHERE)]).toEqual([event, true])
      expect(logged.splice(0)).toEqual([
        ["hosted", "kept a request out of the live view window", { origin: "https://elsewhere.example" }, "warn"],
      ])
    }
  })

  test("its session reaches that origin only, and nothing at all under Vector Local", async () => {
    const page = await show()
    expect(page.contents.loads).toEqual([TARGET.url])
    expect(page.contents.session.sends(`${ORIGIN}/`)).toBe(true)
    expect(page.contents.session.sends("wss://vh-abc-6080.sandbox.example/socket")).toBe(true)
    for (const url of [
      ELSEWHERE,
      "https://vectordev.ai/api/hosted/status",
      "http://127.0.0.1:4096/",
      "file:///etc/hosts",
    ])
      expect([url, page.contents.session.sends(url)]).toEqual([url, false])
    Egress.configure(LocalPolicy.resolve({ global: { enabled: true } }))
    expect(page.contents.session.sends(`${ORIGIN}/`)).toBe(false)
    expect(Egress.events({ blocked: true }).map((event) => event.source)).toContain("cloud-computer")
  })

  test("sandboxed, with no preload, in memory, and cleared as it closes", async () => {
    const page = await show()
    expect(page.preferences).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      devTools: false,
    })
    expect("preload" in page.preferences).toBe(false)
    expect(page.preferences.partition).toBe(`${liveViewPartition(RUN)}${kind === "pane" ? "-pane-7" : ""}`)
    expect(page.contents.session.cleared).toBe(0)
    page.close()
    expect(page.contents.session.cleared).toBe(1)
  })
})

test("asking for the window again loads the new link in the one that is open", () => {
  openLiveViewWindow(TARGET)
  openLiveViewWindow({ ...TARGET, url: `${ORIGIN}/#vt=vvt1.c.d`, mode: "control" })
  expect(windows).toHaveLength(1)
  expect(pages[0]!.contents.loads).toEqual([TARGET.url, `${ORIGIN}/#vt=vvt1.c.d`])
  openLiveViewWindow({ ...TARGET, url: "https://elsewhere.example/" })
  expect(pages[0]!.contents.loads).toHaveLength(2)
})

test("ending control closes the run's window only while it can type", () => {
  expect(endLiveViewControl(RUN)).toBe(false)
  openLiveViewWindow(TARGET)
  expect(endLiveViewControl(RUN)).toBe(false)
  openLiveViewWindow({ ...TARGET, mode: "control" })
  for (const other of [`hs_${"b".repeat(26)}`, undefined, { id: RUN }]) expect(endLiveViewControl(other)).toBe(false)
  expect(windows[0]!.destroyed).toBe(false)
  // Whatever the page in it wants.
  windows[0]!.held = true
  expect(endLiveViewControl(RUN)).toBe(true)
  expect(windows[0]!.destroyed).toBe(true)
  expect(endLiveViewControl(RUN)).toBe(false)
  // Back to watching, the same window stays.
  openLiveViewWindow({ ...TARGET, mode: "control" })
  openLiveViewWindow(TARGET)
  expect(endLiveViewControl(RUN)).toBe(false)
})

test("a session used again has one download rule and only the newest page's origin", () => {
  const session = new FakeSession()
  for (const origin of ["https://one.example", "https://two.example", "https://three.example"]) {
    const contents = new FakeContents(session)
    const unregister = hardenLiveView(contents as unknown as WebContents, origin)
    expect(session.listenerCount("will-download")).toBe(1)
    expect([session.sends(`${origin}/`), session.sends("https://four.example/")]).toEqual([true, false])
    unregister()
    // Until the next page, a download that is still on its way is refused too.
    expect(prevented(session, "will-download")).toBe(true)
  }
})

test("a pane's state goes to its own window's page, on one channel", async () => {
  const panes = hostedPanes()
  const owner = new FakeWindow()
  const other = new FakeWindow()
  await openPane(panes, owner)
  expect(owner.sent).toEqual([["hosted-pane-changed", { id: RUN, mode: "view", phase: "connecting" }]])
  expect(other.sent).toEqual([])
  panes.closeAll(owner as unknown as BrowserWindow)
})

function prevented(emitter: EventEmitter, event: string, url?: string) {
  const details = { url, prevented: false, preventDefault: () => void (details.prevented = true) }
  emitter.emit(event, details)
  return details.prevented
}
