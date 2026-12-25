import { describe, expect, jest, mock, spyOn, test } from "bun:test"
import type { BrowserAgentInput } from "../preload/types"
import { parseBrowserAgentInput } from "./browser-bridge-input"
import { hasNativeView } from "./native-views"
import { AUTOMATION_SETTLE_MS } from "./browser-navigation-policy"
import { drawn, fieldValue } from "./browser-page"

// The agent browser's hosting, tabs, request log, settling and navigation rules, against a stand-in for Electron's
// windows, views, pages and sessions. What only a real Electron run shows (a page painting and being captured in the
// hidden park window, dialogs answered by Chromium) is left to the desktop smoke. Bun keeps a module mock for the rest of
// a run; the desktop suite runs each file in its own process.

// A listener of any shape, as Electron's events take.
type Listener = { listener(...input: unknown[]): unknown }["listener"]

class Emitter {
  readonly listeners = new Map<string, Listener[]>()
  on(event: string, listener: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
    return this
  }
  once(event: string, listener: Listener) {
    const wrapped = (...input: unknown[]) => {
      this.removeListener(event, wrapped)
      return listener(...input)
    }
    return this.on(event, wrapped)
  }
  removeListener(event: string, listener: Listener) {
    this.listeners.set(
      event,
      (this.listeners.get(event) ?? []).filter((item) => item !== listener),
    )
    return this
  }
  emit(event: string, ...input: unknown[]) {
    ;(this.listeners.get(event) ?? []).forEach((listener) => listener(...input))
  }
}

class FakeSession extends Emitter {
  readonly web = new Map<string, Listener>()
  readonly webRequest = {
    onSendHeaders: (listener: Listener) => void this.web.set("sendHeaders", listener),
    onCompleted: (listener: Listener) => void this.web.set("completed", listener),
    onErrorOccurred: (listener: Listener) => void this.web.set("errorOccurred", listener),
  }
  setPermissionRequestHandler() {}
  setPermissionCheckHandler() {}
}

// An Electron event a listener may prevent.
const preventable = <T extends object>(details: T) => {
  const state = { prevented: false }
  return Object.assign(details, {
    preventDefault: () => {
      state.prevented = true
    },
    prevented: () => state.prevented,
  })
}

const ids = { contents: 0, request: 0 }
// While set, a new tab's debugger cannot attach, as when developer tools hold it.
const debuggers = { refuse: false }
const zooms = new Map<string, number>()
// Addresses that give no page: an error page comes instead, or the page there stays, as for a download. These hold for
// every page made while they are set; a page may be given its own.
const gives = new Map<string, "error" | "nothing">()

// The debugger a tab's file chooser interception drives: it records what it was sent and can deliver an event.
class FakeDebugger extends Emitter {
  attached = false
  constructor(private readonly hasPage: () => boolean) {
    super()
  }
  readonly sent: { method: string; params?: unknown }[] = []
  attach() {
    if (debuggers.refuse) throw new Error("Another debugger is already attached")
    this.attached = true
  }
  detach() {
    this.attached = false
  }
  isAttached() {
    return this.attached
  }
  async sendCommand(method: string, params?: unknown) {
    // As measured in Electron: asked before a tab's first page, this is never answered and does nothing.
    if (/^Emulation\.set(Device|EmulatedMedia)/.test(method) && !this.hasPage())
      return new Promise<never>(() => undefined)
    this.sent.push({ method, ...(params === undefined ? {} : { params }) })
    return method === "Page.addScriptToEvaluateOnNewDocument" ? { identifier: String(this.sent.length) } : {}
  }
  /** Which of a page's print and copy reach the system, by what the debugger has every page run before its scripts. */
  reaches() {
    const removed = this.sent.flatMap((item) =>
      item.method === "Page.removeScriptToEvaluateOnNewDocument" ? [(item.params as { identifier: string }).identifier] : [],
    )
    const reached: string[] = []
    class Document {
      execCommand(command: string) {
        return reached.push(command) > 0
      }
    }
    const win: Record<string, unknown> = { Document, location: { href: "" }, print: () => void reached.push("print") }
    win.top = win
    this.sent.forEach((item, index) => {
      if (item.method !== "Page.addScriptToEvaluateOnNewDocument" || removed.includes(String(index + 1))) return
      expect(item.params).toMatchObject({ runImmediately: true })
      new Function("window", (item.params as { source: string }).source)(win)
    })
    ;(win.print as () => void)()
    new Document().execCommand("copy")
    return reached
  }
}

class FakeContents extends Emitter {
  readonly id = ++ids.contents
  readonly debugger = new FakeDebugger(() => this.url !== "")
  url = ""
  title = ""
  loading = false
  destroyed = false
  history: string[] = []
  index = -1
  added = 0
  openHandler?: Listener
  /** Where a load of a URL is redirected to, before it commits. */
  readonly redirects = new Map<string, { url: string; isMainFrame: boolean }>()
  /** What the page's own world hands back when Vector drains its issues and dialogs. */
  drain: unknown
  readonly inputs: { type: string; keyCode?: string; modifiers?: string[] }[] = []
  /** Whether Chromium draws the page while no focus emulation tells it so; undefined where a test does not care. */
  drawn?: boolean
  readonly navigationHistory = {
    canGoBack: () => this.index > 0,
    canGoForward: () => this.index < this.history.length - 1,
    clear: () => {
      this.history = [this.url]
      this.index = 0
    },
    getActiveIndex: () => this.index,
    getEntryAtIndex: (index: number) => ({ url: this.history[index]!, title: "" }),
    goToIndex: (index: number) => this.traverse(index - this.index),
    // As a browser's button does, past the pages another added without a click.
    goBack: () => this.traverse(-1 - this.added),
    goForward: () => this.traverse(1),
  }
  setWindowOpenHandler(handler: Listener) {
    this.openHandler = handler
  }
  readonly gives = new Map(gives)
  async loadURL(url: string) {
    this.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url })
    if (this.gives.get(url) === "nothing") throw new Error(`ERR_FAILED (-2) loading '${url}'`)
    if (this.gives.get(url) === "error") {
      Object.assign(this, { url, title: "" })
      this.emit("did-fail-provisional-load", {}, -102, "ERR_CONNECTION_REFUSED", url, true)
      this.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", url, true)
      throw new Error(`ERR_CONNECTION_REFUSED (-102) loading '${url}'`)
    }
    const redirect = this.redirects.get(url)
    if (redirect) {
      const event = preventable({ url: redirect.url, isMainFrame: redirect.isMainFrame })
      this.emit("will-redirect", event)
      if (event.prevented()) throw new Error(`ERR_FAILED (-2) loading '${url}'`)
    }
    this.commit(redirect?.isMainFrame ? redirect.url : url)
  }
  commit(url: string) {
    this.history = [...this.history.slice(0, this.index + 1), url]
    this.index = this.history.length - 1
    this.url = url
    this.emit("did-navigate", {}, url)
    this.emit("did-stop-loading")
  }
  traverse(step: number) {
    this.index += step
    this.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: this.history[this.index] })
    this.url = this.history[this.index]!
    setTimeout(() => {
      this.emit("did-navigate", {}, this.url)
      this.emit("did-stop-loading")
    }, 30)
  }
  reload() {
    this.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: this.url })
    setTimeout(() => {
      this.emit("did-navigate", {}, this.url)
      this.emit("did-stop-loading")
    }, 30)
  }
  isLoading() {
    return this.loading
  }
  /** Undefined: the page itself is what loads. */
  frameOnly?: boolean
  isLoadingMainFrame() {
    return this.loading && !this.frameOnly
  }
  stops = 0
  stop() {
    this.stops++
    this.loading = false
    this.emit("did-stop-loading")
  }
  crashed = false
  isCrashed() {
    return this.crashed
  }
  focused = false
  isFocused() {
    return this.focused
  }
  getURL() {
    return this.url
  }
  getTitle() {
    return this.title
  }
  isDestroyed() {
    return this.destroyed
  }
  close() {
    this.destroyed = true
    this.emit("destroyed")
  }
  focus() {}
  sendInputEvent(event: { type: string; keyCode?: string; modifiers?: string[] }) {
    this.inputs.push(event)
  }
  /** As Electron keeps it: by the page's host, for every page on it. */
  get zoom() {
    return zooms.get(this.host()) ?? 1
  }
  set zoom(zoom: number) {
    zooms.set(this.host(), zoom)
  }
  host() {
    return URL.canParse(this.url) ? new URL(this.url).hostname : ""
  }
  getZoomFactor() {
    return this.zoom
  }
  setZoomFactor(zoom: number) {
    this.zoom = zoom
  }
  async capturePage() {
    return { toDataURL: () => "data:image/png;base64,iVBORw0KGgo=" }
  }
  async executeJavaScript(code: string) {
    if (code.includes("const issues = window.__vectorAgentIssues")) return this.drain
    return undefined
  }
  async executeJavaScriptInIsolatedWorld(_world: number, scripts: { code: string }[]) {
    if (!scripts[0]!.code.startsWith(`(${drawn.toString()})`) || this.drawn === undefined) return undefined
    return this.drawn || this.emulated()
  }
  emulated() {
    const last = this.debugger.sent.findLast((item) => item.method === "Emulation.setFocusEmulationEnabled")
    return (last?.params as { enabled?: boolean } | undefined)?.enabled === true
  }
}

const views: FakeView[] = []
class FakeView {
  readonly page: FakeContents
  /** As Electron does: a view has none once its page is gone, whatever the types say. */
  get webContents() {
    return this.page.destroyed ? (undefined as unknown as FakeContents) : this.page
  }
  bounds?: unknown
  radius = 0
  visible = true
  constructor(readonly options: { webPreferences: Record<string, unknown> }) {
    this.page = new FakeContents()
    views.push(this)
  }
  background?: string
  setBackgroundColor(color: string) {
    this.background = color
  }
  setBounds(bounds: unknown) {
    this.bounds = bounds
  }
  setBorderRadius(radius: number) {
    this.radius = radius
  }
  setVisible(visible: boolean) {
    this.visible = visible
  }
  getVisible() {
    return this.visible
  }
}

const windows: FakeWindow[] = []
class FakeWindow extends Emitter {
  readonly children = new Set<FakeView>()
  readonly contentView = {
    addChildView: (view: FakeView) => void this.children.add(view),
    removeChildView: (view: FakeView) => void this.children.delete(view),
  }
  readonly sent: { channel: string; payload: { contextId: string; url: string } }[] = []
  readonly webContents = {
    send: (channel: string, payload: { contextId: string; url: string }) => void this.sent.push({ channel, payload }),
    getZoomFactor: () => this.zoom,
  }
  zoom = 1
  destroyed = false
  constructor(readonly options?: Record<string, unknown>) {
    super()
    windows.push(this)
  }
  isDestroyed() {
    return this.destroyed
  }
  shown = true
  minimized = false
  focused = true
  isVisible() {
    return this.shown
  }
  isMinimized() {
    return this.minimized
  }
  isFocused() {
    return this.focused
  }
  destroy() {
    this.destroyed = true
  }
}

const partitions = new Map<string, FakeSession>()
const senders = new Map<unknown, FakeWindow>()
const electron = {
  BrowserWindow: Object.assign(FakeWindow, { fromWebContents: (sender: unknown) => senders.get(sender) }),
  WebContentsView: FakeView,
  session: {
    fromPartition: (name: string) => {
      const existing = partitions.get(name) ?? new FakeSession()
      partitions.set(name, existing)
      return existing
    },
  },
}
mock.module("electron", () => ({ default: electron, ...electron }))

const agent = await import("./browser-agent")
const run = (input: BrowserAgentInput, event?: unknown) =>
  agent.runBrowserAgent(event as Parameters<typeof agent.runBrowserAgent>[0], input)
// A Preview panel in a window of its own, at zoom 1.
const panel = () => {
  const window = new FakeWindow()
  const sender = window.webContents
  senders.set(sender, window)
  return { event: { sender }, window }
}
const park = () => windows.find((window) => window.options?.show === false && !window.destroyed)
const latest = () => views.at(-1)!
const session = () => partitions.get("persist:vector-browser")!
const BOUNDS = { x: 10, y: 20, width: 900, height: 700 }
const PARK = { x: 0, y: 0, width: 1280, height: 800 }

describe("hosting the agent browser", () => {
  test("a page no Preview shows waits in a hidden park window at a real size, and moves into the Preview and back", async () => {
    const first = await run({ contextId: "ses_park", command: "openUrl", url: "http://localhost:3000/" })
    expect(first.ok).toBe(true)
    const view = latest()
    // Pages keep running unseen; dialogs are answered at once; no File System Access picker opens; a page that goes full
    // screen fills its own view and leaves the window it is in as it is.
    expect(view.options.webPreferences).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      disableDialogs: true,
      disableHtmlFullscreenWindowResize: true,
      disableBlinkFeatures: "FileSystemAccessLocal",
    })
    const host = park()!
    expect(host.options).toMatchObject({ show: false, focusable: false, skipTaskbar: true, width: 1280, height: 800 })
    const preferences = host.options!.webPreferences as { partition: string; backgroundThrottling: boolean }
    expect(preferences.backgroundThrottling).toBe(false)
    // Its own page loads nothing and keeps nothing on disk.
    expect(preferences.partition.startsWith("persist:")).toBe(false)
    expect(host.children.has(view)).toBe(true)
    expect(view.bounds).toEqual(PARK)
    expect(first.viewport).toEqual(PARK)
    expect((await run({ contextId: "ses_park", command: "takeScreenshot" })).screenshotDataUrl).toContain("base64,i")

    const { event, window } = panel()
    await run({ contextId: "ses_park", command: "attach", bounds: BOUNDS }, event)
    expect(window.children.has(view)).toBe(true)
    expect(host.children.has(view)).toBe(false)
    expect(view.bounds).toEqual(BOUNDS)
    expect(view.visible).toBe(true)
    expect((await run({ contextId: "ses_park", command: "wait", milliseconds: 0 })).viewport).toEqual(BOUNDS)

    await run({ contextId: "ses_park", command: "detach" }, event)
    expect(window.children.has(view)).toBe(false)
    expect(park()!.children.has(view)).toBe(true)
    expect(view.bounds).toEqual(PARK)
    expect(view.visible).toBe(true)
    expect((await run({ contextId: "ses_park", command: "wait", milliseconds: 0 })).viewport).toEqual(PARK)

    // The park window lives only while it holds a view.
    await run({ contextId: "ses_park", command: "closeBrowser" })
    expect(host.destroyed).toBe(true)
  })

  test("a page without a colour of its own is drawn on white, as in any browser, and an empty tab on Vector's own", async () => {
    await run({ contextId: "ses_white", command: "attach", bounds: BOUNDS }, panel().event)
    const view = latest()
    const empty = view.background
    expect(empty).not.toBe("#ffffff")
    await run({ contextId: "ses_white", command: "openUrl", url: "http://localhost:3000/plain" })
    expect(view.background).toBe("#ffffff")
    view.webContents.emit("did-navigate", {}, "about:blank")
    expect(view.background).toBe(empty)
    await run({ contextId: "ses_white", command: "closeBrowser" })
  })

  test("a site that asks for a client certificate is told there is none", async () => {
    await run({ contextId: "ses_certificate", command: "openUrl", url: "http://localhost:3000/" })
    const asked = preventable({})
    const callback = mock()
    latest().webContents.emit("select-client-certificate", asked, "https://asks.example.com/", [{}], callback)
    expect(asked.prevented()).toBe(true)
    expect(callback.mock.calls).toEqual([[null]])
    await run({ contextId: "ses_certificate", command: "closeBrowser" })
  })

  test("the hidden window closing as Vector quits opens no other for the pages still there", async () => {
    await run({ contextId: "ses_quit", command: "openTab", url: "http://localhost:3000/one" })
    const [first, host] = [latest(), park()!]
    await run({ contextId: "ses_quit", command: "openTab", url: "http://localhost:3000/two" })
    const [second, before] = [latest(), windows.length]
    agent.setLeaving(() => true)
    host.destroy()
    first.webContents.close()
    second.webContents.close()
    agent.setLeaving(() => false)
    expect(windows.length).toBe(before)
    expect((await run({ contextId: "ses_quit", command: "listTabs" })).tabs).toEqual([])
    await run({ contextId: "ses_quit", command: "closeBrowser" })
  })

  test("a parked page the browser does not draw is told it is shown before input or a picture, until a Preview shows it", async () => {
    await run({ contextId: "ses_drawn", command: "openUrl", url: "http://localhost:3000/" })
    const contents = latest().webContents
    contents.drawn = false
    // Reading needs no picture of the page, so nothing is said to it.
    await run({ contextId: "ses_drawn", command: "wait", milliseconds: 0 })
    expect(contents.emulated()).toBe(false)
    expect(await run({ contextId: "ses_drawn", command: "press", key: "Tab", settle: false })).toMatchObject({
      ok: true,
    })
    expect(contents.emulated()).toBe(true)
    expect(contents.inputs.map((input) => input.type)).toContain("keyDown")
    expect((await run({ contextId: "ses_drawn", command: "takeScreenshot" })).screenshotDataUrl).toContain("base64,i")
    // Once.
    expect(contents.debugger.sent.filter((item) => item.method.startsWith("Emulation."))).toHaveLength(1)

    const { event } = panel()
    await run({ contextId: "ses_drawn", command: "attach", bounds: BOUNDS }, event)
    expect(contents.emulated()).toBe(false)
    await run({ contextId: "ses_drawn", command: "closeBrowser" })
  })

  test("a page that stays undrawn fails input, a scroll and a screenshot with the reason, and is sent nothing", async () => {
    await run({ contextId: "ses_undrawn", command: "openUrl", url: "http://localhost:3000/" })
    const contents = latest().webContents
    contents.drawn = false
    contents.debugger.sendCommand = async () => {
      throw new Error("Not supported")
    }
    for (const input of [
      { command: "click", selector: "#pay" },
      { command: "press", key: "Enter" },
      { command: "type", selector: "#q", text: "x" },
      { command: "hover", selector: "#pay" },
      { command: "scroll", deltaY: 400 },
      { command: "takeScreenshot" },
    ] as const)
      expect({ input, report: await run({ contextId: "ses_undrawn", settle: false, ...input }) }).toMatchObject({
        input,
        report: { ok: false, error: agent.UNDRAWN, screenshotDataUrl: "" },
      })
    expect(contents.inputs).toEqual([])
    await run({ contextId: "ses_undrawn", command: "closeBrowser" })
  })

  test("a page that moves while the browser starts to draw it is not acted on under the old page's approval", async () => {
    await run({ contextId: "ses_moved", command: "openUrl", url: "http://localhost:3000/" })
    const contents = latest().webContents
    contents.drawn = false
    const send = contents.debugger.sendCommand.bind(contents.debugger)
    contents.debugger.sendCommand = async (method, params) => {
      if (method.startsWith("Emulation.")) await contents.loadURL("http://localhost:4000/")
      return send(method, params)
    }
    const report = await run({
      contextId: "ses_moved",
      command: "press",
      key: "Enter",
      expectOrigin: "http://localhost:3000",
      settle: false,
    })
    expect(report.ok).toBe(false)
    expect(report.error).toStartWith("The page changed to http://localhost:4000")
    expect(contents.inputs).toEqual([])
    await run({ contextId: "ses_moved", command: "closeBrowser" })
  })

  test("a Preview with no size yet leaves the page parked until it measures, and is told what the page shows", async () => {
    await run({ contextId: "ses_measure", command: "openUrl", url: "http://localhost:3000/dashboard" })
    const view = latest()
    const { event, window } = panel()
    await run({ contextId: "ses_measure", command: "attach" }, event)
    expect(park()!.children.has(view)).toBe(true)
    expect(window.sent.at(-1)?.payload).toMatchObject({
      contextId: "ses_measure",
      url: "http://localhost:3000/dashboard",
    })
    await run({ contextId: "ses_measure", command: "setBounds", bounds: BOUNDS }, event)
    expect(window.children.has(view)).toBe(true)
    expect(view.bounds).toEqual(BOUNDS)
    await run({ contextId: "ses_measure", command: "closeBrowser" })
  })

  test("a page that closed itself is replaced where the browser is shown, with its bounds and visibility", async () => {
    const { event, window } = panel()
    await run({ contextId: "ses_closed", command: "attach", bounds: BOUNDS }, event)
    const first = latest()
    expect(window.children.has(first)).toBe(true)
    // The page calls window.close(): Electron destroys its web contents.
    first.webContents.close()
    expect(window.children.has(first)).toBe(false)
    const next = await run({ contextId: "ses_closed", command: "wait", milliseconds: 0 })
    expect(next.ok).toBe(true)
    const replacement = latest()
    expect(replacement).not.toBe(first)
    expect(window.children.has(replacement)).toBe(true)
    expect(replacement.bounds).toEqual(BOUNDS)
    expect(replacement.visible).toBe(true)
    // Hidden by the bridge, a replacement stays hidden.
    await run({ contextId: "ses_closed", command: "setVisible", visible: false })
    replacement.webContents.close()
    await run({ contextId: "ses_closed", command: "wait", milliseconds: 0 })
    expect(window.children.has(latest())).toBe(true)
    expect(latest().visible).toBe(false)
    await run({ contextId: "ses_closed", command: "closeBrowser" })
  })
})

