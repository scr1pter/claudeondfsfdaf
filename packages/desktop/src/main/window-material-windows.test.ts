import { afterAll, beforeEach, describe, expect, jest, mock, test } from "bun:test"
import { signatureZoom } from "@vectordevai/app/signature-default"
import os from "node:os"

// Drives the real windows.ts with inert native edges; no Electron process or OS window is created. The first test says
// what a window is without the new design, key by key, so nothing of it changes unseen.
type Options = Record<string, unknown> & { webPreferences?: unknown }
const machine = { cores: 8, release: "10.0.22631" }
mock.module("node:os", () => ({
  ...os,
  cpus: () => Array.from({ length: machine.cores }, () => ({})),
  totalmem: () => 16 * 1024 ** 3,
  release: () => machine.release,
}))

const windows: FakeWindow[] = []
class FakeWindow {
  static getAllWindows = () => windows.filter((win) => !win.destroyed)
  static getFocusedWindow = () => null
  destroyed = false
  zoom = 1
  calls: unknown[][] = []
  listeners = new Map<string, ((...args: unknown[]) => void)[]>()
  contentView = { addChildView() {}, removeChildView() {} }
  webContents
  constructor(readonly options: Options) {
    windows.push(this)
    const id = windows.length
    this.webContents = {
      id,
      session: {
        setPermissionRequestHandler() {},
        setPermissionCheckHandler() {},
        webRequest: { onHeadersReceived() {} },
      },
      setWindowOpenHandler() {},
      on: (event: string, fn: () => void) => this.on(`page:${event}`, fn),
      once: (event: string, fn: () => void) => this.on(`page:${event}`, fn),
      setZoomFactor: (zoom: number) => void (this.zoom = zoom),
      getZoomFactor: () => this.zoom,
      send: (...args: unknown[]) => void this.calls.push(["send", ...args]),
      isDestroyed: () => this.destroyed,
      isCrashed: () => false,
      getURL: () => "oc://renderer/index.html",
      loadURL: () => Promise.resolve(),
    }
  }
  on(event: string, fn: (...args: unknown[]) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn])
  }
  once(event: string, fn: (...args: unknown[]) => void) {
    this.on(event, fn)
  }
  isDestroyed = () => this.destroyed
  isFullScreen = () => false
  loadURL = () => Promise.resolve()
  setBackgroundColor = (color: string) => void this.calls.push(["color", color])
  setVibrancy = (type: unknown) => void this.calls.push(["vibrancy", type])
  setBackgroundMaterial = (type: unknown) => void this.calls.push(["mica", type])
  setWindowButtonPosition = (at: unknown) => void this.calls.push(["lights", at])
  setTitleBarOverlay = (overlay: unknown) => void this.calls.push(["overlay", overlay])
}

const theme = {
  shouldUseDarkColors: true,
  prefersReducedTransparency: false,
  shouldUseHighContrastColors: false as boolean | undefined,
  // Only Windows has it.
  inForcedColorsMode: undefined as boolean | undefined,
  listeners: [] as (() => void)[],
  on: (_event: "updated", fn: () => void) => void theme.listeners.push(fn),
}
mock.module("electron", () => ({
  app: { getPath: () => "/nonexistent", isPackaged: false, isReady: () => true, emit() {} },
  BrowserWindow: FakeWindow,
  dialog: {},
  net: {},
  nativeImage: {},
  nativeTheme: theme,
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
  },
  protocol: { registerSchemesAsPrivileged() {}, isProtocolHandled: () => true },
}))
mock.module("electron-window-state", () => ({
  default: () => ({ x: 10, y: 20, width: 1200, height: 700, manage() {} }),
}))
mock.module("./logging", () => ({ exportDebugLogs() {}, write() {} }))
const stored = new Map<string, unknown>()
mock.module("./store", () => ({
  getStore: () => ({
    get: (key: string) => stored.get(key),
    set: (key: string, value: unknown) => stored.set(key, value),
    delete: (key: string) => stored.delete(key),
  }),
  removeStoreFile() {},
}))

const platform = process.platform
const system = (name: string) => {
  Object.defineProperty(process, "platform", { value: name })
  theme.inForcedColorsMode = name === "win32" ? false : undefined
}
const main = await import("./windows")
afterAll(() => {
  system(platform)
  mock.restore()
})
beforeEach(() => {
  windows.forEach((win) => (win.destroyed = true))
  stored.clear()
  theme.shouldUseDarkColors = true
  theme.prefersReducedTransparency = false
})

const design = { signature: true, translucent: true }
/** What a page said that is back in the design of earlier versions. Without it a window opens in the new one. */
const today = { signature: false, translucent: true }
const open = (id = "main") => main.createMainWindow(id) as unknown as FakeWindow
const say = (win: FakeWindow, value: unknown) => main.setWindowDesign(win.webContents as never, value)
const taken = (win: FakeWindow) => win.calls.splice(0)
const titlebar = { color: "#00000000", symbolColor: "white", height: 40 }
const buttons = { color: "#00000000", symbolColor: "#ECEBEF", height: 44 }
const base = {
  x: 10,
  y: 20,
  width: 1200,
  height: 700,
  show: false,
  autoHideMenuBar: true,
  title: "Vector Dev",
}

