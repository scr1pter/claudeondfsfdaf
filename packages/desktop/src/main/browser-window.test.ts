import { afterAll, beforeEach, expect, mock, test } from "bun:test"
import { hasNativeView } from "./native-views"

// The browser's own window and the chat card, against stand-ins for Electron's windows and views.
type Listener = (...input: unknown[]) => void
class FakeWindow {
  destroyed = false
  focused = 0
  readonly listeners = new Map<string, Listener[]>()
  readonly children: FakeView[] = []
  readonly sent: { channel: string; payload: unknown }[] = []
  readonly webContents = {
    send: (channel: string, payload: unknown) => void this.sent.push({ channel, payload }),
    focus() {},
    on: (event: string, fn: Listener) => this.on(`page ${event}`, fn),
  }
  emit(event: string, ...input: unknown[]) {
    ;(this.listeners.get(event) ?? []).forEach((fn) => fn(...input))
  }
  readonly contentView = {
    // As Electron: a view that is there already comes to the front.
    addChildView: (view: FakeView) => {
      if (this.children.includes(view)) this.children.splice(this.children.indexOf(view), 1)
      this.children.push(view)
    },
    removeChildView: (view: FakeView) => void this.children.splice(this.children.indexOf(view), 1),
  }
  on(event: string, fn: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn])
  }
  once(event: string, fn: Listener) {
    this.on(event, fn)
  }
  removeListener(event: string, fn: Listener) {
    this.listeners.set(
      event,
      (this.listeners.get(event) ?? []).filter((item) => item !== fn),
    )
  }
  close() {
    this.destroyed = true
    ;(this.listeners.get("closed") ?? []).forEach((fn) => fn())
  }
  isDestroyed = () => this.destroyed
  isMinimized = () => false
  isFocused = () => true
  focus = () => void this.focused++
}
class FakeView {
  constructor(readonly options: { webPreferences: Record<string, unknown> }) {}
  bounds?: unknown
  visible = true
  keyboard = false
  readonly listeners = new Map<string, Listener[]>()
  /** As Electron does: a view has no page any more once the page is gone, whatever the types say. */
  get webContents() {
    return this.gone ? (undefined as unknown as typeof this.page) : this.page
  }
  gone = false
  /** The page closed itself. */
  leave() {
    this.gone = true
    this.page.emit("destroyed")
  }
  readonly page = {
    reloads: 0,
    reload: () => void this.page.reloads++,
    on: (event: string, fn: Listener) => void this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn]),
    once: (event: string, fn: Listener) => this.page.on(event, fn),
    emit: (event: string, ...input: unknown[]) => (this.listeners.get(event) ?? []).forEach((fn) => fn(...input)),
    closed: false,
    focused: 0,
    isFocused: () => this.keyboard,
    scripts: [] as string[],
    isDestroyed: () => this.gone,
    close: () => void (this.page.closed = true),
    focus: () => void this.page.focused++,
    setWindowOpenHandler() {},
    loadURL: async () => {},
    executeJavaScript: async (script: string) => void this.page.scripts.push(script),
  }
  radius = 0
  setBorderRadius(radius: number) {
    this.radius = radius
  }
  setBackgroundColor() {}
  setBounds(bounds: unknown) {
    this.bounds = bounds
  }
  setVisible(visible: boolean) {
    this.visible = visible
  }
}
const senders = new Map<unknown, FakeWindow>()
const made: { window: FakeWindow; route: string }[] = []
const owned: unknown[] = []
const keeps: (() => boolean)[] = []
const app = { quitting: false }
const main = { list: [] as FakeWindow[] }
mock.module("electron", () => ({
  BrowserWindow: { fromWebContents: (sender: unknown) => senders.get(sender) },
  WebContentsView: FakeView,
}))
mock.module("./browser-agent", () => ({
  ownWindow: (window: unknown, keep: () => boolean) => void (owned.push(window), keeps.push(keep)),
  scaledBounds: (_sender: unknown, bounds: unknown) => bounds,
}))
mock.module("./windows", () => ({
  createBrowserWindow: (route: string) => {
    const window = new FakeWindow()
    made.push({ window, route })
    return window
  },
  getMainWindows: () => main.list.filter((window) => !window.destroyed),
  isAppQuitting: () => app.quitting,
  loadSurface() {},
}))
const browser = await import("./browser-window")
afterAll(() => mock.restore())