// A window with vibrancy must have given it up before a page shows in it (window-material.ts).
describe("the window is told that a page shows in it", () => {
  const told = (window: FakeWindow) => hasNativeView(window as unknown as Parameters<typeof hasNativeView>[0])

  test("from before the page is there until after it has left, and not while the panel hides it", async () => {
    const { event, window } = panel()
    const id = { contextId: "ses_told" }
    await run({ ...id, command: "openUrl", url: "http://localhost:3000/" })
    const page = latest()
    expect(told(window)).toBe(false)
    const seen: boolean[] = []
    const { addChildView, removeChildView } = window.contentView
    Object.assign(window.contentView, {
      addChildView: (view: FakeView) => (seen.push(told(window)), addChildView(view)),
      removeChildView: (view: FakeView) => (seen.push(told(window)), removeChildView(view)),
    })
    await run({ ...id, command: "attach", bounds: BOUNDS }, event)
    expect(seen).toEqual([true])
    expect(told(window)).toBe(true)
    await run({ ...id, command: "setVisible", visible: false })
    expect([page.visible, told(window)]).toEqual([false, false])
    await run({ ...id, command: "setVisible", visible: true })
    expect([page.visible, told(window)]).toEqual([true, true])
    // A dialog or a menu hides the page for a moment. The sidebar does not change with it.
    agent.setWindowVisible(window as unknown as Parameters<typeof agent.setWindowVisible>[0], false)
    expect([page.visible, told(window)]).toEqual([false, true])
    agent.setWindowVisible(window as unknown as Parameters<typeof agent.setWindowVisible>[0], true)
    await run({ ...id, command: "detach" }, event)
    expect(seen).toEqual([true, true])
    expect(told(window)).toBe(false)
    await run({ ...id, command: "closeBrowser" })
  })

  test("a page that closes, or a browser that stops, leaves nothing behind", async () => {
    const { event, window } = panel()
    const id = { contextId: "ses_told_closed" }
    await run({ ...id, command: "attach", bounds: BOUNDS }, event)
    expect(told(window)).toBe(true)
    latest().webContents.close()
    expect(told(window)).toBe(false)
    await run({ ...id, command: "openUrl", url: "http://localhost:3000/" })
    expect(told(window)).toBe(true)
    await run({ ...id, command: "closeBrowser" })
    expect(told(window)).toBe(false)
  })
})

