import { afterAll, expect, mock, test } from "bun:test"

// Every main window shares Electron's default session, which keeps one permission handler of each kind. Drive the
// real createMainWindow() with inert native edges; no Electron process or OS window is created.
const handlers: {
  request?: (webContents: unknown, permission: string, callback: (allowed: boolean) => void, details: object) => void
  check?: (webContents: unknown, permission: string, origin: string, details: object) => boolean
} = {}
const session = {
  setPermissionRequestHandler: (fn: typeof handlers.request) => (handlers.request = fn),
  setPermissionCheckHandler: (fn: typeof handlers.check) => (handlers.check = fn),
  webRequest: { onHeadersReceived() {} },
}
const schemes: { scheme: string; privileges: object }[] = []
const windows: FakeWindow[] = []
class FakeWindow {
  static getAllWindows = () => windows.filter((win) => !win.destroyed)
  static getFocusedWindow = () => null
  destroyed = false
  listeners = new Map<string, (() => void)[]>()
  webContents = {
    id: windows.length + 1,
    session,
    setWindowOpenHandler() {},
    on() {},
    once() {},
    setZoomFactor() {},
    getZoomFactor: () => 1,
    send() {},
    loadURL: async () => {},
    isDestroyed: () => this.destroyed,
    getURL: () => "oc://renderer/index.html",
  }
  constructor(readonly options: { titleBarOverlay?: unknown } = {}) {
    windows.push(this)
  }
  on(event: string, fn: () => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn])
  }
  once(event: string, fn: () => void) {
    this.on(event, fn)
  }
  close() {
    this.destroyed = true
    ;(this.listeners.get("closed") ?? []).forEach((fn) => fn())
  }
  isDestroyed() {
    return this.destroyed
  }
  loadURL() {
    return Promise.resolve()
  }
  // As Electron on Windows, where a window made without an overlay has none to set.
  overlays = 0
  setTitleBarOverlay() {
    if (!this.options.titleBarOverlay) throw new Error("Titlebar overlay is not enabled")
    this.overlays++
  }
  show() {}
}
mock.module("electron", () => ({
  app: { getPath: () => "/nonexistent", isPackaged: false, isReady: () => true, emit() {} },
  BrowserWindow: FakeWindow,
  dialog: {},
  net: {},
  nativeImage: {},
  nativeTheme: { shouldUseDarkColors: false },
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
  },
  protocol: {
    registerSchemesAsPrivileged: (list: typeof schemes) => schemes.push(...list),
    isProtocolHandled: () => true,
  },
}))
mock.module("electron-window-state", () => ({ default: () => ({ x: 0, y: 0, width: 1, height: 1, manage() {} }) }))
mock.module("./logging", () => ({ exportDebugLogs() {}, write() {} }))
const stored = new Map<string, unknown>()
mock.module("./store", () => ({
  getStore: () => ({
    get: (key: string) => stored.get(key),
    set: (key: string, value: unknown) => stored.set(key, value),
  }),
  removeStoreFile() {},
}))
const {
  createBrowserWindow,
  createMainWindow,
  isAppQuitting,
  restoreMainWindows,
  setAppQuitting,
  setPinchZoomEnabled,
  updateTitlebar,
} = await import("./windows")
afterAll(() => mock.restore())

const url = "oc://renderer/index.html"
// The first createMainWindow() installs the handlers. Asking before then fails at once instead of waiting forever.
const installed = () => {
  if (!handlers.request || !handlers.check) throw new Error("no main window installed the permission handlers")
  return { request: handlers.request, check: handlers.check }
}
const microphone = (win: unknown) =>
  new Promise<boolean>((resolve) =>
    installed().request((win as FakeWindow).webContents, "media", resolve, {
      mediaTypes: ["audio"],
      requestingUrl: url,
    }),
  )
const allowed = (win: unknown, permission: string) =>
  installed().check((win as FakeWindow).webContents, permission, "oc://renderer", { requestingUrl: url })

test("every open main window keeps microphone, notification and clipboard permission", async () => {
  const first = createMainWindow("first")
  const second = createMainWindow("second")

  expect(await microphone(first)).toBe(true)
  expect(allowed(first, "notifications")).toBe(true)
  expect(allowed(first, "clipboard-sanitized-write")).toBe(true)
  expect(await microphone(second)).toBe(true)
  expect(allowed(second, "notifications")).toBe(true)

  // Closing the newest window leaves the older one with its permissions, and the closed one gets none.
  ;(second as unknown as FakeWindow).close()
  expect(await microphone(first)).toBe(true)
  expect(allowed(first, "notifications")).toBe(true)
  expect(await microphone(second)).toBe(false)
  expect(allowed(second, "notifications")).toBe(false)
})

test("a webContents that is not a main window gets no renderer permission", async () => {
  // Opens its own main window, so the handlers are installed when this test runs alone too.
  const main = createMainWindow("main")
  const other = { webContents: { id: 999 } }
  expect(await microphone(main)).toBe(true)
  expect(await microphone(other)).toBe(false)
  expect(allowed(other, "notifications")).toBe(false)
})

test("registers the app's scheme, and the artifact picture's own without a secure context", () => {
  expect(schemes).toEqual([
    { scheme: "oc", privileges: { secure: true, standard: true, supportFetchAPI: true } },
    { scheme: "vector-artifact", privileges: { standard: true, corsEnabled: true } },
  ])
})

test("on Windows, zoom changes the overlay of a window that has one, and leaves the browser's own window alone", () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!
  Object.defineProperty(process, "platform", { ...platform, value: "win32" })
  try {
    const main = createMainWindow("overlay") as unknown as FakeWindow
    const browser = createBrowserWindow("/server/bG9jYWw/session/ses_1") as unknown as FakeWindow
    expect(() => updateTitlebar(browser as never)).not.toThrow()
    expect(() => setPinchZoomEnabled(false)).not.toThrow()
    expect(browser.overlays).toBe(0)
    const before = main.overlays
    updateTitlebar(main as never)
    expect(main.overlays).toBe(before + 1)
    browser.close()
    main.close()
  } finally {
    Object.defineProperty(process, "platform", platform)
  }
})

test("started again while it quits, Vector opens no window; an install that is refused lets it again", () => {
  FakeWindow.getAllWindows().forEach((window) => window.close())
  setAppQuitting()
  expect(isAppQuitting()).toBe(true)
  expect(restoreMainWindows()).toEqual([])
  expect(FakeWindow.getAllWindows()).toEqual([])
  setAppQuitting(false)
  expect(restoreMainWindows().length).toBeGreaterThan(0)
  FakeWindow.getAllWindows().forEach((window) => window.close())
})

test("the agent's browsers are told by Vector itself that it quits", async () => {
  expect(await Bun.file(new URL("./index.ts", import.meta.url)).text()).toContain("  setLeaving(isAppQuitting)\n")
})