const ROUTE = "/server/bG9jYWw/session/ses_1"
const opener = () => {
  const window = new FakeWindow()
  const sender = {}
  senders.set(sender, window)
  main.list.push(window)
  return { window, event: { sender } as Parameters<typeof browser.openBrowserWindow>[0] }
}
beforeEach(() => {
  main.list.forEach((window) => window.destroyed || window.close())
  main.list = []
  made.length = 0
})

test("a task's browser gets one window; asking again brings it forward", () => {
  const from = opener()
  browser.openBrowserWindow(from.event, { contextId: "ses_1", route: ROUTE })
  browser.openBrowserWindow(from.event, { contextId: "ses_1", route: ROUTE })
  expect(made).toHaveLength(1)
  expect(made[0]!.window.focused).toBe(1)
  expect(owned).toContain(made[0]!.window)
  expect(browser.browserWindows()).toEqual(["ses_1"])
  expect(from.window.sent.at(-1)).toEqual({ channel: "browser-window", payload: { contextId: "ses_1", open: true } })
  browser.closeBrowserWindow("ses_1")
  expect(browser.browserWindows()).toEqual([])
  expect(from.window.sent.at(-1)?.payload).toEqual({ contextId: "ses_1", open: false })
})

test("the window closes with the main window it was opened from", () => {
  const from = opener()
  browser.openBrowserWindow(from.event, { contextId: "ses_2", route: ROUTE })
  from.window.close()
  expect(made[0]!.window.destroyed).toBe(true)
})

test("its tabs go back only while there is a panel to take them", () => {
  const from = opener()
  browser.openBrowserWindow(from.event, { contextId: "ses_5", route: ROUTE })
  const keep = keeps.at(-1)!
  expect(keep()).toBe(true)
  app.quitting = true
  expect(keep()).toBe(false)
  app.quitting = false
  from.window.close()
  expect(keep()).toBe(false)
})

test("a page that loads again leaves nothing floating, and what is added under a dialog waits for it to close", async () => {
  const from = opener()
  const bounds = { x: 0, y: 0, width: 300, height: 28 }
  const pill = { tone: "driving", step: "", text: "Clicking", bounds } as const
  browser.placeChatCard(from.event, { route: ROUTE, bounds })
  browser.coverViews(from.event, false)
  await browser.placeStepPill(from.event, pill)
  expect(from.window.children.map((view) => view.visible)).toEqual([false, false])
  browser.coverViews(from.event, true)
  expect(from.window.children.map((view) => view.visible)).toEqual([true, true])
  from.window.emit("page did-start-navigation", { isMainFrame: true, isSameDocument: true })
  expect(from.window.children).toHaveLength(2)
  from.window.emit("page did-start-navigation", { isMainFrame: true, isSameDocument: false })
  expect(from.window.children).toEqual([])
})

test("only a session of the app opens as a window or a card", () => {
  const from = opener()
  for (const route of [
    "https://example.com/",
    "//example.com/session/ses_1",
    "/a/../session/ses_1",
    "/x/session/a?b=1",
    "",
  ])
    expect(() => browser.openBrowserWindow(from.event, { contextId: "ses_3", route })).toThrow("its own sessions")
  expect(() => browser.openBrowserWindow(from.event, { contextId: "  ", route: ROUTE })).toThrow("active Vector task")
  expect(made).toHaveLength(0)
})