test("a window keeps the name of its build, whatever its page is called", () => {
  const win = open()
  const event = { prevented: false, preventDefault: () => void (event.prevented = true) }
  win.listeners.get("page-title-updated")!.forEach((fn) => fn(event, "Vector"))
  expect([win.options.title, event.prevented]).toEqual(["Vector Dev", true])
})

describe("without the new design", () => {
  test.each([
    ["darwin", "png", { titleBarStyle: "hidden", trafficLightPosition: { x: 12, y: 14 } }],
    ["win32", "ico", { frame: false, titleBarStyle: "hidden", titleBarOverlay: titlebar }],
    ["linux", "png", {}],
  ])("a window on %s has exactly today's options", (name, icon, options) => {
    system(name)
    stored.set("windowDesign", today)
    const { webPreferences, icon: path, backgroundColor, ...rest } = open().options
    expect(rest).toEqual({ ...base, ...options })
    expect(String(path)).toEndWith(`icon.${icon}`)
    expect(webPreferences).toMatchObject({ contextIsolation: true, nodeIntegration: false, sandbox: true })
    // The background of Vector's own theme in dark (packages/ui, vector-modern.json), until a page sends another.
    expect(backgroundColor).toBe("#121212")
  })

  test("the page's word that it is off changes nothing, and the theme colour goes through", () => {
    system("darwin")
    stored.set("windowDesign", today)
    const win = open()
    say(win, today)
    main.setTitlebar(win as never, { mode: "dark" })
    main.setBackgroundColor("#123456")
    expect(taken(win)).toEqual([
      ["send", "window-material", "solid"],
      ["color", "#123456"],
    ])
    expect(stored.get("windowDesign")).toEqual(today)
    expect(open("next").options.backgroundColor).toBe("#123456")
  })
})

describe("with the new design", () => {
  test("the first window of a computer that has chosen nothing opens in it", () => {
    system("darwin")
    expect(open().options).toMatchObject({ vibrancy: "sidebar", backgroundColor: "#00000000" })
    system("win32")
    expect(open("next").options).toMatchObject({ backgroundMaterial: "mica", titleBarOverlay: buttons })
    system("linux")
    expect(open("third").options.backgroundColor).toBe("#161519")
  })

  test("a Mac window takes vibrancy at run time, keeps it through a theme colour, and gives it back", () => {
    system("darwin")
    stored.set("windowDesign", today)
    const win = open()
    say(win, design)
    expect(taken(win)).toEqual([
      ["vibrancy", "sidebar"],
      ["color", "#00000000"],
      ["lights", { x: 16, y: 18 }],
      ["send", "window-material", "vibrancy"],
    ])
    main.setBackgroundColor("#abcdef")
    expect(taken(win)).toEqual([["color", "#00000000"]])
    say(win, today)
    expect(taken(win)).toEqual([
      ["vibrancy", null],
      ["color", "#abcdef"],
      ["lights", { x: 12, y: 14 }],
      ["send", "window-material", "solid"],
    ])
  })

  test("the next window opens with it", () => {
    system("darwin")
    say(open(), design)
    const { options } = open("next")
    expect(options).toMatchObject({
      vibrancy: "sidebar",
      visualEffectState: "followWindow",
      backgroundColor: "#00000000",
      trafficLightPosition: { x: 16, y: 18 },
    })
    expect(options).not.toHaveProperty("transparent")
  })

  test("Windows 11 has Mica and caption buttons that follow the zoom, and Windows 10 the buttons alone", () => {
    system("win32")
    stored.set("windowDesign", today)
    const win = open()
    say(win, design)
    expect(taken(win)).toEqual([
      ["mica", "mica"],
      ["color", "#00000000"],
      ["overlay", buttons],
      ["send", "window-material", "mica"],
    ])
    win.zoom = 1.5
    main.updateTitlebar(win as never)
    expect(taken(win)).toEqual([["overlay", { ...buttons, height: 66 }]])
    // Zoomed out they stay as high as the header, and off the row below it.
    win.zoom = 0.68
    main.updateTitlebar(win as never)
    expect(taken(win)).toEqual([["overlay", { ...buttons, height: 30 }]])
    expect(open("next").options).toMatchObject({ backgroundMaterial: "mica", titleBarOverlay: buttons })
    machine.release = "10.0.19045"
    expect(open("old").options).toMatchObject({ backgroundColor: "#161519", titleBarOverlay: buttons })
    expect(open("old").options).not.toHaveProperty("backgroundMaterial")
    machine.release = "10.0.22631"
    win.zoom = 1
    taken(win)
    say(win, today)
    expect(taken(win)).toContainEqual(["overlay", titlebar])
  })

  test("the solid colour is the page's own mode, not the system's", () => {
    system("darwin")
    theme.shouldUseDarkColors = false
    const win = open()
    // The new design is dark on a light system too: until the page has said its mode, nothing white shows.
    say(win, { signature: true, translucent: false })
    expect(taken(win)).toContainEqual(["color", "#161519"])
    expect(open("next").options).toMatchObject({ backgroundColor: "#161519" })
    main.setTitlebar(win as never, { mode: "light" })
    expect(taken(win)).toEqual([["color", "#FFFFFF"]])
    main.setTitlebar(win as never, { mode: "dark" })
    expect(taken(win)).toEqual([["color", "#161519"]])
    main.setBackgroundColor("#abcdef")
    expect(taken(win)).toEqual([["color", "#161519"]])
  })

  test("a change of the system's look reaches every main window", () => {
    system("darwin")
    main.watchSystemLook()
    const first = open("first")
    const second = open("second")
    say(first, design)
    say(second, design)
    taken(first)
    taken(second)
    theme.prefersReducedTransparency = true
    theme.listeners.forEach((listener) => listener())
    const gone = [
      ["vibrancy", null],
      ["color", "#161519"],
      ["send", "window-material", "solid"],
    ]
    expect(taken(first)).toEqual(gone)
    expect(taken(second)).toEqual(gone)
  })

  test("the page is silent when the window shows by itself, so it shows solid", () => {
    system("darwin")
    stored.set("windowDesign", design)
    jest.useFakeTimers()
    const win = open()
    const shown: unknown[] = []
    Object.assign(win, {
      isMinimized: () => false,
      show: () => shown.push(...taken(win).filter((call) => call[0] === "color"), "shown"),
      moveTop() {},
      focus() {},
    })
    jest.advanceTimersByTime(5_000)
    jest.useRealTimers()
    expect(shown).toEqual([["color", "#161519"], "shown"])
  })
})

