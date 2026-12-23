import { afterAll, beforeEach, expect, mock, test } from "bun:test"

// The browser's own window and the chat card, against stand-ins for Electron's windows and views.
type Listener = (...input: unknown[]) => void
class FakeWindow {
  destroyed = false
  focused = 0
  readonly listeners = new Map<string, Listener[]>()
  readonly children: FakeView[] = []
  readonly sent: { channel: string; payload: unknown }[] = []
  readonly webContents = { send: (channel: string, payload: unknown) => void this.sent.push({ channel, payload }) }
  readonly contentView = {
    addChildView: (view: FakeView) => void this.children.push(view),
    removeChildView: (view: FakeView) => void this.children.splice(this.children.indexOf(view), 1),
  }
  on(event: string, fn: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn])
  }
  once(event: string, fn: Listener) {
    this.on(event, fn)
  }
  removeListener(event: string, fn: Listener) {
    this.listeners.set(event, (this.listeners.get(event) ?? []).filter((item) => item !== fn))
  }
  close() {
    this.destroyed = true
    ;(this.listeners.get("closed") ?? []).forEach((fn) => fn())
  }
  isDestroyed = () => this.destroyed
  isMinimized = () => false
  focus = () => void this.focused++
}
class FakeView {
  bounds?: unknown
  visible = true
  readonly webContents = { closed: false, isDestroyed: () => false, close: () => void (this.webContents.closed = true) }
  setBorderRadius() {}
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
const main = { list: [] as FakeWindow[] }
mock.module("electron", () => ({
  BrowserWindow: { fromWebContents: (sender: unknown) => senders.get(sender) },
  WebContentsView: FakeView,
}))
mock.module("./browser-agent", () => ({
  ownWindow: (window: unknown) => owned.push(window),
  scaledBounds: (_sender: unknown, bounds: unknown) => bounds,
}))
mock.module("./windows", () => ({
  createBrowserWindow: (route: string) => {
    const window = new FakeWindow()
    made.push({ window, route })
    return window
  },
  getMainWindows: () => main.list.filter((window) => !window.destroyed),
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

test("only a session of the app opens as a window or a card", () => {
  const from = opener()
  for (const route of ["https://example.com/", "//example.com/session/ses_1", "/a/../session/ses_1", "/x/session/a?b=1", ""])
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