test("the chat card moves, changes with its session, hides under dialogs and goes away", () => {
  const from = opener()
  const bounds = { x: 1, y: 2, width: 380, height: 540 }
  browser.placeChatCard(from.event, { route: ROUTE, bounds })
  const card = from.window.children[0]!
  expect(card.bounds).toEqual(bounds)
  browser.placeChatCard(from.event, { route: ROUTE, bounds: { ...bounds, x: 9 } })
  expect(from.window.children).toEqual([card])
  expect(browser.coverViews(from.event, false)).toBe(true)
  expect(card.visible).toBe(false)
  // The card's own dialogs hide nothing.
  expect(browser.coverViews({ sender: card.webContents } as unknown as typeof from.event, false)).toBe(false)
  browser.placeChatCard(from.event, { route: ROUTE.replace("ses_1", "ses_2"), bounds })
  expect(card.webContents.closed).toBe(true)
  expect(from.window.children).toHaveLength(1)
  browser.placeChatCard(from.event, { route: ROUTE })
  expect(from.window.children).toEqual([])
})

test("the window is told of the card and the pill for as long as either is there", async () => {
  const from = opener()
  const told = () => hasNativeView(from.window as unknown as Parameters<typeof hasNativeView>[0])
  const bounds = { x: 0, y: 0, width: 380, height: 540 }
  browser.placeChatCard(from.event, { route: ROUTE, bounds })
  expect(told()).toBe(true)
  await browser.placeStepPill(from.event, { tone: "driving", step: "", text: "Reading", bounds })
  browser.placeChatCard(from.event, { route: ROUTE })
  expect(told()).toBe(true)
  await browser.placeStepPill(from.event)
  expect(told()).toBe(false)
})

test("Review in the browser's window brings the chat's window forward and says why", () => {
  const from = opener()
  browser.openBrowserWindow(from.event, { contextId: "ses_4", route: ROUTE })
  const own = { sender: made[0]!.window.webContents } as unknown as typeof from.event
  browser.showBrowserChat(own)
  expect(from.window.focused).toBe(1)
  expect(from.window.sent.at(-1)).toEqual({
    channel: "browser-window-show",
    payload: { contextId: "ses_4", href: undefined },
  })
  browser.showBrowserChat(own, "/place/settings/browser")
  expect(from.window.sent.at(-1)?.payload).toEqual({ contextId: "ses_4", href: "/place/settings/browser" })
  expect(() => browser.showBrowserChat(own, "//example.com")).toThrow("its own pages")
  expect(() => browser.showBrowserChat(own, "https://example.com")).toThrow("its own pages")
  browser.closeBrowserWindow("ses_4")
})

test("the step pill lies over the page and under the card, and takes its words as text only", async () => {
  const from = opener()
  const bounds = { x: 0, y: 0, width: 300, height: 28 }
  browser.placeChatCard(from.event, { route: ROUTE, bounds: { x: 0, y: 0, width: 380, height: 540 }, focus: true })
  const card = from.window.children[0]!
  expect(card.webContents.focused).toBe(1)
  expect(card.radius).toBe(12)
  const text = '</span><img src=x onerror=alert(1)>"; alert(2); "'
  await browser.placeStepPill(from.event, { tone: "driving", step: "Step 7", text, bounds })
  const pill = from.window.children[0]!
  expect(from.window.children).toEqual([pill, card])
  expect(pill.webContents.scripts[0]).toContain(JSON.stringify(text))
  expect(pill.webContents.scripts[0]).not.toContain("innerHTML")
  await browser.placeStepPill(from.event)
  expect(from.window.children).toEqual([card])
  expect(pill.webContents.closed).toBe(true)
})