describe("who may ask", () => {
  test("a window that is no main window gets no material and keeps the theme colour", () => {
    system("darwin")
    stored.set("windowDesign", design)
    const browser = main.createBrowserWindow("/session") as unknown as FakeWindow
    expect(browser.options).not.toHaveProperty("vibrancy")
    expect(browser.options.backgroundColor).not.toBe("#00000000")
    say(browser, design)
    expect(taken(browser)).toEqual([])
    main.setBackgroundColor("#abcdef")
    expect(taken(browser)).toEqual([["color", "#abcdef"]])
  })

  test("a word that cannot be read is ignored", () => {
    system("darwin")
    const win = open()
    for (const value of [undefined, null, "on", { signature: "yes", translucent: true }, { signature: true }])
      say(win, value)
    expect(taken(win)).toEqual([])
  })
})

describe("UI scaling", () => {
  const scroll = (win: FakeWindow, direction: string) =>
    win.listeners.get("page:zoom-changed")?.forEach((fn) => fn({ preventDefault() {} }, direction))
  const zoom = (win: FakeWindow, factor: number, scale: boolean) =>
    main.setPageZoom(win as never, win.webContents as never, factor, scale)

  test("a new window, a wheel and the pinch switch go back to the scale, not to 100 %", () => {
    system("win32")
    const win = open()
    say(win, design)
    zoom(win, 1.25, true)
    expect(win.zoom).toBe(1.25)
    // Chromium has one zoom for all of Vector's windows.
    expect(open("second").zoom).toBe(1.25)
    scroll(win, "in")
    expect(win.zoom).toBe(1.25)
    main.setPinchZoomEnabled(true)
    scroll(win, "in")
    expect(win.zoom).toBeCloseTo(1.45)
    main.setPinchZoomEnabled(false)
    expect(win.zoom).toBeCloseTo(1.45)
    zoom(win, 1, false)
  })

  test("a window opens at the new design's normal size, and today's design at 100 %", () => {
    system("darwin")
    expect(open().zoom).toBe(signatureZoom)
    expect(main.normalZoom()).toBe(1)
    stored.set("windowDesign", today)
    expect(open("second").zoom).toBe(1)
  })

  test("Actual Size goes back to the design's normal size once its page has said its scale", () => {
    system("darwin")
    const win = open()
    zoom(win, 1.25 * signatureZoom, true)
    expect(main.normalZoom()).toBe(signatureZoom)
    zoom(win, 1, false)
    expect(main.normalZoom()).toBe(1)
  })

  test("today's zoom ends with the pinch switch and is not given to a new window", () => {
    system("win32")
    stored.set("windowDesign", today)
    const win = open()
    zoom(win, 1.6, false)
    expect(open("second").zoom).toBe(1)
    main.setPinchZoomEnabled(false)
    expect(win.zoom).toBe(1)
  })
})