describe("tabs", () => {
  test("listTabs opens no page", async () => {
    const before = views.length
    const report = await run({ contextId: "ses_list", command: "listTabs" })
    expect(report).toMatchObject({ ok: true, tabs: [] })
    expect(views.length).toBe(before)
  })

  test("openTab opens a new active tab with openUrl's rules, and every report lists the tabs", async () => {
    await run({ contextId: "ses_tabs", command: "openUrl", url: "http://localhost:3000/" })
    const refused = await run({ contextId: "ses_tabs", command: "openTab", url: "https://docs.example/guide" })
    expect(refused.ok).toBe(false)
    expect(refused.error).toContain("blocked this external website")
    expect(refused.tabs?.map((tab) => tab.id)).toEqual(["tab_1"])
    const opened = await run({
      contextId: "ses_tabs",
      command: "openTab",
      url: "https://docs.example/guide",
      allowExternal: true,
    })
    expect(opened.ok).toBe(true)
    expect(opened.activeTab).toBe("tab_2")
    expect(opened.url).toBe("https://docs.example/guide")
    expect(opened.tabs).toEqual([
      { id: "tab_1", url: "http://localhost:3000/", title: "", active: false, loading: false },
      { id: "tab_2", by: "agent", url: "https://docs.example/guide", title: "", active: true, loading: false },
    ])
    // The new tab's origin is approved like open_url's: a link there is followed.
    const event = preventable({})
    latest().webContents.emit("will-navigate", event, "https://docs.example/next")
    expect(event.prevented()).toBe(false)
    await run({ contextId: "ses_tabs", command: "closeBrowser" })
  })

  test("switchTab swaps the view the Preview shows and tells it; the other tab waits in the park window", async () => {
    const { event, window } = panel()
    await run({ contextId: "ses_switch", command: "attach", bounds: BOUNDS }, event)
    await run({ contextId: "ses_switch", command: "openUrl", url: "http://localhost:3000/one" })
    const one = latest()
    await run({ contextId: "ses_switch", command: "openTab", url: "http://localhost:3000/two" })
    const two = latest()
    expect(window.children.has(two)).toBe(true)
    expect(window.children.has(one)).toBe(false)
    expect(park()!.children.has(one)).toBe(true)
    const switched = await run({ contextId: "ses_switch", command: "switchTab", tabId: "tab_1" })
    expect(switched).toMatchObject({ ok: true, activeTab: "tab_1", url: "http://localhost:3000/one" })
    expect(window.children.has(one)).toBe(true)
    expect(one.bounds).toEqual(BOUNDS)
    expect(park()!.children.has(two)).toBe(true)
    expect(two.bounds).toEqual(PARK)
    expect(window.sent.at(-1)?.payload.url).toBe("http://localhost:3000/one")
    const missing = await run({ contextId: "ses_switch", command: "switchTab", tabId: "tab_9" })
    expect(missing).toMatchObject({ ok: false, error: "This browser has no tab_9. List the tabs again." })
    await run({ contextId: "ses_switch", command: "closeBrowser" })
  })

  test("the user's tab clicks never wait behind the agent, whose running command stops instead of acting on their tab", async () => {
    const { event } = panel()
    await run({ contextId: "ses_mine", command: "attach", bounds: BOUNDS }, event)
    await run({ contextId: "ses_mine", command: "openUrl", url: "http://localhost:3000/one" })
    await run({ contextId: "ses_mine", command: "openTab", url: "http://localhost:3000/two" })
    const waiting = run({ contextId: "ses_mine", command: "wait", milliseconds: 400 })
    const typing = run({ contextId: "ses_mine", command: "scroll" })
    await Bun.sleep(20)
    const started = Date.now()
    const picked = await run({ contextId: "ses_mine", command: "switchTab", tabId: "tab_1" }, event)
    expect(picked).toMatchObject({ ok: true, activeTab: "tab_1" })
    expect(Date.now() - started).toBeLessThan(200)
    expect(await waiting).toMatchObject({ ok: false, error: agent.TAB_TAKEN })
    // One that had not started yet acts on the tab in front when its turn comes, as it always has.
    expect(await typing).toMatchObject({ ok: true, activeTab: "tab_1" })
    await run({ contextId: "ses_mine", command: "closeBrowser" })
  })

  test("a page the user made private gives the agent nothing, whatever it asks", async () => {
    const { event } = panel()
    const contextId = "ses_private"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/secret" })
    const page = latest().webContents
    page.title = "Secret title"
    const kept = await run({ contextId, command: "setShared", shared: false }, event)
    // The user's own panel still sees its page, and that it is private.
    expect(kept.tabs).toMatchObject([{ id: "tab_1", url: "http://localhost:3000/secret", private: true }])
    page.emit("console-message", { level: "info", message: "secret line", lineNumber: 1, sourceId: "" })
    const commands: BrowserAgentInput[] = [
      { contextId, command: "takeScreenshot" },
      { contextId, command: "readPage" },
      { contextId, command: "observePage" },
      { contextId, command: "inspectDom" },
      { contextId, command: "inspectPageHtml" },
      { contextId, command: "readLogs" },
      { contextId, command: "clickRef", ref: "ref_1" },
      { contextId, command: "press", key: "Enter" },
      { contextId, command: "wait", milliseconds: 0 },
      { contextId, command: "reload" },
      { contextId, command: "openUrl", url: "http://localhost:3000/away" },
      { contextId, command: "switchTab", tabId: "tab_1" },
      { contextId, command: "closeTab", tabId: "tab_1" },
      { contextId, command: "listTabs" },
    ]
    for (const command of commands) {
      const report = await run(command)
      expect(report.ok).toBe(command.command === "listTabs")
      if (!report.ok) expect(report.error).toBe(agent.PAGE_PRIVATE)
      expect(JSON.stringify(report)).not.toMatch(/secret/i)
    }
    expect(page.url).toBe("http://localhost:3000/secret")
    // The user may be typing in it, so while the panel shows it the agent puts no other tab in front. Out of the panel,
    // another tab is the agent's to use, and tells it nothing of the private one.
    await run({ contextId, command: "detach" }, event)
    const beside = await run({ contextId, command: "openTab", url: "http://localhost:3000/open" })
    expect(beside).toMatchObject({ ok: true, activeTab: "tab_2" })
    expect(JSON.stringify(beside)).not.toMatch(/secret/i)
    await run({ contextId, command: "switchTab", tabId: "tab_1" }, event)
    // The agent's close leaves the page the user keeps.
    const closed = await run({ contextId, command: "closeBrowser" })
    expect(closed).toMatchObject({ ok: true, tabs: [{ id: "tab_1", title: "Private page" }] })
    expect(JSON.stringify(closed)).not.toMatch(/secret/i)
    expect(page.destroyed).toBe(false)
    // Shared again, it is readable, without what it kept in between: errors still in the page, a request on its way, and
    // the pages it went through.
    page.commit("http://localhost:3000/secret/step")
    page.title = "Plain"
    page.commit("http://localhost:3000/plain")
    const poll = {
      id: 9_001,
      url: "http://localhost:3000/secret/poll",
      method: "GET",
      webContentsId: page.id,
      resourceType: "xhr",
    }
    session().web.get("sendHeaders")!(poll)
    page.drain = { issues: ["secret failure"], dialogs: [{ type: "alert", message: "secret alert" }] }
    const told = await run({ contextId, command: "setShared", shared: true }, event)
    expect(told).toMatchObject({ ok: true, tabs: [{ id: "tab_1", url: "http://localhost:3000/plain" }] })
    page.drain = undefined
    session().web.get("completed")!({ ...poll, statusCode: 500 })
    expect(page.navigationHistory.canGoBack()).toBe(false)
    const shared = await run({ contextId, command: "readLogs" })
    expect(shared).toMatchObject({ ok: true, url: "http://localhost:3000/plain", console: [], network: [] })
    expect(JSON.stringify(shared)).not.toMatch(/secret/i)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("nothing of the agent's changes what the panel shows, or where the keyboard is, over a private page", async () => {
    const { event, window } = panel()
    const contextId = "ses_typing"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/open" })
    const open = latest().webContents
    await run({ contextId, command: "openTab", url: "http://localhost:3000/login" }, event)
    const login = latest()
    await run({ contextId, command: "setShared", shared: false }, event)
    const made = views.length
    const focused: number[] = []
    ;[open, login.webContents].forEach((page) => (page.focus = () => void focused.push(page.id)))
    const still = async () => {
      const list = await run({ contextId, command: "listTabs" }, event)
      expect(list.activeTab).toBe("tab_2")
      expect(views.length).toBe(made)
      expect(window.children.has(login)).toBe(true)
      expect(focused).toEqual([])
    }
    for (const command of [
      { contextId, command: "openTab", url: "http://localhost:3000/other" },
      { contextId, command: "switchTab", tabId: "tab_1" },
      { contextId, command: "detach" },
      { contextId, command: "setVisible", visible: false },
      { contextId, command: "type", selector: "input", text: "x" },
      { contextId, command: "press", key: "a" },
    ] as const) {
      expect(await run(command)).toMatchObject({ ok: false, error: agent.PAGE_PRIVATE })
      await still()
    }
    // A page behind it cannot put a tab in front either: its new page opens in its own place.
    expect(open.openHandler!({ url: "http://localhost:3000/pop" })).toEqual({ action: "deny" })
    await still()
    expect(open.url).toBe("http://localhost:3000/pop")
    // A tab behind may still be closed, and the user's own tabs are theirs to change.
    expect(await run({ contextId, command: "closeTab", tabId: "tab_1" })).toMatchObject({ ok: true })
    expect((await run({ contextId, command: "listTabs" }, event)).activeTab).toBe("tab_2")
    expect(await run({ contextId, command: "openTab", url: "http://localhost:3000/mine" }, event)).toMatchObject({
      ok: true,
    })
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("another task's agent leaves the keyboard alone while any panel shows a private page", async () => {
    const mine = panel()
    const other = panel()
    await run({ contextId: "ses_mine", command: "attach", bounds: BOUNDS }, mine.event)
    await run({ contextId: "ses_mine", command: "openUrl", url: "http://localhost:3000/login" }, mine.event)
    await run({ contextId: "ses_mine", command: "setShared", shared: false }, mine.event)
    await run({ contextId: "ses_other", command: "attach", bounds: BOUNDS }, other.event)
    await run({ contextId: "ses_other", command: "openUrl", url: "http://localhost:3000/form" })
    const form = latest()
    const focused: number[] = []
    form.webContents.focus = () => void focused.push(form.webContents.id)
    // Nor does a page that loads take it, as Electron has it do unless told otherwise.
    expect(form.options.webPreferences.focusOnNavigation).toBe(false)
    form.webContents.executeJavaScriptInIsolatedWorld = (async () => ({ ok: true })) as never
    for (const command of [
      { contextId: "ses_other", command: "typeRef", ref: "ref_1", text: "x" },
      { contextId: "ses_other", command: "press", key: "F2" },
    ] as const)
      expect(await run(command)).toMatchObject({ ok: false, error: agent.KEYBOARD_BUSY })
    expect(focused).toEqual([])
    expect(form.webContents.inputs).toEqual([])
    await run({ contextId: "ses_mine", command: "setShared", shared: true }, mine.event)
    expect(await run({ contextId: "ses_other", command: "press", key: "F2" })).toMatchObject({ ok: true })
    expect(form.webContents.inputs.map((input) => input.type)).toEqual(["keyDown", "keyUp"])
    // Its keys go to its own page; the keyboard stays where the user has it.
    expect(focused).toEqual([])
    await run({ contextId: "ses_mine", command: "closeBrowser" }, mine.event)
    await run({ contextId: "ses_other", command: "closeBrowser" }, other.event)
  })

  test("a key on its way stops when the page goes private between its events", async () => {
    const { event } = panel()
    const contextId = "ses_key"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/form" })
    const form = latest().webContents
    // The page answers whether a credential field has the focus; the user presses Private while it does.
    form.executeJavaScriptInIsolatedWorld = async () => {
      if (form.inputs.length === 1) await run({ contextId, command: "setShared", shared: false }, event)
      return undefined
    }
    expect(await run({ contextId, command: "press", key: "a" })).toMatchObject({ ok: false })
    expect(form.inputs.map((input) => input.type)).toEqual(["keyDown"])
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("what the user types in one tab lets no other tab go to a new site", async () => {
    const { event } = panel()
    const contextId = "ses_gesture"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/one" })
    const one = latest().webContents
    await run({ contextId, command: "openTab", url: "http://localhost:3000/two" })
    const two = latest().webContents
    // Past the moment after a command in which input still counts as Vector's.
    await Bun.sleep(850)
    two.emit("input-event", {}, { type: "keyDown" })
    const behind = preventable({})
    one.emit("will-navigate", behind, "https://elsewhere.example/")
    expect(behind.prevented()).toBe(true)
    const own = preventable({})
    two.emit("will-navigate", own, "https://elsewhere.example/")
    expect(own.prevented()).toBe(false)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("each tab keeps the user's own gesture: one's redirect goes through after they opened another", async () => {
    const { event } = panel()
    const contextId = "ses_two_links"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openTab", url: "http://localhost:3000/one" }, event)
    const one = latest().webContents
    await run({ contextId, command: "openTab", url: "http://localhost:3000/two" }, event)
    const two = latest().webContents
    const first = preventable({})
    one.emit("will-navigate", first, "https://one.example/")
    expect(first.prevented()).toBe(false)
    // Once Vector drives, what the user did before counts for no tab.
    await run({ contextId, command: "press", key: "F2" })
    for (const page of [one, two]) {
      const late = preventable({})
      page.emit("will-navigate", late, "https://late.example/")
      expect(late.prevented()).toBe(true)
    }
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("the rest of a key does not go to a page that came in front during it", async () => {
    const { event } = panel()
    const contextId = "ses_key_popup"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/form" })
    const form = latest().webContents
    form.executeJavaScriptInIsolatedWorld = async () => {
      if (form.inputs.length === 1 && latest().webContents === form)
        form.openHandler!({ url: "http://localhost:3000/pop" })
      return undefined
    }
    expect(await run({ contextId, command: "press", key: "a" })).toMatchObject({ ok: false })
    const popup = latest().webContents
    expect(popup).not.toBe(form)
    expect(form.inputs.map((input) => input.type)).toEqual(["keyDown"])
    expect(popup.inputs).toEqual([])
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a page takes the keyboard only when the user's own opening asks for it", async () => {
    const { event } = panel()
    const contextId = "ses_focus"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/one" })
    const page = latest().webContents
    const focused: number[] = []
    page.focus = () => void focused.push(page.id)
    // Vector's own opening never asks, and a dev server that was found opens by itself.
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/agent", focus: true })
    expect(page.url).toBe("http://localhost:3000/agent")
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/found" }, event)
    expect(focused).toEqual([])
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/typed", focus: true }, event)
    expect(focused).toEqual([page.id])
    await run({ contextId, command: "closeBrowser" }, event)
  })

  // Every page script answers as a field that took the focus and kept it, in a page the browser draws.
  // The field is looked at, then focused; from then on each script asks whether the focus moved, and it did not.
  const typable = (page: FakeContents, at: (inputs: number) => unknown = () => {}) => {
    const asked = { count: 0 }
    page.executeJavaScriptInIsolatedWorld = (async (_world: number, scripts: { code: string }[]) => {
      if (scripts[0]!.code.startsWith(`(${drawn.toString()})`)) return true
      asked.count++
      await at(page.inputs.length)
      return asked.count <= 2 ? { ok: true } : false
    }) as never
    return asked
  }

  test("Vector's keys go to the page and the keyboard stays where the user types", async () => {
    const { event } = panel()
    const contextId = "ses_own_keys"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/form" })
    const form = latest().webContents
    const focused = { count: 0 }
    form.focus = () => void focused.count++
    const told = () =>
      form.debugger.sent
        .filter((item) => item.method === "Emulation.setFocusEmulationEnabled")
        .map((item) => (item.params as { enabled: boolean }).enabled)
    typable(form)
    const asks = form.executeJavaScriptInIsolatedWorld.bind(form)
    form.executeJavaScriptInIsolatedWorld = (async (world: number, scripts: { code: string }[]) =>
      scripts[0]!.code.startsWith(`(${fieldValue.toString()})`) ? "ok" : asks(world, scripts)) as never
    expect(await run({ contextId, command: "typeRef", ref: "ref_1", text: "ok" })).toMatchObject({ ok: true })
    expect((await run({ contextId, command: "press", key: "a" })).ok).toBe(true)
    expect(form.inputs.filter((input) => input.type === "char").map((input) => input.keyCode)).toEqual(["o", "k", "a"])
    expect(focused.count).toBe(0)
    // The page behaves as one that has the keyboard, and is told so once.
    expect(told()).toEqual([true])
    // Once the user is in it, it hears of its real focus again: their input counts when Vector's last key is through.
    await Bun.sleep(AUTOMATION_SETTLE_MS + 20)
    form.emit("input-event", {}, { type: "mouseDown" })
    expect(told()).toEqual([true, false])
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a command whose call ends while it types presses no further key and writes nothing", async () => {
    const { event } = panel()
    const contextId = "ses_taken_over"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/form" })
    const form = latest().webContents
    const call = new AbortController()
    const after = { count: 0 }
    const asked = typable(form, (inputs) => {
      if (inputs !== 4 || call.signal.aborted) return
      call.abort()
      after.count = asked.count
    })
    const report = await agent.runBrowserAgent(
      undefined,
      { contextId, command: "typeRef", ref: "ref_1", text: "hello" },
      call.signal,
    )
    expect(report.ok).toBe(false)
    expect(form.inputs).toHaveLength(4)
    expect(asked.count).toBe(after.count)
    // What the user does from then on is theirs, once the last key of Vector's has gone through.
    await Bun.sleep(120)
    form.emit("input-event", {}, { type: "mouseDown" })
    const away = preventable({})
    form.emit("will-navigate", away, "https://elsewhere.example/")
    expect(away.prevented()).toBe(false)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("no other task's agent takes the keyboard while the user has a page: taken over, or handed to them", async () => {
    const mine = panel()
    const other = panel()
    await run({ contextId: "ses_held", command: "attach", bounds: BOUNDS }, mine.event)
    await run({ contextId: "ses_held", command: "openUrl", url: "http://localhost:3000/login" })
    await run({ contextId: "ses_beside", command: "attach", bounds: BOUNDS }, other.event)
    await run({ contextId: "ses_beside", command: "openUrl", url: "http://localhost:3000/form" })
    const press = () => run({ contextId: "ses_beside", command: "press", key: "F2" })
    const hold = (held: boolean, event?: unknown) => run({ contextId: "ses_held", command: "setHeld", held }, event)
    await expect(hold(true)).rejects.toThrow("Only the user")
    expect(() => parseBrowserAgentInput({ contextId: "ses_held", command: "setHeld", held: true })).toThrow(
      "Unknown browser command",
    )
    await hold(true, mine.event)
    expect(await press()).toMatchObject({ ok: false, error: agent.KEYBOARD_BUSY })
    // Its own agent goes on once the user gave the page back, also before the panel says so.
    expect(await run({ contextId: "ses_held", command: "press", key: "F2" })).toMatchObject({ ok: true })
    await hold(false, mine.event)
    expect(await press()).toMatchObject({ ok: true })
    // Out of the panel nobody types in it.
    await hold(true, mine.event)
    await run({ contextId: "ses_held", command: "detach" }, mine.event)
    expect(await press()).toMatchObject({ ok: true })
    await run({ contextId: "ses_held", command: "attach", bounds: BOUNDS }, mine.event)
    expect(await press()).toMatchObject({ ok: true })
    await run({ contextId: "ses_held", command: "closeBrowser" }, mine.event)
    await run({ contextId: "ses_beside", command: "closeBrowser" }, other.event)
  })

  test("every page event names its tab, also while a new one has no address yet", async () => {
    const { event, window } = panel()
    const contextId = "ses_named"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/one" }, event)
    window.sent.length = 0
    await run({ contextId, command: "openTab", url: "http://localhost:3000/two" }, event)
    const events = window.sent.filter((item) => item.channel === "browser-agent-page-event").map((item) => item.payload)
    expect(events[0]).toMatchObject({ url: "", tabId: "tab_2" })
    expect(events.every((item) => "tabId" in item && item.tabId === "tab_2")).toBe(true)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("the panel hears of a page that did not load, and of a download only the user started", async () => {
    const { event, window } = panel()
    const contextId = "ses_told"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/one" })
    const page = latest().webContents
    const told = () =>
      window.sent
        .map((item) => item.payload)
        .flatMap((item) => ("failed" in item ? [item.failed] : "refused" in item ? [item.refused] : []))
    const download = () =>
      session().emit(
        "will-download",
        { preventDefault: () => {} },
        { getURL: () => "http://localhost:3000/a.zip" },
        page,
      )
    download()
    expect(told()).toEqual([])
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/one" }, event)
    download()
    expect(told()).toEqual(["download"])
    // One the page left before it was there is no failure.
    page.emit("did-fail-provisional-load", {}, -3, "ERR_ABORTED", "http://localhost:3000/two", true)
    page.emit("did-fail-provisional-load", {}, -102, "ERR_CONNECTION_REFUSED", "http://localhost:3000/two", true)
    expect(told()).toEqual(["download", { code: -102, url: "http://localhost:3000/two" }])
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("the panel's own list is answered at once, behind no command, and announces nothing", async () => {
    const { event, window } = panel()
    const contextId = "ses_list"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/one" })
    const waiting = run({ contextId, command: "wait", milliseconds: 200 })
    await Bun.sleep(20)
    const page = latest().webContents
    const scripts = { count: 0 }
    page.executeJavaScript = async () => void scripts.count++
    window.sent.length = 0
    const done = { waiting: false }
    void waiting.then(() => (done.waiting = true))
    const list = await run({ contextId, command: "listTabs" }, event)
    expect(done.waiting).toBe(false)
    expect(list).toMatchObject({ ok: true, activeTab: "tab_1", tabs: [{ id: "tab_1", active: true }] })
    expect(window.sent).toEqual([])
    expect(scripts.count).toBe(0)
    await waiting
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a command that is refused, or ended by Private, leaves the user's own gesture as it was", async () => {
    const { event } = panel()
    const contextId = "ses_refused"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/login" })
    const login = latest().webContents
    const waiting = run({ contextId, command: "reload" })
    await Bun.sleep(5)
    await run({ contextId, command: "setShared", shared: false }, event)
    await Bun.sleep(120)
    login.emit("input-event", {}, { type: "mouseDown" })
    for (const command of [
      { contextId, command: "press", key: "a" },
      { contextId, command: "openTab", url: "http://localhost:3000/other" },
    ] as const)
      expect(await run(command)).toMatchObject({ ok: false, error: agent.PAGE_PRIVATE })
    const redirect = preventable({})
    login.emit("will-navigate", redirect, "https://signin.example/")
    expect(redirect.prevented()).toBe(false)
    await waiting
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("the first address the user enters gives the keyboard to its page once that is in the window", async () => {
    const { event, window } = panel()
    const contextId = "ses_first"
    // As the panel does it: an empty browser has no place for a page yet.
    await run({ contextId, command: "attach" }, event)
    const page = latest()
    const focused: boolean[] = []
    page.webContents.focus = () => void focused.push(window.children.has(page))
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/typed", focus: true }, event)
    await run({ contextId, command: "setBounds", bounds: BOUNDS }, event)
    await run({ contextId, command: "setBounds", bounds: BOUNDS }, event)
    expect(focused).toEqual([true])
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a panel that starts anew has not said that the user has the page", async () => {
    const mine = panel()
    const other = panel()
    await run({ contextId: "ses_reloaded", command: "attach", bounds: BOUNDS }, mine.event)
    await run({ contextId: "ses_reloaded", command: "openUrl", url: "http://localhost:3000/login" }, mine.event)
    await run({ contextId: "ses_reloaded", command: "setHeld", held: true }, mine.event)
    // As after a reload of the app: no detach came before.
    await run({ contextId: "ses_reloaded", command: "attach", bounds: BOUNDS }, mine.event)
    await run({ contextId: "ses_beside", command: "attach", bounds: BOUNDS }, other.event)
    await run({ contextId: "ses_beside", command: "openUrl", url: "http://localhost:3000/form" })
    expect(await run({ contextId: "ses_beside", command: "press", key: "F2" })).toMatchObject({ ok: true })
    await run({ contextId: "ses_reloaded", command: "closeBrowser" }, mine.event)
    await run({ contextId: "ses_beside", command: "closeBrowser" }, other.event)
  })

  test("an address Vector may not open, or one tab too many, leaves the user's own gesture as it was", async () => {
    const { event } = panel()
    const contextId = "ses_refused_url"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/login" }, event)
    const login = latest().webContents
    await Bun.sleep(5)
    login.emit("input-event", {}, { type: "mouseDown" })
    expect(await run({ contextId, command: "openTab", url: "https://elsewhere.test/" })).toMatchObject({ ok: false })
    expect(await run({ contextId, command: "openUrl", url: "https://elsewhere.test/" })).toMatchObject({ ok: false })
    const event2 = { prevented: false, preventDefault: () => (event2.prevented = true), url: "https://signin.test/" }
    login.emit("will-navigate", event2, "https://signin.test/")
    expect(event2.prevented).toBe(false)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("Private stops a load of Vector's that is under way, and leaves one of the user's", async () => {
    const { event } = panel()
    const contextId = "ses_loading"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/login" })
    const login = latest().webContents
    const held = { land: () => {} }
    login.loadURL = () => {
      login.loading = true
      login.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false })
      login.emit("did-start-loading")
      return new Promise((resolve) => (held.land = resolve))
    }
    const opening = run({ contextId, command: "openUrl", url: "http://localhost:3000/slow" })
    await Bun.sleep(5)
    await run({ contextId, command: "setShared", shared: false }, event)
    expect(login.stops).toBe(1)
    held.land()
    expect(await opening).toMatchObject({ ok: false, error: agent.PAGE_PRIVATE })
    await run({ contextId, command: "setShared", shared: true }, event)
    // As Take over does: the call ends while its page loads.
    const call = new AbortController()
    const second = agent.runBrowserAgent(
      undefined,
      { contextId, command: "openUrl", url: "http://localhost:3000/slow" },
      call.signal,
    )
    await Bun.sleep(5)
    call.abort()
    expect(login.stops).toBe(2)
    held.land()
    await second
    // A click of Vector's that became a download brings no page: a frame that loads later is the user's page.
    login.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false })
    login.loading = true
    login.frameOnly = true
    await run({ contextId, command: "setShared", shared: false }, event)
    expect(login.stops).toBe(2)
    await run({ contextId, command: "setShared", shared: true }, event)
    login.loading = false
    login.frameOnly = undefined
    // Its page is there already and only a picture still loads: that is the user's page now, and stays whole.
    const third = run({ contextId, command: "openUrl", url: "http://localhost:3000/shown" })
    await Bun.sleep(5)
    login.commit("http://localhost:3000/shown")
    await run({ contextId, command: "setShared", shared: false }, event)
    expect(login.stops).toBe(2)
    login.loading = false
    login.emit("did-stop-loading")
    held.land()
    await third
    await run({ contextId, command: "setShared", shared: true }, event)
    const mine = run({ contextId, command: "openUrl", url: "http://localhost:3000/mine" }, event)
    await Bun.sleep(5)
    await run({ contextId, command: "setShared", shared: false }, event)
    expect(login.stops).toBe(2)
    login.loading = false
    login.emit("did-stop-loading")
    held.land()
    await mine
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("Vector's closing its own tab puts no private page in front", async () => {
    const { event, window } = panel()
    const contextId = "ses_nearest"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/shared" })
    await run({ contextId, command: "openTab", url: "http://localhost:3000/login" }, event)
    const login = latest()
    await run({ contextId, command: "detach" }, event)
    await run({ contextId, command: "setShared", shared: false }, event)
    await run({ contextId, command: "openTab", url: "http://localhost:3000/vectors" })
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    expect(await run({ contextId, command: "closeTab", tabId: "tab_3" })).toMatchObject({
      ok: true,
      activeTab: "tab_1",
    })
    expect(window.children.has(login)).toBe(false)
    // With only the private one left, none is in front until the user picks it; Vector opens a page of its own.
    await run({ contextId, command: "closeTab", tabId: "tab_1" })
    const list = await run({ contextId, command: "listTabs" }, event)
    expect(list.activeTab).toBeUndefined()
    expect(list.tabs).toMatchObject([{ id: "tab_2", active: false }])
    expect(window.children.has(login)).toBe(false)
    expect(await run({ contextId, command: "openTab", url: "http://localhost:3000/next" })).toMatchObject({ ok: true })
    // One that closes itself is told of too, though no page is in front to tell of.
    agent.setActivityTargets(() => [window as never])
    window.sent.length = 0
    latest().webContents.close()
    expect(window.sent.filter((item) => item.channel === "browser-agent-activity").at(-1)?.payload).toMatchObject({
      contextId,
      tabs: 1,
    })
    agent.setActivityTargets(() => [])
    expect(await run({ contextId, command: "openTab", url: "http://localhost:3000/again" })).toMatchObject({ ok: true })
    // The user's own closing shows the tab before it, as in any browser.
    await run({ contextId, command: "closeTab", tabId: "tab_5" }, event)
    expect((await run({ contextId, command: "listTabs" }, event)).activeTab).toBe("tab_2")
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a private page nobody can type in holds no other task: crashed, or in a window that is not there to see", async () => {
    const mine = panel()
    const other = panel()
    await run({ contextId: "ses_gone", command: "attach", bounds: BOUNDS }, mine.event)
    await run({ contextId: "ses_gone", command: "openUrl", url: "http://localhost:3000/login" }, mine.event)
    const login = latest().webContents
    await run({ contextId: "ses_gone", command: "setShared", shared: false }, mine.event)
    await run({ contextId: "ses_types", command: "attach", bounds: BOUNDS }, other.event)
    await run({ contextId: "ses_types", command: "openUrl", url: "http://localhost:3000/form" })
    const press = () => run({ contextId: "ses_types", command: "press", key: "F2" })
    expect(await press()).toMatchObject({ ok: false, error: agent.KEYBOARD_BUSY })
    mine.window.minimized = true
    expect(await press()).toMatchObject({ ok: true })
    mine.window.minimized = false
    mine.window.shown = false
    expect(await press()).toMatchObject({ ok: true })
    mine.window.shown = true
    expect(await press()).toMatchObject({ ok: false })
    login.crashed = true
    mine.window.sent.length = 0
    login.emit("render-process-gone", {}, { reason: "crashed" })
    expect(mine.window.sent.at(-1)?.payload).toMatchObject({ contextId: "ses_gone", crashed: true })
    expect(await press()).toMatchObject({ ok: true })
    await run({ contextId: "ses_gone", command: "closeBrowser" }, mine.event)
    await run({ contextId: "ses_types", command: "closeBrowser" }, other.event)
  })

  test("another task's typing stops when a private page comes up during it", async () => {
    const mine = panel()
    const other = panel()
    await run({ contextId: "ses_later", command: "attach", bounds: BOUNDS }, mine.event)
    await run({ contextId: "ses_later", command: "openUrl", url: "http://localhost:3000/login" }, mine.event)
    await run({ contextId: "ses_typing_on", command: "attach", bounds: BOUNDS }, other.event)
    await run({ contextId: "ses_typing_on", command: "openUrl", url: "http://localhost:3000/form" })
    const form = latest().webContents
    typable(form, async (inputs) => {
      if (inputs === 3) await run({ contextId: "ses_later", command: "setShared", shared: false }, mine.event)
    })
    const typed = await run({ contextId: "ses_typing_on", command: "typeRef", ref: "ref_1", text: "letter" })
    expect(typed).toMatchObject({ ok: false, error: agent.KEYBOARD_BUSY })
    expect(form.inputs).toHaveLength(3)
    await run({ contextId: "ses_later", command: "closeBrowser" }, mine.event)
    await run({ contextId: "ses_typing_on", command: "closeBrowser" }, other.event)
  })

  test("typing by selector writes nothing into a page that opens right after the last key", async () => {
    const { event } = panel()
    const contextId = "ses_after_key"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/form" })
    const form = latest().webContents
    const calls = { count: 0 }
    form.executeJavaScriptInIsolatedWorld = (async (_world: number, scripts: { code: string }[]) => {
      // Whether the page is drawn is asked first, and says nothing of its fields.
      if (scripts[0]!.code.startsWith(`(${drawn.toString()})`)) return undefined
      calls.count++
      // The selector is found, its field is looked at and takes the focus, and the focus stays.
      return calls.count === 1 ? true : calls.count <= 3 ? { ok: true } : false
    }) as never
    const send = form.sendInputEvent.bind(form)
    form.sendInputEvent = (input) => {
      send(input)
      if (input.type === "keyUp") setTimeout(() => form.openHandler!({ url: "http://localhost:3000/pop" }), 20)
    }
    const typing = run({ contextId, command: "type", selector: "input", text: "a" })
    const report = await typing
    const popup = latest().webContents
    expect(popup).not.toBe(form)
    expect(report).toMatchObject({ ok: false })
    expect(report.error).toContain("Another page came in front")
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("the keyboard goes back to the page that had it when what hid the page is gone", async () => {
    const { event, window } = panel()
    const contextId = "ses_back"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/form" }, event)
    const form = latest().webContents
    const focused = { count: 0 }
    form.focus = () => void focused.count++
    const cover = async () => {
      agent.setWindowVisible(window as never, false)
      form.focused = false
      agent.setWindowVisible(window as never, true)
    }
    await cover()
    expect(focused.count).toBe(0)
    form.focused = true
    await cover()
    expect(focused.count).toBe(1)
    // Another page came in front meanwhile: it is not the one they were typing in.
    form.focused = true
    agent.setWindowVisible(window as never, false)
    await run({ contextId, command: "openTab", url: "http://localhost:3000/other" })
    const other = latest().webContents
    other.focus = () => void focused.count++
    agent.setWindowVisible(window as never, true)
    expect(focused.count).toBe(1)
    await run({ contextId, command: "switchTab", tabId: "tab_1" }, event)
    form.focused = true
    window.focused = false
    await cover()
    expect(focused.count).toBe(1)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a password field Vector may not type in leaves the user's own click as it was", async () => {
    const { event } = panel()
    const contextId = "ses_password"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/login" }, event)
    const login = latest().webContents
    const refuse = { ok: false, reason: "That is a credential field.", credential: true }
    const asked: BrowserAgentInput[] = [
      { command: "typeRef", ref: "ref_1", text: "secret" },
      { command: "type", selector: "input", text: "secret" },
      { command: "press", key: "a" },
    ]
    for (const [index, command] of asked.entries()) {
      login.emit("input-event", {}, { type: "mouseDown" })
      login.executeJavaScriptInIsolatedWorld = (async (_world: number, scripts: { code: string }[]) =>
        command.command === "press" || scripts[0]!.code.includes("querySelector(selector)") ? true : refuse) as never
      const report = await run({ ...command, contextId })
      expect(report.ok).toBe(false)
      expect(report.error).toContain("credential")
      const target = `https://signin${index}.test/`
      const leaving = { prevented: false, preventDefault: () => (leaving.prevented = true), url: target }
      login.emit("will-navigate", leaving, target)
      expect(leaving.prevented).toBe(false)
      await Bun.sleep(5)
    }
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("typing does not take the keyboard once the user has put another tab in front", async () => {
    const { event } = panel()
    const contextId = "ses_keyboard"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openTab", url: "http://localhost:3000/login" }, event)
    await run({ contextId, command: "setShared", shared: false }, event)
    await run({ contextId, command: "openTab", url: "http://localhost:3000/form" }, event)
    const form = latest().webContents
    const focused: number[] = []
    form.focus = () => void focused.push(form.id)
    const held = { answer: (_: unknown) => {} }
    form.executeJavaScriptInIsolatedWorld = () => new Promise((resolve) => (held.answer = resolve))
    const typing = run({ contextId, command: "typeRef", ref: "ref_1", text: "hello" })
    await Bun.sleep(20)
    await run({ contextId, command: "switchTab", tabId: "tab_1" }, event)
    held.answer({ ok: true })
    expect(await typing).toMatchObject({ ok: false })
    expect(focused).toEqual([])
    expect(form.inputs).toEqual([])
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a page made private under a running command ends it with nothing, and only the user can switch it", async () => {
    const { event } = panel()
    const contextId = "ses_midway"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/secret" })
    const waiting = run({ contextId, command: "wait", milliseconds: 150 })
    await Bun.sleep(20)
    await run({ contextId, command: "setShared", shared: false }, event)
    const report = await waiting
    expect(report).toMatchObject({ ok: false, error: agent.PAGE_PRIVATE, url: "" })
    expect(JSON.stringify(report)).not.toMatch(/secret/i)
    await expect(run({ contextId, command: "setShared", shared: true })).rejects.toThrow("Only the user")
    expect(() => parseBrowserAgentInput({ contextId, command: "setShared", shared: true })).toThrow(
      "Unknown browser command",
    )
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a click or a key does not land on a page that went private while Vector waited for it", async () => {
    const { event } = panel()
    const contextId = "ses_late"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/pay" })
    const page = latest().webContents
    const held = { answer: (_: unknown) => {} }
    page.executeJavaScriptInIsolatedWorld = () => new Promise((resolve) => (held.answer = resolve))
    for (const command of [
      { contextId, command: "clickRef", ref: "ref_1" },
      { contextId, command: "hover", ref: "ref_1" },
      { contextId, command: "press", key: "Enter" },
    ] as const) {
      const late = run(command)
      await Bun.sleep(20)
      // A switch on a page that does not answer still answers at once.
      expect(await run({ contextId, command: "setShared", shared: false }, event)).toMatchObject({ ok: true })
      held.answer(command.command === "press" ? undefined : { ok: true, hit: true, x: 5, y: 5 })
      expect(await late).toMatchObject({ ok: false, error: agent.PAGE_PRIVATE })
      expect(page.inputs).toEqual([])
      await run({ contextId, command: "setShared", shared: true }, event)
    }
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a tab the user closes behind the one in front stops nothing", async () => {
    const { event } = panel()
    await run({ contextId: "ses_behind", command: "attach", bounds: BOUNDS }, event)
    await run({ contextId: "ses_behind", command: "openUrl", url: "http://localhost:3000/one" })
    await run({ contextId: "ses_behind", command: "openTab", url: "http://localhost:3000/two" })
    const waiting = run({ contextId: "ses_behind", command: "wait", milliseconds: 100 })
    await Bun.sleep(10)
    await run({ contextId: "ses_behind", command: "closeTab", tabId: "tab_1" }, event)
    expect(await waiting).toMatchObject({ ok: true, activeTab: "tab_2" })
    await run({ contextId: "ses_behind", command: "closeBrowser" })
  })

  test("the user's new tab follows a site's redirect; picking a tab lets no page redirect itself elsewhere", async () => {
    const { event } = panel()
    await run({ contextId: "ses_redirect", command: "attach", bounds: BOUNDS }, event)
    await run({ contextId: "ses_redirect", command: "openUrl", url: "http://localhost:3000/one" })
    const one = latest()
    await run({ contextId: "ses_redirect", command: "openTab", url: "http://localhost:3000/two" })
    await run({ contextId: "ses_redirect", command: "switchTab", tabId: "tab_1" }, event)
    const away = preventable({})
    one.webContents.emit("will-navigate", away, "https://elsewhere.example/")
    expect(away.prevented()).toBe(true)
    await run({ contextId: "ses_redirect", command: "closeBrowser" })
  })

  test("only the window that shows a page may move it or let it go", async () => {
    const beside = panel()
    const own = panel()
    await run({ contextId: "ses_moved", command: "attach", bounds: BOUNDS }, beside.event)
    await run({ contextId: "ses_moved", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest()
    await run({ contextId: "ses_moved", command: "attach", bounds: BOUNDS }, own.event)
    // The panel beside the chat closes late, after the page went to its own window.
    await run(
      { contextId: "ses_moved", command: "setBounds", bounds: { x: 1, y: 1, width: 5, height: 5 } },
      beside.event,
    )
    await run({ contextId: "ses_moved", command: "detach" }, beside.event)
    expect(own.window.children.has(page)).toBe(true)
    expect(page.bounds).toEqual(BOUNDS)
    await run({ contextId: "ses_moved", command: "closeBrowser" })
  })

  test("a yes for one tab is not used on another of the same site", async () => {
    const { event } = panel()
    const id = { contextId: "ses_judged" }
    await run({ ...id, command: "attach", bounds: BOUNDS }, event)
    await run({ ...id, command: "openUrl", url: "http://localhost:3000/one" })
    await run({ ...id, command: "openTab", url: "http://localhost:3000/two" })
    const scroll = { ...id, command: "scroll", expectOrigin: "http://localhost:3000" } as const
    await run({ ...id, command: "inspectDom" })
    expect(await run(scroll)).toMatchObject({ ok: true, activeTab: "tab_2" })
    // While Vector's question is open, the user looks at the other tab.
    await run({ ...id, command: "switchTab", tabId: "tab_1" }, event)
    const refused = await run(scroll)
    expect(refused.ok).toBe(false)
    expect(refused.error).toContain("Another tab is in front")
    expect((await run({ ...scroll, command: "reload" })).error).toContain("Another tab is in front")
    await run({ ...id, command: "inspectDom" })
    expect(await run(scroll)).toMatchObject({ ok: true, activeTab: "tab_1" })
    await run({ ...id, command: "closeBrowser" })
  })

  test("an address the agent opens leaves the page the user opened or last used as it is, in a tab of its own", async () => {
    const { event } = panel()
    const id = { contextId: "ses_own_tab" }
    const compose = "https://mail.example.com/compose"
    const opens = (url: string) =>
      run({ ...id, command: "openUrl", url, allowExternal: url.startsWith("https:"), settle: false })
    await run({ ...id, command: "attach", bounds: BOUNDS }, event)
    await opens("http://localhost:3000/one")
    const vectors = latest().webContents
    await run({ ...id, command: "openTab", url: compose, allowExternal: true }, event)
    const mail = latest().webContents
    expect(await opens("https://docs.example.org/")).toMatchObject({
      ok: true,
      url: "https://docs.example.org/",
      activeTab: "tab_3",
    })
    expect([vectors.url, mail.url]).toEqual(["http://localhost:3000/one", compose])
    // The agent goes on in the tab that is its own.
    expect(await opens("http://localhost:3000/two")).toMatchObject({ ok: true, activeTab: "tab_3" })
    // The user puts theirs in front again and does nothing there, or uses one of the agent's.
    await run({ ...id, command: "switchTab", tabId: "tab_2" }, event)
    expect(await opens("http://localhost:3000/three")).toMatchObject({ ok: true, activeTab: "tab_4" })
    expect(mail.url).toBe(compose)
    await run({ ...id, command: "switchTab", tabId: "tab_1" }, event)
    await Bun.sleep(AUTOMATION_SETTLE_MS + 50)
    vectors.emit("input-event", {}, { type: "keyDown" })
    expect(await opens("http://localhost:3000/four")).toMatchObject({ ok: true, activeTab: "tab_5" })
    expect(vectors.url).toBe("http://localhost:3000/one")
    // Once the agent does something there, it is the agent's again.
    await run({ ...id, command: "switchTab", tabId: "tab_1" }, event)
    await run({ ...id, command: "scroll", settle: false })
    expect(await opens("http://localhost:3000/five")).toMatchObject({ ok: true, activeTab: "tab_1" })
    // With every tab in use there is none to open it in.
    for (const at of [6, 7, 8]) await run({ ...id, command: "openTab", url: `http://localhost:3000/${at}` }, event)
    const full = await opens("http://localhost:3000/nine")
    expect(full).toMatchObject({ ok: false, url: "http://localhost:3000/8" })
    expect(full.error).toBe(
      "The page in front is the user's, so Vector opens this in a tab of its own. This browser already has 8 tabs open, the most it holds. Close one first.",
    )
    await run({ ...id, command: "closeBrowser" }, event)
  })

  test("the agent's close leaves the tabs the user opened or last used, and closes with the session all of them", async () => {
    const { event } = panel()
    const id = { contextId: "ses_leaves" }
    const compose = "https://mail.example.com/compose"
    await run({ ...id, command: "attach", bounds: BOUNDS }, event)
    await run({ ...id, command: "openUrl", url: "http://localhost:3000/", settle: false })
    await run({ ...id, command: "openTab", url: compose, allowExternal: true, settle: false }, event)
    const mail = latest().webContents
    await run({ ...id, command: "openTab", url: "http://localhost:3000/two", settle: false })
    // Told as a page that is not the agent's: the report of a close reads nothing of it.
    const closed = await run({ ...id, command: "closeBrowser" })
    expect(closed).toMatchObject({ ok: true, url: "", title: "", browserStatus: "running" })
    expect(JSON.stringify(closed)).not.toContain("mail.example.com")
    expect(await run({ ...id, command: "listTabs" }, event)).toMatchObject({
      activeTab: "tab_2",
      tabs: [{ id: "tab_2", url: compose }],
    })
    expect(mail.destroyed).toBe(false)
    const refused = await run({ ...id, command: "closeTab", tabId: "tab_2" })
    expect(refused).toMatchObject({ ok: false, error: agent.USERS_TAB })
    expect(mail.destroyed).toBe(false)
    // One the user was the last to do something in is as much theirs, until the agent goes on in it.
    await run({ ...id, command: "openTab", url: "http://localhost:3000/form", settle: false })
    const form = latest().webContents
    await Bun.sleep(AUTOMATION_SETTLE_MS + 50)
    form.emit("input-event", {}, { type: "keyDown" })
    expect(await run({ ...id, command: "closeTab", tabId: "tab_4" })).toMatchObject({ ok: false })
    await run({ ...id, command: "scroll", settle: false })
    expect(await run({ ...id, command: "closeTab", tabId: "tab_4" })).toMatchObject({ ok: true, activeTab: "tab_2" })
    expect(form.destroyed).toBe(true)
    // The session is gone, and with it the panel its tabs could be found in.
    await run({ ...id, command: "closeBrowser", sessionEnded: true })
    expect(mail.destroyed).toBe(true)
    expect((await run({ ...id, command: "listTabs" }, event)).tabs).toEqual([])
  })

  test("the browser's own window keeps its page from a panel that starts anew, and closes it when nothing is left to take it", async () => {
    const own = panel()
    const beside = panel()
    const id = { contextId: "ses_left" }
    agent.ownWindow(own.window as unknown as Parameters<typeof agent.ownWindow>[0], () => false)
    await run({ ...id, command: "attach", bounds: BOUNDS }, own.event)
    await run({ ...id, command: "openUrl", url: "http://localhost:3000/" })
    const page = latest()
    await run({ ...id, command: "attach", bounds: BOUNDS }, beside.event)
    expect(own.window.children.has(page)).toBe(true)
    own.window.emit("close")
    expect(page.page.isDestroyed()).toBe(true)
    expect(await run({ ...id, command: "listTabs" })).toMatchObject({ tabs: [] })
  })

  test("a main window that closes leaves its pages to the ones still open, and closes them when it is the last", async () => {
    const first = panel()
    const second = panel()
    const id = { contextId: "ses_two_windows" }
    agent.setActivityTargets(() => [first.window, second.window].filter((window) => !window.destroyed) as never[])
    await run({ ...id, command: "attach", bounds: BOUNDS }, first.event)
    await run({ ...id, command: "openUrl", url: "http://localhost:3000/form" }, first.event)
    const page = latest()
    const here = (window: FakeWindow) =>
      window.sent.filter((item) => item.channel === "browser-agent-activity").at(-1)?.payload
    expect(here(first.window)).toMatchObject({ shown: true, here: true })
    // The other window opens the same session: each hears whether the page is with it.
    await run({ ...id, command: "attach", bounds: BOUNDS }, second.event)
    expect(second.window.children.has(page)).toBe(true)
    expect(here(first.window)).toMatchObject({ shown: true, here: false })
    expect(here(second.window)).toMatchObject({ shown: true, here: true })
    const close = (window: FakeWindow) => {
      window.destroyed = true
      window.emit("closed")
    }
    close(second.window)
    expect(page.webContents.destroyed).toBe(false)
    expect(park()!.children.has(page)).toBe(true)
    await run({ ...id, command: "attach", bounds: BOUNDS }, first.event)
    expect(first.window.children.has(page)).toBe(true)
    close(first.window)
    expect(page.page.isDestroyed()).toBe(true)
    agent.setActivityTargets(() => [])
  })

  test("closing the browser's own window hands its tabs back as they are", async () => {
    const own = panel()
    agent.ownWindow(own.window as unknown as Parameters<typeof agent.ownWindow>[0], () => true)
    await run({ contextId: "ses_own", command: "attach", bounds: BOUNDS }, own.event)
    await run({ contextId: "ses_own", command: "openUrl", url: "http://localhost:3000/one" })
    await run({ contextId: "ses_own", command: "openTab", url: "http://localhost:3000/two" })
    const page = latest()
    own.window.emit("close")
    own.window.destroyed = true
    own.window.emit("closed")
    expect(page.webContents.destroyed).toBe(false)
    expect(park()!.children.has(page)).toBe(true)
    const beside = panel()
    const back = await run({ contextId: "ses_own", command: "attach", bounds: BOUNDS }, beside.event)
    expect(back.tabs?.map((tab) => tab.id)).toEqual(["tab_1", "tab_2"])
    expect(beside.window.children.has(page)).toBe(true)
    await run({ contextId: "ses_own", command: "closeBrowser" })
  })

  test("closeTab shows the tab before it, tab ids are never used twice, and closing the last tab closes the browser", async () => {
    await run({ contextId: "ses_close", command: "openUrl", url: "http://localhost:3000/a" })
    await run({ contextId: "ses_close", command: "openTab", url: "http://localhost:3000/b" })
    await run({ contextId: "ses_close", command: "openTab", url: "http://localhost:3000/c" })
    const closed = await run({ contextId: "ses_close", command: "closeTab", tabId: "tab_3" })
    expect(closed).toMatchObject({ ok: true, activeTab: "tab_2", url: "http://localhost:3000/b" })
    const reopened = await run({ contextId: "ses_close", command: "openTab", url: "http://localhost:3000/d" })
    expect(reopened.tabs?.map((tab) => tab.id)).toEqual(["tab_1", "tab_2", "tab_4"])
    // Closing a tab that is not shown leaves the shown one as it is.
    expect(await run({ contextId: "ses_close", command: "closeTab", tabId: "tab_1" })).toMatchObject({
      activeTab: "tab_4",
    })
    await run({ contextId: "ses_close", command: "closeTab", tabId: "tab_2" })
    const last = await run({ contextId: "ses_close", command: "closeTab", tabId: "tab_4" })
    expect(last).toMatchObject({ ok: true, browserStatus: "stopped", tabs: [] })
  })

  test("a popup the navigation rule allows opens a new active tab, in place once 8 are open; one it blocks opens nothing", async () => {
    await run({ contextId: "ses_popup", command: "openUrl", url: "http://localhost:3000/" })
    const opener = latest().webContents
    expect(opener.openHandler!({ url: "http://localhost:3000/popup" })).toEqual({ action: "deny" })
    await Bun.sleep(0)
    const popped = await run({ contextId: "ses_popup", command: "listTabs" })
    expect(popped).toMatchObject({ activeTab: "tab_2", url: "http://localhost:3000/popup" })
    // An unapproved site opens nothing, and the next report says why.
    latest().webContents.openHandler!({ url: "https://tracker.example/" })
    const blocked = await run({ contextId: "ses_popup", command: "listTabs" })
    expect(blocked.ok).toBe(false)
    expect(blocked.error).toContain("did not follow https://tracker.example/")
    expect(blocked.tabs).toHaveLength(2)
    // Not settled: each settled command waits most of a second, and this one is about the tabs, not the page.
    for (const page of ["c", "d", "e", "f", "g", "h"])
      await run({ contextId: "ses_popup", command: "openTab", url: `http://localhost:3000/${page}`, settle: false })
    const full = await run({ contextId: "ses_popup", command: "openTab", url: "http://localhost:3000/i" })
    expect(full).toMatchObject({
      ok: false,
      error: "This browser already has 8 tabs open, the most it holds. Close one first.",
    })
    const before = views.length
    const page = latest().webContents
    page.openHandler!({ url: "http://localhost:3000/in-place" })
    await Bun.sleep(0)
    expect(views.length).toBe(before)
    expect(page.url).toBe("http://localhost:3000/in-place")
    await run({ contextId: "ses_popup", command: "closeBrowser" })
  })

  test("a popup the user opens from Preview loads in place, so Back returns to their page", async () => {
    await run({ contextId: "ses_user_popup", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    const before = views.length
    jest.useFakeTimers()
    try {
      // Past the moment the command's own input counts as the agent's, the user clicks a link to a new tab.
      jest.advanceTimersByTime(1_000)
      page.emit("input-event", {}, { type: "mouseDown" })
      expect(page.openHandler!({ url: "http://localhost:3000/docs" })).toEqual({ action: "deny" })
    } finally {
      jest.useRealTimers()
    }
    await Bun.sleep(0)
    expect(views.length).toBe(before)
    expect(page.url).toBe("http://localhost:3000/docs")
    expect(page.navigationHistory.canGoBack()).toBe(true)
    expect(await run({ contextId: "ses_user_popup", command: "listTabs" })).toMatchObject({
      activeTab: "tab_1",
      tabs: [expect.objectContaining({ id: "tab_1" })],
    })
    await run({ contextId: "ses_user_popup", command: "closeBrowser" })
  })

  test("every tab's file choosers are held by the debugger, and a tab whose debugger cannot attach is not driven", async () => {
    await run({ contextId: "ses_chooser", command: "openUrl", url: "http://localhost:3000/" })
    const tools = latest().webContents.debugger
    expect(tools.attached).toBe(true)
    expect(tools.sent).toEqual([
      { method: "Page.enable" },
      { method: "Page.addScriptToEvaluateOnNewDocument", params: expect.anything() },
      { method: "Page.setInterceptFileChooserDialog", params: { enabled: true } },
    ])
    // A chooser the page's own script opens is dropped, and the next report says so.
    tools.emit("message", {}, "Page.fileChooserOpened", { mode: "selectSingle" })
    const report = await run({ contextId: "ses_chooser", command: "wait", milliseconds: 0 })
    expect(report.pageErrors).toContain(
      "The page tried to open a file picker. Vector never opens one in a page; hand that step to the user.",
    )
    // A dialog the debugger would hold is answered as the browser's own setting answers it, and a page is left.
    tools.sent.length = 0
    tools.emit("message", {}, "Page.javascriptDialogOpening", { type: "confirm", message: "Discard?" })
    tools.emit("message", {}, "Page.javascriptDialogOpening", { type: "beforeunload", message: "" })
    expect(tools.sent).toEqual([
      { method: "Page.handleJavaScriptDialog", params: { accept: false } },
      { method: "Page.handleJavaScriptDialog", params: { accept: true } },
    ])
    expect((await run({ contextId: "ses_chooser", command: "press", key: "Tab", settle: false })).ok).toBe(true)
    // Detached by something else, the tab is no longer driven.
    tools.emit("detach", {}, "canceled_by_user")
    const unheld =
      "Vector did not act on this page: it cannot keep the page from opening a file picker here, because the browser's debugger did not attach. Close any developer tools open on it, or open the page again."
    expect(await run({ contextId: "ses_chooser", command: "press", key: "Tab", settle: false })).toMatchObject({
      ok: false,
      error: unheld,
    })
    debuggers.refuse = true
    try {
      await run({ contextId: "ses_chooser", command: "openTab", url: "http://localhost:3000/two" })
      for (const input of [
        { command: "click", selector: "#pay" },
        { command: "press", key: "Enter" },
        { command: "type", selector: "#q", text: "x" },
      ] as const)
        expect(await run({ contextId: "ses_chooser", settle: false, ...input })).toMatchObject({
          ok: false,
          error: unheld,
        })
      expect(latest().webContents.inputs).toEqual([])
      // Reading the page still works.
      expect((await run({ contextId: "ses_chooser", command: "wait", milliseconds: 0 })).ok).toBe(true)
    } finally {
      debuggers.refuse = false
    }
    // A closed tab lets its debugger go.
    await run({ contextId: "ses_chooser", command: "closeBrowser" })
    expect(tools.attached).toBe(false)
  })

  test("console, errors, the request log and dialogs belong to their tab; downloads stay off in every tab", async () => {
    await run({ contextId: "ses_logs", command: "openUrl", url: "http://localhost:3000/" })
    const one = latest().webContents
    one.emit("console-message", { level: "error", message: "one failed", sourceId: "app.js", lineNumber: 3 })
    await run({ contextId: "ses_logs", command: "openTab", url: "http://localhost:3000/two" })
    const two = latest().webContents
    two.emit("console-message", { level: "info", message: "two loaded", sourceId: "", lineNumber: 0 })
    const prevented: string[] = []
    session().emit(
      "will-download",
      { preventDefault: () => prevented.push("download") },
      { getURL: () => "http://localhost:3000/a.zip" },
      two,
    )
    const shown = await run({ contextId: "ses_logs", command: "listTabs" })
    expect(shown.console.map((entry) => entry.message)).toEqual(["two loaded"])
    expect(prevented).toEqual(["download"])
    expect(shown.networkErrors).toEqual([{ url: "http://localhost:3000/a.zip", error: agent.DOWNLOADS_OFF }])
    const first = await run({ contextId: "ses_logs", command: "switchTab", tabId: "tab_1" })
    expect(first.console.map((entry) => entry.message)).toEqual(["one failed"])
    expect(first.networkErrors).toEqual([])
    await run({ contextId: "ses_logs", command: "closeBrowser" })
  })
})

describe("the request log", () => {
  test("a page cannot make its own log slow, or leave half a secret or a coloured one in it", async () => {
    await run({ contextId: "ses_long", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    const say = (message: string) =>
      page.emit("console-message", { level: "info", message, sourceId: "", lineNumber: 1 })
    const started = performance.now()
    say("-eyJaaaaaaaaaaa".repeat(20_000))
    const id = ++ids.request
    const url = `http://localhost:3000/?a=${"-eyJaaaaaaaaaaa".repeat(20_000)}`
    session().web.get("sendHeaders")!({ id, url, method: "GET", webContentsId: page.id, resourceType: "xhr" })
    session().web.get("completed")!({
      id,
      url,
      method: "GET",
      webContentsId: page.id,
      resourceType: "xhr",
      statusCode: 200,
    })
    expect(performance.now() - started).toBeLessThan(1_000)
    say(`token=${"x".repeat(3_978)} ghp_leaked${"a".repeat(40)}`)
    say("\u001b[32mtoken\u001b[39m=\u001b[33mleaked\u001b[39m")
    say("{ token: { value: 'leaked', type: 'x' } }")
    const agents = await run({ contextId: "ses_long", command: "listTabs" })
    expect(agents.console).toHaveLength(4)
    const texts = agent.readBrowserAgentLogs("ses_long")
    expect(JSON.stringify(texts)).not.toMatch(/leaked|ghp_|u001b/)
    expect(texts.console[0]!.message.length).toBeLessThanOrEqual(2_000)
    await run({ contextId: "ses_long", command: "closeBrowser" })
  })

  test("a page that logs without end costs the app little, and Inspect gets its newest lines first", async () => {
    await run({ contextId: "ses_loop", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    const slow = "a.".repeat(20_000)
    const say = (level: string, message: string) =>
      page.emit("console-message", { level, message, sourceId: "", lineNumber: 1 })
    const spent = (work: () => void) => {
      const started = performance.now()
      work()
      return performance.now() - started
    }
    say("info", "first token=leaked")
    expect(spent(() => Array.from({ length: 198 }, (_, index) => say("info", `${index} ${slow}`)))).toBeLessThan(500)
    expect(spent(() => Array.from({ length: 120 }, (_, index) => say("error", `${index} ${slow}`)))).toBeLessThan(500)
    Array.from({ length: 198 }, (_, index) => say("info", `${index} ${slow}`))
    say("info", "last token=leaked")
    const read = () => agent.readBrowserAgentLogs("ses_loop").console
    const first = { rows: [] as ReturnType<typeof read> }
    expect(spent(() => (first.rows = read()))).toBeLessThan(500)
    expect(first.rows).toHaveLength(200)
    expect(first.rows.at(-1)!.message).toBe("last token=[REDACTED]")
    expect(first.rows[0]!.message).toBe("…")
    // Each read goes on where the one before it stopped, and a line keeps its id.
    const all = Array.from({ length: 200 }, read).at(-1)!
    expect(all.map((entry) => entry.id)).toEqual(first.rows.map((entry) => entry.id))
    expect(all.filter((entry) => entry.message === "…")).toEqual([])
    expect(JSON.stringify(all)).not.toContain("leaked")
    await run({ contextId: "ses_loop", command: "closeBrowser" })
  })

  test("the agent gets the requests of the page it is on, not of a site the tab was on before", async () => {
    const contextId = "ses_before"
    await run({ contextId, command: "openUrl", url: "https://mail.example.com/", allowExternal: true })
    const page = latest().webContents
    const request = (url: string, more: object = {}) => {
      const details = { id: ++ids.request, url, method: "GET", webContentsId: page.id, resourceType: "xhr", ...more }
      session().web.get("sendHeaders")!(details)
      return () => session().web.get("completed")!({ ...details, statusCode: 200 })
    }
    request("https://mail.example.com/inbox/42")()
    const late = request("https://mail.example.com/late")
    request("http://localhost:3000/", { resourceType: "mainFrame" })()
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/" })
    late()
    // Sent as the page closed, when the next one was shown already.
    request("https://mail.example.com/bye", { referrer: "https://mail.example.com/", frame: null })()
    request("http://localhost:3000/api")()
    // Stopped before it was sent, as Vector Local stops one.
    session().web.get("errorOccurred")!({
      ...{ id: ++ids.request, url: "https://cdn.example.net/font", method: "GET", webContentsId: page.id },
      ...{ resourceType: "font", error: "net::ERR_BLOCKED_BY_CLIENT" },
    })
    const logs = await run({ contextId, command: "readLogs" })
    expect(logs.network?.map((entry) => entry.url)).toEqual([
      "http://localhost:3000/",
      "http://localhost:3000/api",
      "https://cdn.example.net/font",
    ])
    // Inspect is the user's: it has them all.
    expect(agent.readBrowserAgentLogs(contextId).requests).toHaveLength(6)
    // On another site, a local page's requests are still there.
    await run({ contextId, command: "openUrl", url: "https://docs.example.org/", allowExternal: true })
    const later = await run({ contextId, command: "readLogs" })
    expect(later.network).toEqual(logs.network)
    // On another page of the same site, what the one before it asked for is not.
    const urls = async () => (await run({ contextId, command: "readLogs" })).network?.map((entry) => entry.url).slice(3)
    request("https://docs.example.org/", { resourceType: "mainFrame" })()
    request("https://docs.example.org/private")()
    expect(await urls()).toEqual(["https://docs.example.org/", "https://docs.example.org/private"])
    request("https://docs.example.org/next", { resourceType: "mainFrame" })()
    request("https://docs.example.org/open")()
    expect(await urls()).toEqual(["https://docs.example.org/next", "https://docs.example.org/open"])
    await run({ contextId, command: "closeBrowser" })
  })

  test("lists each request of the tab, redacted; failed answers and failed requests are network errors too", async () => {
    await run({ contextId: "ses_requests", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    const send = (url: string, type: string) => {
      const id = ++ids.request
      session().web.get("sendHeaders")!({ id, url, method: "GET", webContentsId: page.id, resourceType: type })
      return id
    }
    const api = send("http://localhost:3000/api/items?token=secret123", "xhr")
    session().web.get("completed")!({
      id: api,
      url: "http://localhost:3000/api/items?token=secret123",
      method: "GET",
      webContentsId: page.id,
      resourceType: "xhr",
      statusCode: 404,
    })
    const refused = send("http://localhost:4000/events", "other")
    session().web.get("errorOccurred")!({
      id: refused,
      url: "http://localhost:4000/events",
      method: "GET",
      webContentsId: page.id,
      resourceType: "other",
      error: "net::ERR_CONNECTION_REFUSED",
    })
    const aborted = send("http://localhost:3000/slow.js", "script")
    session().web.get("errorOccurred")!({
      id: aborted,
      url: "http://localhost:3000/slow.js",
      method: "GET",
      webContentsId: page.id,
      resourceType: "script",
      error: "net::ERR_ABORTED",
    })
    Array.from({ length: 40 }, (_, index) =>
      page.emit("console-message", { level: "warning", message: `warning ${index}`, sourceId: "", lineNumber: 0 }),
    )
    const logs = await run({ contextId: "ses_requests", command: "readLogs" })
    expect(logs.network).toEqual([
      {
        method: "GET",
        url: expect.stringContaining("http://localhost:3000/api/items"),
        type: "xhr",
        status: 404,
        at: expect.any(String),
        durationMs: expect.any(Number),
      },
      expect.objectContaining({ url: "http://localhost:4000/events", error: "net::ERR_CONNECTION_REFUSED" }),
      expect.objectContaining({ url: "http://localhost:3000/slow.js", error: "net::ERR_ABORTED" }),
    ])
    expect(JSON.stringify(logs)).not.toContain("secret123")
    expect(logs.networkErrors).toEqual([
      { url: expect.stringContaining("/api/items"), method: "GET", status: 404 },
      { url: "http://localhost:4000/events", method: "GET", error: "net::ERR_CONNECTION_REFUSED" },
    ])
    // readLogs reports the whole console; other reports its end.
    expect(logs.console).toHaveLength(40)
    expect((await run({ contextId: "ses_requests", command: "listTabs" })).console).toHaveLength(30)
    await run({ contextId: "ses_requests", command: "closeBrowser" })
  })
})

describe("the device Inspect shows the page as", () => {
  const device = { width: 768, height: 1024, zoom: 0.5, radius: 12 }
  const full = { deviceScaleFactor: 0, mobile: false, dontSetVisibleSize: true }
  const show = async (contextId: string) => {
    const { event, window } = panel()
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    const measure = (input: Partial<BrowserAgentInput>) =>
      run({ contextId, command: "setBounds", bounds: BOUNDS, ...input }, event)
    return Object.assign(measure, { window })
  }
  /** What the debugger was asked of a page's size, in order. */
  const asked = (contents: FakeContents) =>
    contents.debugger.sent.flatMap((item) =>
      item.method === "Emulation.setDeviceMetricsOverride"
        ? [item.params]
        : item.method === "Emulation.clearDeviceMetricsOverride"
          ? ["off"]
          : [],
    )

  test("the page is laid out at its size, scaled and in round corners only while it is in the frame", async () => {
    await run({ contextId: "ses_device", command: "openUrl", url: "http://localhost:3000/" })
    const view = latest()
    const measure = await show("ses_device")
    expect(asked(view.webContents)).toEqual([])
    await measure({ device })
    // Measured again as it was, nothing is asked twice.
    await measure({ device })
    const on = { ...full, width: 768, height: 1024, scale: 0.5 }
    expect([asked(view.webContents), view.radius]).toEqual([[on], 12])
    await run({ contextId: "ses_device", command: "openTab", url: "http://localhost:3000/two" })
    expect([asked(view.webContents), view.radius]).toEqual([[on, "off"], 0])
    // The new tab has it once it has a page: before that, the debugger forgets it.
    expect([asked(latest().webContents), latest().radius]).toEqual([[on], 12])
    await measure({})
    expect([asked(latest().webContents), latest().radius]).toEqual([[on, "off"], 0])
    await run({ contextId: "ses_device", command: "closeBrowser" })
  })

  test("the page answers light only while it is in the frame and asked to", async () => {
    const light = { ...device, light: true }
    const told = (contents: FakeContents) =>
      contents.debugger.sent.flatMap((item) => (item.method === "Emulation.setEmulatedMedia" ? [item.params] : []))
    const on = { features: [{ name: "prefers-color-scheme", value: "light" }] }
    const off = { features: [] }
    await run({ contextId: "ses_light", command: "openUrl", url: "http://localhost:3000/" })
    const first = latest().webContents
    const measure = await show("ses_light")
    await measure({ device })
    expect(told(first)).toEqual([])
    await measure({ device: light })
    await measure({ device: light })
    expect(told(first)).toEqual([on])
    await measure({ device })
    expect(told(first)).toEqual([on, off])
    await measure({ device: light })
    // Something else took the debugger, which ends it: it is asked for again.
    first.debugger.emit("detach", {}, "canceled_by_user")
    await measure({ device: light })
    expect(told(first)).toEqual([on, off, on, on])
    // Another tab in front has it from its first page on, and the one behind no longer.
    await run({ contextId: "ses_light", command: "openTab", url: "http://localhost:3000/two" })
    const second = latest().webContents
    expect([told(first).at(-1), told(second)]).toEqual([off, [on]])
    // Inspect is off, or the panel is closed.
    await measure({})
    expect(told(second)).toEqual([on, off])
    await measure({ device: light })
    await run({ contextId: "ses_light", command: "detach" })
    expect(told(second).at(-1)).toEqual(off)
    await run({ contextId: "ses_light", command: "closeBrowser" })
  })

  test("closing the panel puts the page back", async () => {
    await run({ contextId: "ses_undevice", command: "openUrl", url: "http://localhost:3000/" })
    const view = latest()
    const measure = await show("ses_undevice")
    await measure({ device })
    await run({ contextId: "ses_undevice", command: "detach" })
    expect([asked(view.webContents).at(-1), view.radius]).toEqual(["off", 0])
    await run({ contextId: "ses_undevice", command: "closeBrowser" })
  })

  test("another page of the site, and the zoom a person set for it, are never touched", async () => {
    zooms.set("localhost", 1.25)
    await run({ contextId: "ses_other", command: "openUrl", url: "http://localhost:4000/" })
    const other = latest().webContents
    await run({ contextId: "ses_framed", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    const measure = await show("ses_framed")
    await measure({ device })
    // Their zoom is taken out, so the page still has the device's size in its own pixels.
    expect(asked(page)).toEqual([{ ...full, width: 960, height: 1280, scale: 0.4 }])
    expect(agent.readBrowserAgentLogs("ses_framed").zoom).toBeUndefined()
    // A site without a zoom, and a load that fails there, whose page has none either.
    await run({ contextId: "ses_framed", command: "openUrl", url: "http://127.0.0.1:3000/" })
    expect(asked(page).at(-1)).toEqual({ ...full, width: 768, height: 1024, scale: 0.5 })
    await run({ contextId: "ses_framed", command: "openUrl", url: "http://localhost:3000/" })
    zooms.set("localhost", 1)
    page.emit("did-fail-provisional-load", {}, -102, "ERR_CONNECTION_REFUSED", "http://localhost:3000/", true)
    expect(asked(page).at(-1)).toEqual({ ...full, width: 768, height: 1024, scale: 0.5 })
    zooms.set("localhost", 1.25)
    await run({ contextId: "ses_framed", command: "closeBrowser" })
    expect(asked(other)).toEqual([])
    expect(Object.fromEntries(zooms)).toEqual({ localhost: 1.25 })
    zooms.clear()
    await run({ contextId: "ses_other", command: "closeBrowser" })
  })

  test("Vector's clicks and pointer land where the page is drawn", async () => {
    await run({ contextId: "ses_clicks", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    const measure = await show("ses_clicks")
    await measure({ device })
    page.executeJavaScriptInIsolatedWorld = (async () => ({ ok: true, hit: true, x: 600, y: 900 })) as never
    await run({ contextId: "ses_clicks", command: "click", selector: "#pay" })
    await run({ contextId: "ses_clicks", command: "hover", ref: "e1" })
    expect(page.inputs).toMatchObject(
      ["mouseMove", "mouseDown", "mouseUp", "mouseMove"].map((type) => ({ type, x: 300, y: 450 })),
    )
    await run({ contextId: "ses_clicks", command: "closeBrowser" })
  })

  test("the window's own zoom counts, and a page that cannot be scaled says so till it can", async () => {
    await run({ contextId: "ses_small", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    const measure = await show("ses_small")
    measure.window.zoom = 0.5
    const send = page.debugger.sendCommand.bind(page.debugger)
    page.debugger.sendCommand = async () => {
      throw new Error("No target available")
    }
    await measure({ device })
    await Bun.sleep(0)
    expect(agent.readBrowserAgentLogs("ses_small").zoom).toEqual({ least: 2, most: 2 })
    page.debugger.sendCommand = send
    await measure({ device })
    expect(asked(page)).toEqual([{ ...full, width: 768, height: 1024, scale: 0.25 }])
    expect(agent.readBrowserAgentLogs("ses_small").zoom).toBeUndefined()
    // Something else took the debugger, and the page is at full size again.
    page.debugger.emit("detach", {}, "canceled_by_user")
    expect(agent.readBrowserAgentLogs("ses_small").zoom).toEqual({ least: 2, most: 2 })
    await measure({ device })
    expect(asked(page)).toHaveLength(2)
    await run({ contextId: "ses_small", command: "closeBrowser" })
  })
})

describe("the logs Inspect reads", () => {
  type Ended = { statusCode?: number; responseHeaders?: Record<string, string[]>; error?: string }
  const request = (page: { id: number }, url: string, type: string) => {
    const details = { id: ++ids.request, url, method: "GET", webContentsId: page.id, resourceType: type }
    session().web.get("sendHeaders")!(details)
    return (outcome: Ended) =>
      session().web.get(outcome.error === undefined ? "completed" : "errorOccurred")!({ ...details, ...outcome })
  }

  test("every console level, and every request in the order it started, with what each one's row shows", async () => {
    await run({ contextId: "ses_inspect", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    ;["debug", "info", "warning", "error"].forEach((level, index) =>
      page.emit("console-message", {
        level,
        message: `${level} line`,
        sourceId: index ? "http://localhost:3000/app.js" : "",
        lineNumber: index,
      }),
    )
    // The document starts first and ends last, as a streamed page does.
    const document = request(page, "http://localhost:3000/", "mainFrame")
    await Bun.sleep(5)
    const style = request(page, "http://localhost:3000/app.css", "stylesheet")
    await Bun.sleep(5)
    const events = request(page, "http://localhost:4000/events", "xhr")
    style({ statusCode: 200, responseHeaders: { "Content-Length": ["9216"] } })
    events({ error: "net::ERR_CONNECTION_REFUSED" })
    document({ statusCode: 200, responseHeaders: { "content-length": ["chunked"] } })

    const logs = agent.readBrowserAgentLogs("ses_inspect")
    expect(logs).toMatchObject({ contextId: "ses_inspect", tabId: "tab_1", url: "http://localhost:3000/" })
    expect(logs.console).toEqual([
      { id: expect.any(String), level: "debug", message: "debug line" },
      { id: expect.any(String), level: "info", message: "info line", location: "http://localhost:3000/app.js:1" },
      { id: expect.any(String), level: "warn", message: "warning line", location: "http://localhost:3000/app.js:2" },
      { id: expect.any(String), level: "error", message: "error line", location: "http://localhost:3000/app.js:3" },
    ])
    const row = { id: expect.any(String), method: "GET", at: expect.any(String), durationMs: expect.any(Number) }
    expect(logs.requests).toEqual([
      { ...row, url: "http://localhost:3000/", type: "mainFrame", status: 200 },
      {
        ...row,
        url: "http://localhost:3000/app.css",
        type: "stylesheet",
        status: 200,
        bytes: 9216,
      },
      {
        ...row,
        url: "http://localhost:4000/events",
        type: "xhr",
        error: "net::ERR_CONNECTION_REFUSED",
      },
    ])
    await run({ contextId: "ses_inspect", command: "closeBrowser" })
  })

  test("the page a navigation leaves keeps its requests before the new page's, and a tie keeps the order", async () => {
    await run({ contextId: "ses_leave", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    const poll = request(page, "http://localhost:3000/poll", "xhr")
    await Bun.sleep(20)
    const next = request(page, "http://localhost:3000/next", "mainFrame")
    poll({ error: "net::ERR_ABORTED" })
    const first = request(page, "http://localhost:3000/first.js", "script")
    const second = request(page, "http://localhost:3000/second.js", "script")
    second({ statusCode: 200 })
    first({ statusCode: 200 })
    next({ statusCode: 200 })
    const requests = agent.readBrowserAgentLogs("ses_leave").requests
    expect(requests.map((entry) => new URL(entry.url).pathname)).toEqual(["/poll", "/next", "/first.js", "/second.js"])
    expect(requests[0]!.durationMs).toBeGreaterThanOrEqual(15)
    expect(Date.parse(requests[0]!.at)).toBeLessThan(Date.parse(requests[1]!.at))
    expect(agent.readBrowserAgentLogs("ses_leave").requests.map((entry) => entry.id)).toEqual(
      requests.map((entry) => entry.id),
    )
    // A page that is gone has nothing to read.
    page.destroyed = true
    expect(agent.readBrowserAgentLogs("ses_leave")).toEqual({
      contextId: "ses_leave",
      url: "",
      console: [],
      requests: [],
    })
    page.destroyed = false
    await run({ contextId: "ses_leave", command: "closeBrowser" })
  })

  test("reading leaves the agent's reports, its timeline and the idle clock as they were", async () => {
    await run({ contextId: "ses_quiet", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    page.emit("console-message", { level: "error", message: "broke", sourceId: "", lineNumber: 0 })
    request(
      page,
      "http://localhost:3000/a.js",
      "script",
    )({
      statusCode: 404,
      responseHeaders: { "Content-Length": ["12"] },
    })
    const { window } = panel()
    agent.setActivityTargets(() => [window as never])

    const first = agent.readBrowserAgentLogs("ses_quiet")
    // A reader that changes what it was handed changes only its own copy.
    first.console[0]!.message = "changed"
    first.requests.length = 0
    const second = agent.readBrowserAgentLogs("ses_quiet")
    expect(second.console.map((entry) => entry.message)).toEqual(["broke"])
    expect(second.console[0]!.id).toBe(first.console[0]!.id)
    expect(second.requests.map((entry) => entry.url)).toEqual(["http://localhost:3000/a.js"])
    expect(window.sent).toEqual([])

    const report = await run({ contextId: "ses_quiet", command: "readLogs" })
    expect(report.console).toEqual([{ level: "error", message: "broke", location: undefined }])
    // Neither the id nor the size reaches the agent's own report.
    expect(report.network).toEqual([
      {
        method: "GET",
        url: "http://localhost:3000/a.js",
        type: "script",
        status: 404,
        at: expect.any(String),
        durationMs: expect.any(Number),
      },
    ])
    expect(report.networkErrors).toHaveLength(1)
    expect(report.actions.map((action) => action.label)).toEqual([
      "Read the logs",
      expect.stringContaining("localhost:3000"),
      "Controlled browser launched",
    ])

    // A command does tell the window, so the silence above was the read's.
    expect(window.sent.length).toBeGreaterThan(0)
    agent.setActivityTargets(() => [])

    // Idle since its last command, not since the last read.
    const idleFrom = Date.now()
    await Bun.sleep(20)
    agent.readBrowserAgentLogs("ses_quiet")
    expect(agent.closeIdleContexts(idleFrom + agent.IDLE_CLOSE_MS + 1)).toContain("ses_quiet")
  })

  test("the agent's own reports are what they were without Inspect, but for a text too long to read", async () => {
    await run({ contextId: "ses_plain", command: "openUrl", url: "http://localhost:3000/?queryKey=todos&page=2" })
    const page = latest().webContents
    const say = (message: string, sourceId = "") =>
      page.emit("console-message", { level: "error", message, sourceId, lineNumber: 7 })
    const id = "0a1b2c3d4e5f60718293a4b5c6d7e8f9"
    const messages = [
      `TypeError: x is undefined, keyCode: 13, primaryKey: id, session: started, commit of ${id}`,
      "\u001b[31msession: started\u001b[39m\nqueryKey: todos",
      // Longer than Inspect shows of one.
      `keyCode: 13 ${"b ".repeat(4_900)}`,
    ]
    messages.forEach((message) => say(message, `http://localhost:3000/${id}/app.js?v=${id}`))
    say("api_key=leaked1")
    const url = `http://localhost:3000/api/${id}?queryKey=todos&keyCode=13&list=${"b,".repeat(2_000)}`
    request(page, url, "xhr")({ statusCode: 404 })
    const report = await run({ contextId: "ses_plain", command: "readLogs" })
    const location = `http://localhost:3000/${id}/app.js?v=${id}:7`
    expect(report.console).toEqual([
      ...messages.map((message) => ({ level: "error" as const, message, location })),
      { level: "error", message: "api_key=[REDACTED]", location: undefined },
    ])
    expect(report.network!.at(-1)!.url).toBe(url)
    expect(report.networkErrors.at(-1)!.url).toBe(url)
    expect(report.url).toBe("http://localhost:3000/?queryKey=todos&page=2")
    // The same entries, as Inspect shows them.
    const shown = agent.readBrowserAgentLogs("ses_plain")
    expect(shown.console[0]!.message).toBe(
      "TypeError: x is undefined, keyCode: [REDACTED], primaryKey: [REDACTED], session: [REDACTED], commit of [REDACTED]",
    )

    // One a page made too long is cut, with no half secret at the end, and costs no more than another.
    const started = performance.now()
    say("-eyJaaaaaaaaaaa".repeat(20_000))
    say(`${"b ".repeat(4_990)}ghp_leaked${"a".repeat(40)} ${"b ".repeat(5_000)}`)
    expect(performance.now() - started).toBeLessThan(500)
    const long = (await run({ contextId: "ses_plain", command: "readLogs" })).console.slice(-2)
    long.forEach((entry) => expect(entry.message.length).toBeLessThanOrEqual(10_000))
    expect(long[1]!.message).toEndWith("b …")
    expect(JSON.stringify(long)).not.toContain("ghp_")
    await run({ contextId: "ses_plain", command: "closeBrowser" })
  })

  test("secrets are masked and long text is cut", async () => {
    await run({ contextId: "ses_masked", command: "openUrl", url: "http://localhost:3000/?token=pagesecret" })
    const page = latest().webContents
    page.emit("console-message", {
      level: "info",
      message: "Authorization: Bearer consolesecret",
      sourceId: "http://localhost:3000/app.js?key=sourcesecret",
      lineNumber: 1,
    })
    page.emit("console-message", { level: "info", message: "x".repeat(50_000), sourceId: "", lineNumber: 0 })
    request(page, "http://localhost:3000/api?access_token=urlsecret", "xhr")({ statusCode: 200 })
    request(page, `data:image/png;base64,${"A".repeat(50_000)}`, "image")({ statusCode: 200 })
    const long = "y".repeat(50_000)
    page.emit("console-message", { level: "info", message: "far", sourceId: `file:///${long}`, lineNumber: 1 })
    request(page, "http://localhost:3000/b", "xhr")({ error: `token=errorsecret ${long}` })
    const logs = agent.readBrowserAgentLogs("ses_masked")
    expect(JSON.stringify(logs)).not.toMatch(/pagesecret|consolesecret|sourcesecret|urlsecret|errorsecret/)
    expect(logs.url).toContain("http://localhost:3000/")
    expect(logs.console[0]!.message).toContain("[REDACTED]")
    expect(logs.console[1]!.message).toHaveLength(2_000)
    expect(logs.console[1]!.message.endsWith("…")).toBe(true)
    expect(logs.console[2]!.location).toHaveLength(2_000)
    expect(logs.requests[2]!.error).toHaveLength(2_000)
    page.url = `http://localhost:3000/${long}`
    expect(agent.readBrowserAgentLogs("ses_masked").url).toHaveLength(2_000)
    expect(logs.requests[1]!.url).toHaveLength(2_000)
    expect(logs.requests[1]!.url.startsWith("data:image/png")).toBe(true)
    await run({ contextId: "ses_masked", command: "closeBrowser" })
  })

  test("no row carries a cookie, a credentials header or a password", async () => {
    await run({ contextId: "ses_headers", command: "openUrl", url: "http://localhost:3000/#code=leaked0" })
    const page = latest().webContents
    ;[
      "cookie: theme=dark; sid=leaked1",
      "Authorization: token leaked2",
      "password: my leaked3 phrase",
      '{"set-cookie":"a=1; b=leaked4"}',
    ].forEach((message) =>
      page.emit("console-message", {
        level: "info",
        message,
        sourceId: "http://localhost:3000/a.js?session=leaked5",
        lineNumber: 1,
      }),
    )
    request(page, "wss://me:leaked6@localhost:3000/live?jwt=leaked7", "webSocket")({ error: "password leaked8" })
    const logs = agent.readBrowserAgentLogs("ses_headers")
    expect(logs.console).toHaveLength(4)
    expect(logs.requests).toHaveLength(1)
    expect(JSON.stringify(logs)).not.toContain("leaked")
    await run({ contextId: "ses_headers", command: "closeBrowser" })
  })

  test("reads the tab asked for, the active one by default, and opens no browser", async () => {
    const before = views.length
    const none = { url: "", console: [], requests: [] }
    expect(agent.readBrowserAgentLogs("ses_two")).toEqual({ contextId: "ses_two", ...none })
    expect(views.length).toBe(before)

    await run({ contextId: "ses_two", command: "openUrl", url: "http://localhost:3000/" })
    latest().webContents.emit("console-message", { level: "info", message: "one", sourceId: "", lineNumber: 0 })
    await run({ contextId: "ses_two", command: "openTab", url: "http://localhost:3000/two" })
    latest().webContents.emit("console-message", { level: "info", message: "two", sourceId: "", lineNumber: 0 })
    const messages = (tabId?: string) =>
      agent.readBrowserAgentLogs("ses_two", tabId).console.map((entry) => entry.message)
    expect(messages()).toEqual(["two"])
    expect(messages("tab_1")).toEqual(["one"])
    expect(agent.readBrowserAgentLogs("ses_two", "tab_9")).toEqual({ contextId: "ses_two", ...none })
    await run({ contextId: "ses_two", command: "closeBrowser" })
    expect(agent.readBrowserAgentLogs("ses_two")).toEqual({ contextId: "ses_two", ...none })
  })
})

describe("settling after a driving command", () => {
  test("waits until the tab has had no request in flight for half a second, and says how it settled", async () => {
    await run({ contextId: "ses_settle", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    const id = ++ids.request
    session().web.get("sendHeaders")!({
      id,
      url: "http://localhost:3000/api/save",
      method: "POST",
      webContentsId: page.id,
      resourceType: "fetch",
    })
    setTimeout(
      () =>
        session().web.get("completed")!({
          id,
          url: "http://localhost:3000/api/save",
          method: "POST",
          webContentsId: page.id,
          resourceType: "fetch",
          statusCode: 200,
        }),
      400,
    )
    const started = Date.now()
    const pressed = await run({ contextId: "ses_settle", command: "press", key: "Tab" })
    expect(pressed.ok).toBe(true)
    expect(pressed.settled).toMatchObject({ navigated: false, idle: true })
    expect(pressed.settled!.waitedMs).toBeGreaterThanOrEqual(850)
    expect(Date.now() - started).toBeGreaterThanOrEqual(850)
    // Told not to, it returns once the key is sent.
    const quick = await run({ contextId: "ses_settle", command: "press", key: "Tab", settle: false })
    expect(quick.settled).toBeUndefined()
    // A load the action starts is waited for, and counts as a navigation.
    page.loading = true
    setTimeout(() => {
      page.loading = false
      page.commit("http://localhost:3000/next")
    }, 400)
    const navigated = await run({ contextId: "ses_settle", command: "press", key: "Enter" })
    expect(navigated.settled).toMatchObject({ navigated: true, idle: true })
    expect(navigated.url).toBe("http://localhost:3000/next")
    await run({ contextId: "ses_settle", command: "closeBrowser" })
  })

  test("a request that never ends lets the command go after five seconds, not idle", async () => {
    await run({ contextId: "ses_busy", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    session().web.get("sendHeaders")!({
      id: ++ids.request,
      url: "http://localhost:3000/stream",
      method: "GET",
      webContentsId: page.id,
      resourceType: "xhr",
    })
    const pressed = await run({ contextId: "ses_busy", command: "press", key: "Tab" })
    expect(pressed.settled).toMatchObject({ navigated: false, idle: false })
    expect(pressed.settled!.waitedMs).toBeGreaterThanOrEqual(5_000)
    await run({ contextId: "ses_busy", command: "closeBrowser" })
  }, 15_000)

  test("reload, back and forward wait for their navigation; back and forward with no history fail", async () => {
    await run({ contextId: "ses_history", command: "openUrl", url: "http://localhost:3000/a" })
    expect(await run({ contextId: "ses_history", command: "goBack" })).toMatchObject({
      ok: false,
      error: "There is no earlier page in this tab.",
    })
    expect(await run({ contextId: "ses_history", command: "goForward" })).toMatchObject({
      ok: false,
      error: "There is no later page in this tab.",
    })
    await run({ contextId: "ses_history", command: "openUrl", url: "http://localhost:3000/b" })
    const back = await run({ contextId: "ses_history", command: "goBack", settle: false })
    expect(back).toMatchObject({ ok: true, url: "http://localhost:3000/a" })
    const forward = await run({ contextId: "ses_history", command: "goForward" })
    expect(forward).toMatchObject({ ok: true, url: "http://localhost:3000/b" })
    expect(forward.settled).toMatchObject({ idle: true })
    const reloaded = await run({ contextId: "ses_history", command: "reload" })
    expect(reloaded).toMatchObject({ ok: true, settled: { navigated: true } })
    await run({ contextId: "ses_history", command: "closeBrowser" })
  })
})

describe("navigation rules", () => {
  test("the user's own Preview navigation follows a redirect to another site; the agent's does not", async () => {
    const { event } = panel()
    await run({ contextId: "ses_user", command: "attach", bounds: BOUNDS }, event)
    latest().webContents.redirects.set("https://google.com/", { url: "https://www.google.com/", isMainFrame: true })
    const user = await run(
      { contextId: "ses_user", command: "openUrl", url: "https://google.com", allowExternal: true },
      event,
    )
    expect(user).toMatchObject({ ok: true, url: "https://www.google.com/" })
    await run({ contextId: "ses_user", command: "closeBrowser" })

    await run({ contextId: "ses_agent", command: "wait", milliseconds: 0 })
    latest().webContents.redirects.set("https://google.com/", { url: "https://www.google.com/", isMainFrame: true })
    const automated = await run({
      contextId: "ses_agent",
      command: "openUrl",
      url: "https://google.com",
      allowExternal: true,
    })
    expect(automated.ok).toBe(false)
    expect(automated.error).toContain("did not follow https://www.google.com/")
    await run({ contextId: "ses_agent", command: "closeBrowser" })
  })

  test("each tab says who opened its site, until an import takes that back", async () => {
    const { event } = panel()
    const contextId = "ses_by"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/" })
    await run({ contextId, command: "openTab", url: "https://docs.example.com/guide", allowExternal: true })
    await run({ contextId, command: "openTab", url: "https://mail.example.org/inbox", allowExternal: true }, event)
    const by = async () => (await run({ contextId, command: "listTabs" })).tabs?.map((tab) => tab.by)
    expect(await by()).toEqual([undefined, "agent", "user"])
    // The agent is let onto the user's site too.
    await run({ contextId, command: "openTab", url: "https://mail.example.org/sent", allowExternal: true })
    expect(await by()).toEqual([undefined, "agent", "agent", "agent"])
    agent.forgetApprovals((host) => host === "mail.example.org")
    expect(await by()).toEqual([undefined, "agent", undefined, undefined])
    await run({ contextId, command: "closeBrowser" })
  })

  test("a page the agent was not let onto says only which site it tried to go to", async () => {
    const { event } = panel()
    const contextId = "ses_theirs"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    const to = "https://calendar.example.com/salary?with=someone"
    const wait = () => run({ contextId, command: "wait", milliseconds: 0 })
    const leaves = (page: { emit: (name: string, ...input: unknown[]) => void }) => {
      const move = preventable({})
      page.emit("will-navigate", move, to)
      expect(move.prevented()).toBe(true)
    }
    await run({ contextId, command: "openUrl", url: "https://mail.example.org/", allowExternal: true }, event)
    const theirs = latest().webContents
    await run({ contextId, command: "openTab", url: "http://localhost:3000/" })
    const mine = latest().webContents
    await Bun.sleep(0)
    leaves(theirs)
    const told = await wait()
    expect(told).toMatchObject({ ok: false, url: "http://localhost:3000/" })
    expect(told.error).toContain("did not follow https://calendar.example.com: https://calendar.example.com is not")
    // Its own page names the address in full, so the agent can ask to open it.
    leaves(mine)
    expect((await wait()).error).toContain(`did not follow ${to}: `)
    await run({ contextId, command: "closeBrowser" })
  })

  // The user's own page, which the agent was not let onto, with something to tell in every place a report has for it.
  const MAIL = "https://mail.example.org/salary?thread=7"
  const theirs = async (contextId: string, who: "user" | "agent" = "user") => {
    const { event } = panel()
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: MAIL, allowExternal: true }, who === "user" ? event : undefined)
    const page = latest().webContents
    page.title = "Your salary"
    page.emit("console-message", { level: "error", message: "salary", sourceId: MAIL, lineNumber: 1 })
    page.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", "https://mail.example.org/salary.png", false)
    return { event, page }
  }

  // What a report tells the agent: the engine leaves `actions`, the panel's own list, out.
  const told = (report: { actions: unknown }) => JSON.stringify({ ...report, actions: [] })

  test("an address that does not answer leaves nothing of the page before it", async () => {
    const contextId = "ses_refused"
    const dead = "http://localhost:4999/"
    // The agent's address takes the place of its own page only, so there the page before is one it was let onto.
    for (const who of ["agent", "user"] as const) {
      const { event, page } = await theirs(contextId, who)
      page.gives.set(dead, "error")
      const opened = await run({ contextId, command: "openUrl", url: dead }, who === "user" ? event : undefined)
      expect(opened).toMatchObject({ ok: false, url: dead })
      const next = await run({ contextId, command: "readLogs" })
      for (const report of [opened, next]) expect(told(report)).not.toMatch(/salary/i)
      expect(next.networkErrors?.map((item) => item.url)).toEqual([dead, dead])
      await run({ contextId, command: "closeBrowser" }, event)
    }
  })

  test("a report holds nothing of a page another took the place of while it answered", async () => {
    const contextId = "ses_late"
    const drained = { issues: ["Error: salary"], dialogs: [{ type: "alert", message: "Salary" }] }
    // As the page hands over its errors, and as it is read.
    for (const at of ["issues", "page"]) {
      const { event, page } = await theirs(contextId)
      page.executeJavaScript = async (code) => {
        const issues = code.includes("const issues = window.__vectorAgentIssues")
        if (page.url === MAIL && issues === (at === "issues")) {
          page.title = "Mine"
          page.commit("http://localhost:3000/")
          return issues ? drained : { title: "Your salary", textSample: "Salary", interactives: [], inputs: [] }
        }
        return undefined
      }
      const report = await run({ contextId, command: "listTabs" })
      expect(report).toMatchObject({ url: "http://localhost:3000/" })
      expect(told(report)).not.toMatch(/salary/i)
      await run({ contextId, command: "closeBrowser" }, event)
    }
  })

  test("a report shows nothing of a page that came in front while the one it names answered", async () => {
    const contextId = "ses_in_front"
    const { event, page: mail } = await theirs(contextId)
    await run({ contextId, command: "openTab", url: "http://localhost:3000/" }, event)
    const page = latest().webContents
    page.emit("page-title-updated", {}, "Mine")
    page.executeJavaScript = async () => {
      // The user's page opens one of its own as this one hands over its errors.
      if (latest().webContents !== page) return undefined
      jest.setSystemTime(Date.now() + 60_000)
      mail.openHandler!({ url: "https://mail.example.org/salary/9" })
      jest.setSystemTime()
      const opened = latest().webContents
      opened.executeJavaScript = async (code) =>
        code.includes("const issues = window.__vectorAgentIssues")
          ? undefined
          : { title: "Your salary", textSample: "Salary", interactives: [], inputs: [] }
      return undefined
    }
    const report = await run({ contextId, command: "listTabs" })
    expect(report).toMatchObject({ url: "http://localhost:3000/", title: "Mine", activeTab: "tab_3" })
    expect(JSON.stringify(report.domSummary)).not.toMatch(/salary/i)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a page that closes itself takes its tab along, also while a command still settles on it", async () => {
    const contextId = "ses_closes"
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/" })
    await run({ contextId, command: "openTab", url: "http://localhost:3000/two" })
    const page = latest()
    // The key starts a load, and the page closes before it ends.
    page.page.sendInputEvent = () => void (page.page.loading = true)
    const pressing = run({ contextId, command: "press", key: "a" })
    setTimeout(() => page.page.close(), 1_000)
    const report = await pressing
    expect(report.error).toBeUndefined()
    expect(report.tabs?.map((tab) => tab.id)).toEqual(["tab_1"])
    await run({ contextId, command: "closeBrowser" })
  })

  // Electron never answers what a page was asked when that page closes first.
  const never = () => new Promise<undefined>(() => {})
  const closing = (view: FakeView) => {
    Object.assign(view.page, { executeJavaScript: never, executeJavaScriptInIsolatedWorld: never })
    setTimeout(() => view.page.close(), 50)
  }

  test("opening an address ends at once when its page closes itself, for the agent and for the user", async () => {
    const contextId = "ses_opened_gone"
    const { event } = panel()
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    for (const by of [undefined, event]) {
      await run({ contextId, command: "openTab", url: "http://localhost:3000/" }, by)
      await run({ contextId, command: "openTab", url: "http://localhost:3000/two" }, by)
      closing(latest())
      const opened = await run({ contextId, command: "openUrl", url: "http://localhost:3000/three" }, by)
      expect(opened).toMatchObject({ ok: false, error: agent.PAGE_GONE, browserStatus: "running" })
      expect((await run({ contextId, command: "listTabs" })).ok).toBe(true)
    }
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a command that asks a page something ends at once when that page closes", async () => {
    const contextId = "ses_asked_gone"
    const asks: BrowserAgentInput[] = [
      { command: "waitForText", text: "Done" },
      { command: "readPage" },
      { command: "inspectPageHtml" },
    ]
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/" })
    for (const ask of asks) {
      await run({ contextId, command: "openTab", url: "http://localhost:3000/two" })
      closing(latest())
      const report = await run({ contextId, ...ask })
      expect(report).toMatchObject({ ok: false, error: agent.PAGE_GONE, url: "http://localhost:3000/" })
    }
    await run({ contextId, command: "closeBrowser" })
  })

  test("a page that closes as a report asks it leaves nothing in that report", async () => {
    const contextId = "ses_report_gone"
    const { event, page } = await theirs(contextId)
    page.title = "Your salary"
    closing(latest())
    const report = await run({ contextId, command: "readLogs" })
    expect(report).toMatchObject({ ok: true, url: "", title: "", console: [], networkErrors: [], tabs: [] })
    expect(report.network).toBeUndefined()
    expect(told(report)).not.toMatch(/salary/i)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a page that breaks off after it landed keeps what it said", async () => {
    const contextId = "ses_broken_off"
    const url = "http://localhost:3000/"
    await run({ contextId, command: "openUrl", url })
    const page = latest().webContents
    page.emit("console-message", { level: "error", message: "own error", sourceId: url, lineNumber: 1 })
    page.emit("did-fail-load", {}, -354, "", url, true)
    const report = await run({ contextId, command: "readLogs" })
    expect(report.console.map((entry) => entry.message)).toEqual(["own error"])
    expect(report.networkErrors?.map((item) => item.status)).toEqual([-354])
    await run({ contextId, command: "closeBrowser" })
  })

  test("a report names the page it read, also when the user brings another in front meanwhile", async () => {
    const contextId = "ses_switched"
    const { event, page } = await theirs(contextId)
    await run({ contextId, command: "openTab", url: "http://localhost:3000/" }, event)
    await run({ contextId, command: "switchTab", tabId: "tab_1" }, event)
    const answer = Promise.withResolvers<undefined>()
    page.executeJavaScript = () => answer.promise
    const listing = run({ contextId, command: "listTabs" })
    await Bun.sleep(5)
    const picked = run({ contextId, command: "switchTab", tabId: "tab_2" }, event)
    await Bun.sleep(5)
    answer.resolve(undefined)
    await picked
    expect(await listing).toMatchObject({ url: MAIL, activeTab: "tab_2" })
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("an address of the user's that gives no page is listed by its site on the page that stays", async () => {
    const { event } = panel()
    const contextId = "ses_no_page"
    const file = "https://bank.example.com/salary-7.pdf?account=t0p"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    page.gives.set(file, "nothing")
    const errors = async () => (await run({ contextId, command: "readLogs" })).networkErrors
    const downloads = () =>
      partitions.get("persist:vector-browser")!.emit("will-download", preventable({}), { getURL: () => file }, page)
    await run({ contextId, command: "openUrl", url: file, allowExternal: true }, event)
    downloads()
    const site = "https://bank.example.com"
    expect(await errors()).toEqual([
      { url: site, error: `Could not open ${site}.` },
      { url: site, error: agent.DOWNLOADS_OFF },
    ])
    // Once the agent asked for that site itself, it is told the whole address.
    await run({ contextId, command: "clearLogs" })
    await run({ contextId, command: "scroll", settle: false })
    await run({ contextId, command: "openUrl", url: file, allowExternal: true, settle: false })
    downloads()
    expect((await errors())?.map((item) => item.url)).toEqual([file, file])
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("an address of the agent's that gives no page leaves the user's page theirs", async () => {
    const contextId = "ses_stays"
    const { event, page } = await theirs(contextId)
    const login = "https://login.example.org/salary?user=t0p"
    await run({ contextId, command: "openTab", url: "https://login.example.org/", allowExternal: true }, event)
    await run({ contextId, command: "switchTab", tabId: "tab_1" }, event)
    gives.set("http://localhost:3000/report.csv", "nothing")
    expect(await run({ contextId, command: "openUrl", url: "http://localhost:3000/report.csv" })).toMatchObject({
      ok: false,
      url: "http://localhost:3000/report.csv",
      activeTab: "tab_3",
    })
    gives.clear()
    expect(page.url).toBe(MAIL)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/" })
    const goes = (url: string) => {
      const move = preventable({})
      page.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url, initiator: {} })
      page.emit("will-navigate", move, url)
      return !move.prevented()
    }
    // It may still go on to a site the user opened, and says no more than the site of one they did not.
    expect(goes(login)).toBe(true)
    expect(goes("https://other.example.org/salary")).toBe(false)
    const report = await run({ contextId, command: "wait", milliseconds: 0 })
    expect(report.error).toContain("did not follow https://other.example.org: ")
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("after an import, a page the agent acted in before says only which site it tried to go to", async () => {
    const contextId = "ses_acted"
    await run({ contextId, command: "openUrl", url: "https://my.example.com/", allowExternal: true })
    const page = latest().webContents
    const to = "https://login.example.org/?login_hint=someone"
    const leaves = () => page.emit("will-navigate", preventable({}), to)
    await run({ contextId, command: "press", key: "a" })
    await run({ contextId, command: "openTab", url: "http://localhost:3000/" })
    leaves()
    expect((await run({ contextId, command: "wait", milliseconds: 0 })).error).toContain(`did not follow ${to}: `)
    agent.forgetApprovals((host) => host === "my.example.com")
    leaves()
    const report = await run({ contextId, command: "wait", milliseconds: 0 })
    expect(report.error).toContain("did not follow https://login.example.org: ")
    await run({ contextId, command: "closeBrowser" })
  })

  test("a page is the user's or not by its own address, also when the next is on its way", async () => {
    const contextId = "ses_own_address"
    const { event, page } = await theirs(contextId)
    await run({ contextId, command: "openTab", url: "https://login.example.org/", allowExternal: true }, event)
    await run({ contextId, command: "switchTab", tabId: "tab_1" }, event)
    // A page on this computer lands while the address already shows the one after it.
    page.emit("did-navigate", {}, "http://localhost:3000/")
    expect(page.url).toBe(MAIL)
    const move = preventable({})
    const later = (step: () => void) => {
      jest.setSystemTime(Date.now() + 60_000)
      step()
      jest.setSystemTime()
    }
    const starts = () =>
      page.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: MAIL, initiator: {} })
    later(() => {
      starts()
      page.emit("will-navigate", move, "https://login.example.org/next")
    })
    expect(move.prevented()).toBe(true)
    // One the user goes to by hand stays theirs, also where a server on this computer sends them on to it.
    page.emit("input-event", {}, { type: "mouseDown" })
    starts()
    page.emit("will-redirect", preventable({ url: "http://localhost:3000/hop", isMainFrame: true }))
    page.commit(MAIL)
    const next = preventable({})
    later(() => {
      starts()
      page.emit("will-navigate", next, "https://login.example.org/next")
    })
    expect(next.prevented()).toBe(false)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("an import takes back what was allowed, and what was asked for before it reports nothing", async () => {
    const contextId = "ses_import"
    await run({ contextId, command: "openUrl", url: "https://accounts.example.com/start", allowExternal: true })
    const page = latest().webContents
    page.title = "Signed out"
    const running = run({ contextId, command: "wait", milliseconds: 20 })
    const queued = run({ contextId, command: "openUrl", url: "https://my.example.com/", allowExternal: true })
    const elsewhere = run({ contextId, command: "openUrl", url: "https://other.example.org/", allowExternal: true })
    await Bun.sleep(1)
    agent.forgetApprovals((host) => host.endsWith("example.com"))
    page.title = "Secret inbox"
    for (const report of [await running, await queued, await elsewhere]) {
      expect(report).toMatchObject({ ok: false, status: 409 })
      expect(JSON.stringify(report)).not.toMatch(/secret|accounts\.example/i)
    }
    expect(page.url).toBe("https://accounts.example.com/start")
    // What is asked for from now on is answered.
    expect(await run({ contextId, command: "wait", milliseconds: 0 })).toMatchObject({ ok: true })
    await run({ contextId, command: "closeBrowser" })
  })

  test("an action allowed before an import does not run on the page it judged then", async () => {
    const contextId = "ses_judged"
    await run({ contextId, command: "openUrl", url: "https://my.example.com/", allowExternal: true })
    const page = latest().webContents
    const check = () => run({ contextId, command: "inspectDom" })
    const press = (expectForgotten?: number) =>
      run({ contextId, command: "press", key: "a", expectOrigin: "https://my.example.com", expectForgotten })
    const first = await check()
    expect(first.approved).toBe(true)
    expect(await press(first.forgotten)).toMatchObject({ ok: true })
    const pressed = page.inputs.length
    // The engine read the page and asks twice; the import comes between the answers.
    const before = await check()
    agent.forgetApprovals((host) => host.endsWith("example.com"))
    page.title = "Secret inbox"
    // Another call that checks the page meanwhile changes nothing for this one.
    const after = await check()
    // Nor was the page opened for the agent since: a page handed over for research asks again.
    expect(after.approved).toBe(false)
    const report = await press(before.forgotten)
    expect(report).toMatchObject({ ok: false, status: 409 })
    expect(JSON.stringify(report)).not.toContain("Secret")
    expect(page.inputs).toHaveLength(pressed)
    expect(await press(after.forgotten)).toMatchObject({ ok: true })
    await run({ contextId, command: "closeBrowser" })
  })

  // Electron names the frame whose script or click starts a move, and no frame for an address Vector opens.
  const frame = (origin: string, parent: object | null = null) => ({ origin, parent, isDestroyed: () => false })
  const goes = (page: { emit: (name: string, ...input: unknown[]) => void }, url: string, initiator?: object) => {
    page.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, initiator })
    const event = preventable({ url, isMainFrame: true, initiator })
    page.emit(initiator ? "will-navigate" : "will-redirect", event, url)
    return !event.prevented()
  }

  test("an open page may go on within its origin, and an address the agent opens may not use that", async () => {
    const contextId = "ses_own_origin"
    const mail = "https://mail.example.com"
    await run({ contextId, command: "openUrl", url: `${mail}/`, allowExternal: true })
    const page = latest().webContents
    // Its sign-in is imported while it is open, so what was allowed before no longer counts.
    agent.forgetApprovals((host) => host.endsWith("example.com"))
    expect(goes(page, `${mail}/inbox`, frame(mail))).toBe(true)
    expect(goes(page, `${mail}/inbox`, frame(mail, frame("http://localhost:3000")))).toBe(false)
    expect(goes(page, `${mail}/inbox`)).toBe(false)
    await run({ contextId, command: "wait", milliseconds: 0 })
    page.redirects.set("http://localhost:3000/out", { url: `${mail}/inbox`, isMainFrame: true })
    const led = await run({ contextId, command: "openUrl", url: "http://localhost:3000/out" })
    expect(led).toMatchObject({ ok: false, url: `${mail}/` })
    expect(led.error).toContain(`${mail} is not approved for this task`)
    // Asked and allowed to load the page again, the agent gets the page's own origin, for that load.
    const again = (allowExternal: boolean) => {
      page.reload = () => {
        const event = preventable({ url: `${mail}/login`, isMainFrame: true })
        page.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false })
        page.emit("will-redirect", event)
        page.commit(event.prevented() ? page.url : `${mail}/login`)
      }
      return run({ contextId, command: "reload", allowExternal, settle: false })
    }
    expect(await again(false)).toMatchObject({ ok: false, url: `${mail}/` })
    expect(await again(true)).toMatchObject({ ok: true, url: `${mail}/login` })
    expect(goes(page, `${mail}/inbox`)).toBe(false)
    await run({ contextId, command: "closeBrowser" })
  })

  test("a site the user opened counts for the pages they open, not for the agent's", async () => {
    const { event } = panel()
    const contextId = "ses_two_answers"
    const mail = "https://mail.example.com/"
    const local = frame("http://localhost:3000")
    const app = "https://app.example.com/"
    const own = frame("https://app.example.com")
    // Past the time in which a move still counts as what the user just did.
    const clock = Date.now
    const passed = { ms: 0 }
    const time = spyOn(Date, "now").mockImplementation(() => clock() + passed.ms)
    const later = () => (passed.ms += 11_000)
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: mail, allowExternal: true, settle: false }, event)
    try {
      // The user's own page goes there also long after they last did something in it, as after a slow sign-in.
      await run({ contextId, command: "openTab", url: app, allowExternal: true, settle: false }, event)
      const theirs = latest().webContents
      later()
      expect(goes(theirs, mail, own)).toBe(true)
      // The agent's address leads there, or a page or a window it opened goes there by itself.
      await run({ contextId, command: "openTab", url: "http://localhost:3000/agent", settle: false })
      const page = latest().webContents
      page.redirects.set("http://localhost:3000/out", { url: mail, isMainFrame: true })
      const led = await run({ contextId, command: "openUrl", url: "http://localhost:3000/out", settle: false })
      expect(led.error).toContain("https://mail.example.com is not approved for this task")
      expect(goes(page, mail, local)).toBe(false)
      expect(page.openHandler!({ url: mail })).toEqual({ action: "deny" })
      expect(latest().webContents).toBe(page)
      page.openHandler!({ url: "http://localhost:3000/pop" })
      expect(goes(latest().webContents, mail, local)).toBe(false)
      // So does what the agent does in the user's page, until the user does something there again.
      await run({ contextId, command: "switchTab", tabId: "tab_2" }, event)
      await run({ contextId, command: "press", key: "a", settle: false })
      later()
      expect(goes(theirs, mail)).toBe(false)
      await run({ contextId, command: "reload", settle: false }, event)
      await run({ contextId, command: "press", key: "a", settle: false })
      later()
      theirs.emit("input-event", {}, { type: "keyDown" })
      later()
      expect(goes(theirs, mail, own)).toBe(true)
      // The agent may have started or changed what runs on this computer, so such a page is no page of the user's,
      // however it came up. What they click there still goes where they chose.
      await run({ contextId, command: "openUrl", url: "http://localhost:3000/app", settle: false }, event)
      later()
      expect(goes(theirs, mail, local)).toBe(false)
      theirs.emit("input-event", {}, { type: "mouseDown" })
      expect(goes(theirs, mail, local)).toBe(true)
      later()
      const starts = (url: string) =>
        theirs.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, initiator: local, url })
      const redirected = (url: string) => {
        const redirect = preventable({ url, isMainFrame: true })
        theirs.emit("will-redirect", redirect)
        return !redirect.prevented()
      }
      // A click that brings no page, such as one on an address for mail or a file, does not make it theirs either.
      theirs.emit("input-event", {}, { type: "mouseDown" })
      starts("mailto:someone@example.com")
      later()
      expect(goes(theirs, mail, local)).toBe(false)
      // What they entered or clicked may take its time, and go on from the site it leads to.
      theirs.emit("input-event", {}, { type: "mouseDown" })
      starts("http://localhost:3000/slow")
      later()
      expect(redirected("https://unopened.example.com/")).toBe(false)
      expect(redirected(mail)).toBe(true)
      theirs.commit(mail)
      expect(goes(theirs, app, frame("https://mail.example.com"))).toBe(true)
      await run({ contextId, command: "openUrl", url: app, allowExternal: true, settle: false }, event)
      later()
      expect(goes(theirs, mail, own)).toBe(true)
      // Nor may a server on this computer lead there, where their page goes to it by itself.
      starts("https://app.example.com/out")
      expect(redirected(mail)).toBe(true)
      expect(redirected("http://localhost:3000/hop")).toBe(true)
      expect(redirected(mail)).toBe(false)
      starts("http://localhost:3000/back")
      expect(redirected(mail)).toBe(false)
      theirs.commit("http://localhost:3000/back")
      expect(goes(theirs, mail, local)).toBe(false)
      // The page the user reached themselves still counts as opened when the research lead reads it.
      await run({ contextId, command: "switchTab", tabId: "tab_1" }, event)
      expect((await run({ contextId, command: "inspectDom" })).approved).toBe(true)
    } finally {
      time.mockRestore()
    }
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a dev server the panel opens by itself leads nowhere the user did not click", async () => {
    const { event } = panel()
    const contextId = "ses_found"
    const mail = "https://mail.example.com/"
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: mail, allowExternal: true, settle: false }, event)
    await run({ contextId, command: "openTab", url: "http://localhost:3000/", settle: false })
    const page = latest().webContents
    page.redirects.set("http://localhost:3000/out", { url: mail, isMainFrame: true })
    const out = { contextId, command: "openUrl", url: "http://localhost:3000/out", settle: false } as const
    expect(await run({ ...out, auto: true }, event)).toMatchObject({ ok: false, url: "http://localhost:3000/" })
    // The same address entered by the user goes where it leads.
    expect(await run(out, event)).toMatchObject({ ok: true, url: mail })
    // Nor does the page move there once it is up.
    await run({ contextId, command: "openTab", url: "http://localhost:3000/", auto: true, settle: false }, event)
    expect(goes(latest().webContents, mail, frame("http://localhost:3000"))).toBe(false)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("the agent goes back or forward only to sites it was allowed, and the user anywhere", async () => {
    const { event } = panel()
    const contextId = "ses_steps"
    const mail = "https://mail.example.com/"
    const step = (command: "goBack" | "goForward", allowExternal?: boolean) =>
      run({ contextId, command, allowExternal, settle: false })
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await run({ contextId, command: "openUrl", url: mail, allowExternal: true, settle: false }, event)
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/", settle: false }, event)
    const page = latest().webContents
    const refused = await step("goBack")
    expect(refused).toMatchObject({ ok: false, url: "http://localhost:3000/" })
    expect(refused.error).toContain("not approved for this task")
    expect(refused.error).not.toContain("mail.example.com")
    expect(await run({ contextId, command: "goBack", settle: false }, event)).toMatchObject({ ok: true, url: mail })
    expect(await step("goForward")).toMatchObject({ ok: true, url: "http://localhost:3000/" })
    // Allowed once, also after it moved on. Taken back, as an import does, it is refused again.
    await run({ contextId, command: "openUrl", url: mail, allowExternal: true, settle: false })
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/", settle: false })
    expect(await step("goBack")).toMatchObject({ ok: true, url: mail })
    // To the page that was looked at, also where a page added others on its way: a browser's own Back passes those.
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/", settle: false })
    page.commit("http://localhost:3000/two")
    page.added = 1
    expect(await step("goBack")).toMatchObject({ ok: true, url: "http://localhost:3000/" })
    page.added = 0
    expect(await step("goBack")).toMatchObject({ ok: true, url: mail })
    // One the agent was allowed to use may go back within its own origin.
    await run({ contextId, command: "openUrl", url: `${mail}next`, allowExternal: true }, event)
    agent.forgetApprovals((host) => host === "mail.example.com")
    expect(await step("goBack", true)).toMatchObject({ ok: true, url: mail })
    expect(await step("goForward")).toMatchObject({ ok: false, url: mail })
    expect(page.getURL()).toBe(mail)
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("a page Vector loads again may move within its site, and says nothing to the agent when it may not", async () => {
    const contextId = "ses_again"
    await run({ contextId, command: "openUrl", url: "https://accounts.example.com/", allowExternal: true })
    const page = latest().webContents
    await run({ contextId, command: "openTab", url: "http://localhost:3000/" })
    const starts = (more: object = {}) =>
      page.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, ...more })
    const redirected = (url: string) => {
      const event = preventable({ url, isMainFrame: true })
      page.emit("will-redirect", event)
      return !event.prevented()
    }
    // As Electron tells it: that the page's own script starts to go somewhere comes before the question whether it may.
    const moves = (url: string) => {
      starts({ initiator: {} })
      const event = preventable({})
      page.emit("will-navigate", event, url)
      return !event.prevented()
    }
    const wait = () => run({ contextId, command: "wait", milliseconds: 0 })
    agent.loadsAgain(page)
    starts()
    for (const goes of [redirected, moves]) {
      expect(goes("https://my.example.com/")).toBe(true)
      expect(goes("https://login.example.org/?login_hint=someone")).toBe(false)
    }
    // Nor does a window of its own open.
    expect(page.openHandler!({ url: "https://my.example.com/" })).toEqual({ action: "deny" })
    const next = await wait()
    expect(next).toMatchObject({ ok: true })
    expect(JSON.stringify(next)).not.toContain("login_hint")
    // The next load Vector or the agent asks for does not ride on it.
    starts()
    expect(redirected("https://my.example.com/")).toBe(false)
    expect((await wait()).error).toContain("did not follow")
    // A tab the agent opens beside it leaves it alone.
    agent.loadsAgain(page)
    starts()
    await run({ contextId, command: "switchTab", tabId: "tab_1" })
    expect(await run({ contextId, command: "openTab", url: "http://localhost:3000/" })).toMatchObject({ ok: true })
    expect(redirected("https://my.example.com/")).toBe(true)
    await run({ contextId, command: "closeBrowser" })
  })

  test("what the agent or the user does in a page Vector loaded again is judged as ever", async () => {
    const contextId = "ses_again_used"
    await run({ contextId, command: "openUrl", url: "https://accounts.example.com/", allowExternal: true })
    const page = latest().webContents
    const starts = () => page.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false })
    // One that never started, such as where the page asked before it was left.
    agent.loadsAgain(page)
    const go = "https://accounts.example.com/go"
    page.redirects.set(go, { url: "https://my.example.com/", isMainFrame: true })
    expect(await run({ contextId, command: "openUrl", url: go, allowExternal: true })).toMatchObject({ ok: false })
    agent.loadsAgain(page)
    starts()
    await run({ contextId, command: "press", key: "a" })
    const event = preventable({})
    page.emit("will-navigate", event, "https://my.example.com/")
    expect(event.prevented()).toBe(true)
    expect((await run({ contextId, command: "wait", milliseconds: 0 })).error).toContain("did not follow")
    await run({ contextId, command: "closeBrowser" })
  })

  test("a frame's redirect to another site is neither blocked nor the command's failure", async () => {
    await run({ contextId: "ses_frame", command: "wait", milliseconds: 0 })
    const page = latest().webContents
    page.redirects.set("http://localhost:3000/", { url: "https://ads.example/banner", isMainFrame: false })
    const event = preventable({ url: "https://ads.example/banner", isMainFrame: false })
    page.emit("will-redirect", event)
    expect(event.prevented()).toBe(false)
    const opened = await run({ contextId: "ses_frame", command: "openUrl", url: "http://localhost:3000/" })
    expect(opened).toMatchObject({ ok: true, url: "http://localhost:3000/" })
    await run({ contextId: "ses_frame", command: "closeBrowser" })
  })

  test("a command given up at its deadline lets the user's own clicks count again", async () => {
    await run({ contextId: "ses_deadline", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    // The page stops answering: its script for the click never returns.
    page.executeJavaScriptInIsolatedWorld = () => new Promise<undefined>(() => undefined)
    jest.useFakeTimers()
    try {
      const stuck = run({ contextId: "ses_deadline", command: "click", selector: "#pay" })
      // Until the command is stuck on the page, with its deadline set.
      for (const _ of Array.from({ length: 20 })) await Promise.resolve()
      jest.advanceTimersByTime(agent.TURN_DEADLINE_MS)
      expect(await stuck).toMatchObject({ ok: false, status: 504 })
      jest.advanceTimersByTime(1_000)
      // The user clicks a link to a site no one approved: it is theirs, so it is followed.
      page.emit("input-event", {}, { type: "mouseDown" })
      const event = preventable({})
      page.emit("will-navigate", event, "https://news.example/story")
      expect(event.prevented()).toBe(false)
    } finally {
      jest.useRealTimers()
    }
    await run({ contextId: "ses_deadline", command: "closeBrowser" })
  })
})

describe("dialogs", () => {
  test("a page Vector opened or used last neither prints nor copies, and the user's own does", async () => {
    const { event } = panel()
    const contextId = "ses_print"
    await run({ contextId, command: "openUrl", url: "http://localhost:3000/invoice" })
    const vectors = latest().webContents
    expect(vectors.debugger.reaches()).toEqual([])
    // The user takes to the page, so its Print and its Copy button are theirs.
    await run({ contextId, command: "attach", bounds: BOUNDS }, event)
    await Bun.sleep(AUTOMATION_SETTLE_MS + 50)
    vectors.emit("input-event", {}, { type: "mouseDown" })
    await Bun.sleep(5)
    expect(vectors.debugger.reaches()).toEqual(["print", "copy"])
    // Vector's next key could press them: the page is held before the key is sent.
    const reached: string[][] = []
    const send = vectors.sendInputEvent.bind(vectors)
    vectors.sendInputEvent = (input) => {
      reached.push(vectors.debugger.reaches())
      return send(input)
    }
    expect((await run({ contextId, command: "press", key: "Tab", settle: false })).ok).toBe(true)
    expect(reached.length).toBeGreaterThan(0)
    expect(reached.flat()).toEqual([])
    // An address the user enters is theirs from the start.
    await run({ contextId, command: "openTab", url: "http://localhost:3000/mine" }, event)
    expect(latest().webContents).not.toBe(vectors)
    await Bun.sleep(5)
    expect(latest().webContents.debugger.reaches()).toEqual(["print", "copy"])
    await run({ contextId, command: "closeBrowser" }, event)
  })

  test("what a page asked is reported once, and a page that asks before it is left is left", async () => {
    await run({ contextId: "ses_dialogs", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    page.drain = {
      issues: [],
      dialogs: [
        { type: "confirm", message: "Delete this project?", url: "http://localhost:3000/?token=abc123", at: "now" },
        { type: "find", message: "not a dialog Vector reports" },
        null,
      ],
    }
    const leaving = preventable({})
    page.emit("will-prevent-unload", leaving)
    expect(leaving.prevented()).toBe(true)
    const report = await run({ contextId: "ses_dialogs", command: "wait", milliseconds: 0 })
    expect(report.dialogs).toEqual([
      { type: "beforeunload", message: "", url: "http://localhost:3000/", at: expect.any(String) },
      { type: "confirm", message: "Delete this project?", url: expect.not.stringContaining("abc123"), at: "now" },
    ])
    page.drain = undefined
    expect((await run({ contextId: "ses_dialogs", command: "wait", milliseconds: 0 })).dialogs).toBeUndefined()
    await run({ contextId: "ses_dialogs", command: "closeBrowser" })
  })
})

describe("the agent browser's activity and lifetime", () => {
  const activity = (window: FakeWindow) =>
    window.sent
      .filter((item) => item.channel === "browser-agent-activity")
      .map((item) => item.payload as unknown as Record<string, unknown>)

  test("every main window hears what a browser no Preview shows is doing, and that it closed", async () => {
    const main = new FakeWindow()
    agent.setActivityTargets(() => [main as never])
    try {
      await run({ contextId: "ses_activity", command: "openUrl", url: "http://localhost:3000/" })
      const events = activity(main)
      expect(events.some((item) => item.busy === true)).toBe(true)
      expect(events.at(-1)).toMatchObject({
        contextId: "ses_activity",
        url: "http://localhost:3000/",
        tabs: 1,
        busy: false,
        shown: false,
        closed: false,
      })
      // The Preview's own resizing announces nothing.
      const before = activity(main).length
      await run({ contextId: "ses_activity", command: "setBounds", bounds: BOUNDS })
      expect(activity(main)).toHaveLength(before)
      // Stop in the app closes the browser, and every window hears it is gone.
      await run({ contextId: "ses_activity", command: "closeBrowser" })
      expect(activity(main).at(-1)).toMatchObject({ contextId: "ses_activity", closed: true, tabs: 0, busy: false })
    } finally {
      agent.setActivityTargets(() => [])
    }
  })

  test("a command still waiting for its page when its call ended never runs; the one running finishes", async () => {
    await run({ contextId: "ses_stopped", command: "openUrl", url: "http://localhost:3000/" })
    const page = latest().webContents
    // One command holds the page, and the next waits for its turn behind it.
    const holding = run({ contextId: "ses_stopped", command: "wait", milliseconds: 100 })
    const call = new AbortController()
    const waiting = agent.runBrowserAgent(
      undefined,
      { contextId: "ses_stopped", command: "openUrl", url: "http://localhost:3000/next" },
      call.signal,
    )
    // The engine's call ends while it waits, as the user's Stop ends it.
    call.abort()
    expect((await holding).ok).toBe(true)
    const report = await waiting
    expect(report.ok).toBe(false)
    expect(report.error).toBe("Vector did not run openUrl: its call ended while it waited for the page.")
    expect(page.history).toEqual(["http://localhost:3000/"])
    // A call that has not ended runs as before.
    const kept = new AbortController()
    const opened = await agent.runBrowserAgent(
      undefined,
      { contextId: "ses_stopped", command: "openUrl", url: "http://localhost:3000/next" },
      kept.signal,
    )
    expect(opened).toMatchObject({ ok: true, url: "http://localhost:3000/next" })
    await run({ contextId: "ses_stopped", command: "closeBrowser" })
  })

  test("a page the user keeps private stays open out of sight, however long", async () => {
    const { event } = panel()
    await run({ contextId: "ses_kept", command: "attach", bounds: BOUNDS }, event)
    await run({ contextId: "ses_kept", command: "openUrl", url: "http://localhost:3000/notes" }, event)
    await run({ contextId: "ses_kept", command: "setShared", shared: false }, event)
    await run({ contextId: "ses_kept", command: "detach" }, event)
    const later = Date.now() + agent.IDLE_CLOSE_MS + 1
    expect(agent.closeIdleContexts(later)).not.toContain("ses_kept")
    expect((await run({ contextId: "ses_kept", command: "listTabs" }, event)).tabs).toMatchObject([{ private: true }])
    await run({ contextId: "ses_kept", command: "setShared", shared: true }, event)
    expect(agent.closeIdleContexts(later + agent.IDLE_CLOSE_MS)).toContain("ses_kept")
  })

  test("a browser idle past IDLE_CLOSE_MS that no Preview shows is closed; one a Preview shows stays", async () => {
    await run({ contextId: "ses_idle", command: "openUrl", url: "http://localhost:3000/" })
    const { event } = panel()
    await run({ contextId: "ses_shown", command: "attach", bounds: BOUNDS }, event)
    await run({ contextId: "ses_shown", command: "openUrl", url: "http://localhost:3000/" })
    expect(agent.closeIdleContexts(Date.now())).toEqual([])
    const closed = agent.closeIdleContexts(Date.now() + agent.IDLE_CLOSE_MS + 1)
    expect(closed).toContain("ses_idle")
    expect(closed).not.toContain("ses_shown")
    expect((await run({ contextId: "ses_idle", command: "listTabs" })).tabs).toEqual([])
    expect((await run({ contextId: "ses_shown", command: "listTabs" })).tabs).toHaveLength(1)
    await run({ contextId: "ses_shown", command: "closeBrowser" })
  })
})