test("a chat card whose page crashes loads again, and one that keeps crashing goes away", () => {
  const from = opener()
  const bounds = { x: 0, y: 0, width: 380, height: 540 }
  browser.placeChatCard(from.event, { route: ROUTE, bounds })
  const card = from.window.children[0]!
  card.webContents.emit("render-process-gone", {}, { reason: "clean-exit" })
  expect(card.webContents.reloads).toBe(0)
  for (const _ of [1, 2, 3]) card.webContents.emit("render-process-gone", {}, { reason: "crashed" })
  expect(card.webContents.reloads).toBe(3)
  expect(from.window.children).toContain(card)
  card.webContents.emit("render-process-gone", {}, { reason: "oom" })
  expect(card.webContents.reloads).toBe(3)
  expect(from.window.children).toEqual([])
  // The window is told, so its page goes back beside the chat instead of floating with none.
  expect(from.window.sent.at(-1)).toEqual({ channel: "browser-window", payload: { contextId: "ses_1", open: false } })
})

test("a chat card or a step whose page closed itself is gone, and the next one is new", async () => {
  const from = opener()
  const bounds = { x: 0, y: 0, width: 380, height: 540 }
  const pill = { bounds, tone: "driving", step: "1", text: "Reading" } as const
  browser.placeChatCard(from.event, { route: ROUTE, bounds })
  await browser.placeStepPill(from.event, pill)
  const [step, card] = from.window.children
  card!.leave()
  step!.leave()
  expect(from.window.children).toEqual([])
  expect(browser.getChatCards()).toEqual([])
  expect(from.window.sent.at(-1)).toEqual({ channel: "browser-window", payload: { contextId: "ses_1", open: false } })
  await browser.placeStepPill(from.event, pill)
  browser.placeChatCard(from.event, { route: ROUTE, bounds, focus: true })
  expect(from.window.children).toHaveLength(2)
  expect(from.window.children).not.toContain(card)
  // With the page gone as its window closes, there is nobody to tell.
  const told = from.window.sent.length
  const last = from.window.children.at(-1)!
  from.window.destroyed = true
  last.leave()
  expect(from.window.sent).toHaveLength(told)
})

test("the chat card is among the pages that hear what every window hears, while it is there", () => {
  const from = opener()
  expect(browser.getChatCards()).toEqual([])
  browser.placeChatCard(from.event, { route: ROUTE, bounds: { x: 0, y: 0, width: 380, height: 540 } })
  const [card] = browser.getChatCards()
  expect(card!.webContents).toBe(from.window.children[0]!.webContents as never)
  expect(card!.isDestroyed()).toBe(false)
  browser.placeChatCard(from.event, { route: ROUTE })
  expect(browser.getChatCards()).toEqual([])
})

test("crashes far apart do not add up to a card that keeps crashing", () => {
  const from = opener()
  const clock = { now: 0 }
  const real = Date.now
  Date.now = () => clock.now
  try {
    browser.placeChatCard(from.event, { route: ROUTE, bounds: { x: 0, y: 0, width: 380, height: 540 } })
    const card = from.window.children[0]!
    for (const _ of [1, 2, 3, 4, 5]) {
      clock.now += 10 * 60_000
      card.webContents.emit("render-process-gone", {}, { reason: "crashed" })
    }
    expect(card.webContents.reloads).toBe(5)
    expect(from.window.children).toContain(card)
  } finally {
    Date.now = real
  }
})

test("neither the chat card nor the step over the page takes the keyboard when it loads", async () => {
  const from = opener()
  const bounds = { x: 0, y: 0, width: 300, height: 28 }
  browser.placeChatCard(from.event, { route: ROUTE, bounds })
  await browser.placeStepPill(from.event, { tone: "driving", step: "", text: "Clicking", bounds })
  expect(from.window.children.map((view) => view.options.webPreferences.focusOnNavigation)).toEqual([false, false])
})

test("the keyboard goes back to the chat card that had it when it shows again", () => {
  const from = opener()
  browser.placeChatCard(from.event, { route: ROUTE, bounds: { x: 0, y: 0, width: 380, height: 540 } })
  const card = from.window.children[0]!
  browser.coverViews(from.event, false)
  browser.coverViews(from.event, true)
  expect(card.webContents.focused).toBe(0)
  card.keyboard = true
  browser.coverViews(from.event, false)
  card.keyboard = false
  browser.coverViews(from.event, true)
  expect(card.webContents.focused).toBe(1)
})
