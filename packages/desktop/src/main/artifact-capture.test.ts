import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test"
import { EventEmitter } from "node:events"
import { readFile } from "node:fs/promises"
import { connect } from "node:net"
import type { BrowserWindowConstructorOptions, CallbackResponse, ProxyConfig } from "electron"
import { Egress } from "@vectordevai/core/local-mode/egress"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { NetworkGuard } from "../../../core/test/lib/network-guard"

// The capture's rules and wiring against a stand-in for Electron's window, page and session. What only Chromium can
// show (that a hostile page reaches no listener, and that a looping renderer dies) needs the real Electron.
NetworkGuard.use()

type Frame = { osProcessId: number; isDestroyed: () => boolean }
type Page = {
  frames?: () => Frame[]
  memory?: number
  load?: () => Promise<void> | void
  height?: unknown
  attach?: () => void
  shot?: () => Promise<unknown>
}
const page: { current: Page } = { current: {} }
const made: { sessions: FakeSession[]; windows: FakeWindow[]; order: string[] } = {
  sessions: [],
  windows: [],
  order: [],
}
const PNG = "data:image/png;base64,iVBORw0KGgo="
const PID = 987_654_321

class FakeSession extends EventEmitter {
  handler?: (request: Request) => Response
  proxy?: ProxyConfig
  languages?: string[]
  permission?: (contents: unknown, permission: string, callback: (allowed: boolean) => void) => void
  check?: () => boolean
  device?: () => boolean
  listeners_ = 0
  failClear = false
  before?: (details: object, callback: (response: CallbackResponse) => void) => void
  readonly webRequest = {
    onBeforeRequest: (listener: NonNullable<FakeSession["before"]>) => {
      this.listeners_++
      this.before = listener
    },
  }
  readonly protocol = {
    handle: (scheme: string, handler: NonNullable<FakeSession["handler"]>) => {
      expect(scheme).toBe("vector-artifact")
      this.handler = handler
    },
    unhandle: () => {
      made.order.push("unhandle")
      this.handler = undefined
    },
  }
  constructor(
    readonly name: string,
    readonly options: unknown,
  ) {
    super()
    made.sessions.push(this)
  }
  setSpellCheckerLanguages(languages: string[]) {
    this.languages = languages
  }
  setSpellCheckerEnabled() {}
  setPermissionRequestHandler(handler: NonNullable<FakeSession["permission"]>) {
    this.permission = handler
  }
  setPermissionCheckHandler(handler: () => boolean) {
    this.check = handler
  }
  setDevicePermissionHandler(handler: () => boolean) {
    this.device = handler
  }
  async setProxy(config: ProxyConfig) {
    await new Promise((resolve) => setTimeout(resolve, 5))
    made.order.push("proxy")
    this.proxy = config
  }
  async clearStorageData() {
    made.order.push("clearStorageData")
    if (this.failClear) throw new Error("clearing failed")
  }
  async clearCache() {
    made.order.push("clearCache")
  }
  async clearAuthCache() {
    made.order.push("clearAuthCache")
  }
  async clearHostResolverCache() {
    made.order.push("clearHostResolverCache")
  }
  async closeAllConnections() {
    made.order.push("closeAllConnections")
  }
  ask(details: { url: string; resourceType: string; method?: string }) {
    return new Promise<boolean>((resolve) =>
      this.before!({ id: 1, method: "GET", ...details }, (response) => resolve(response.cancel !== true)),
    )
  }
}

class FakeContents extends EventEmitter {
  readonly commands: { method: string; params?: Record<string, unknown> }[] = []
  readonly urls: string[] = []
  muted = false
  webrtc = ""
  open?: () => { action: string }
  readonly debugger = Object.assign(new EventEmitter(), {
    attach: () => page.current.attach?.(),
    sendCommand: async (method: string, params?: Record<string, unknown>) => {
      this.commands.push({ method, params })
      made.order.push(method)
      if (method === "Page.getLayoutMetrics") return { cssContentSize: { height: page.current.height ?? 1_234.2 } }
    },
  })
  setAudioMuted(muted: boolean) {
    this.muted = muted
  }
  setWebRTCIPHandlingPolicy(policy: string) {
    this.webrtc = policy
  }
  setWindowOpenHandler(handler: () => { action: string }) {
    this.open = handler
  }
  getOSProcessId() {
    return PID
  }
  get mainFrame() {
    return { framesInSubtree: page.current.frames?.() ?? [frame(PID)] }
  }
  async loadURL(url: string) {
    this.urls.push(url)
    made.order.push(url)
    if (url === "about:blank") return
    await page.current.load?.()
    this.emit("did-finish-load")
    // Electron rejects this when the page tried to leave, though it stayed.
    throw new Error("ERR_ABORTED")
  }
  async capturePage(rect: { width: number; height: number }) {
    return page.current.shot ? page.current.shot() : image(rect)
  }
}

class FakeWindow extends EventEmitter {
  readonly webContents = new FakeContents()
  readonly sizes: number[][] = []
  destroyed = false
  constructor(readonly options: BrowserWindowConstructorOptions) {
    super()
    made.order.push("window")
    made.windows.push(this)
  }
  setContentSize(width: number, height: number) {
    this.sizes.push([width, height])
  }
  isDestroyed() {
    return this.destroyed
  }
  destroy() {
    made.order.push("destroy")
    this.destroyed = true
    this.emit("closed")
  }
}

const frame = (osProcessId: number): Frame => ({ osProcessId, isDestroyed: () => false })

function image(size: { width: number; height: number }, options: { empty?: boolean; url?: string } = {}) {
  return {
    isEmpty: () => options.empty === true,
    getSize: () => size,
    resize: (next: { width: number; height: number }) => image(next, { url: `${PNG}#${next.width}x${next.height}` }),
    toDataURL: () => options.url ?? PNG,
  }
}

mock.module("electron", () => ({
  app: {
    getAppMetrics: () => [
      // Vector's own process may hold as much as it likes.
      { pid: 1, memory: { workingSetSize: 9 * 1024 * 1024 } },
      { pid: PID, memory: { workingSetSize: page.current.memory ?? 80 * 1024 } },
    ],
  },
  BrowserWindow: FakeWindow,
  session: { fromPartition: (name: string, options: unknown) => new FakeSession(name, options) },
}))
const kill = spyOn(process, "kill").mockImplementation((pid) => {
  made.order.push(`kill ${pid}`)
  return true
})
const capture = await import("./artifact-capture")

beforeEach(() => {
  page.current = {}
  made.sessions = []
  made.windows = []
  made.order = []
  kill.mockClear()
})
afterEach(() => void Egress.configure(LocalPolicy.OFF))
afterAll(() => {
  kill.mockRestore()
  mock.restore()
})

const INPUT = { html: "<h1>Hi</h1>", width: 1024, assets: {} }
const base64 = (text: string) => Buffer.from(text).toString("base64")
const settled = () => new Promise((resolve) => setTimeout(resolve, 50))
const proxyPort = (session: FakeSession) => Number(new URL(session.proxy!.proxyRules!).port)

/** What a client of the capture's proxy gets back, or the error that kept it out. */
const dial = (port: number) =>
  new Promise<string>((resolve) => {
    const socket = connect(port, "127.0.0.1")
    const got: Buffer[] = []
    socket.on("connect", () => socket.write("CONNECT secret.example:443 HTTP/1.1\r\n\r\n"))
    socket.on("data", (chunk) => got.push(chunk))
    socket.on("error", (error: NodeJS.ErrnoException) => resolve(error.code === "ECONNREFUSED" ? "refused" : "hung up"))
    socket.on("close", () => resolve(got.length ? "answered" : "hung up"))
  })

describe("what may be drawn", () => {
  test("asset paths are relative and already normal", () => {
    for (const path of ["a.css", "css/a.css", "img/a b.png", "img/a:b.png", "..a/b..png", "%2e%2e/a.css"])
      expect(capture.isAssetPath(path)).toBe(true)
    for (const path of [
      "",
      "/a.css",
      "//host/a.css",
      "../a.css",
      "a/../b.css",
      "./a.css",
      "a//b.css",
      "a/",
      "..",
      "a\\b.css",
      "a\0.css",
      "a\n.css",
      "http://host/a.css",
      "file:a.css",
      "C:/a.css",
      "x".repeat(2_000),
    ])
      expect(capture.isAssetPath(path)).toBe(false)
  })

  test("the width is clamped to whole pixels and the files are decoded", () => {
    expect(capture.parseCapture({ ...INPUT, width: 1 })?.width).toBe(320)
    expect(capture.parseCapture({ ...INPUT, width: 9e9 })?.width).toBe(1_600)
    expect(capture.parseCapture({ ...INPUT, width: 700.4 })?.width).toBe(701)
    const parsed = capture.parseCapture({
      ...INPUT,
      assets: { "a.css": { mime: "Text/CSS; charset=x\r\nset-cookie: a", base64: base64("h1{}") } },
    })
    expect(parsed?.assets.get("a.css")).toEqual({ mime: "text/css", body: Buffer.from("h1{}") })
  })

  test("anything malformed is refused whole, and makes no window", async () => {
    const asset = { mime: "text/css", base64: "" }
    const many = (count: number, body = "") =>
      Object.fromEntries(Array.from({ length: count }, (_, index) => [`${index}.css`, { ...asset, base64: body }]))
    const bad = [
      undefined,
      null,
      "html",
      [],
      {},
      { ...INPUT, html: 1 },
      { ...INPUT, width: "1024" },
      { ...INPUT, width: Number.NaN },
      { ...INPUT, width: Number.POSITIVE_INFINITY },
      { ...INPUT, assets: undefined },
      { ...INPUT, assets: [] },
      { ...INPUT, assets: { "a.css": null } },
      { ...INPUT, assets: { "a.css": { mime: "text/css" } } },
      { ...INPUT, assets: { "../a.css": asset } },
      { ...INPUT, assets: { "a.html": { mime: "text/html", base64: "" } } },
      { ...INPUT, assets: { "a.wasm": { mime: "application/wasm", base64: "" } } },
      { ...INPUT, assets: { "a.css": { mime: "text/css", base64: "not base64!!" } } },
      { ...INPUT, assets: many(41) },
      { ...INPUT, html: "x".repeat(capture.MAX_HTML_BYTES + 1) },
      // Two bytes a letter: short enough as text, too long as a file.
      { ...INPUT, html: "é".repeat(capture.MAX_HTML_BYTES / 2 + 1) },
      { ...INPUT, assets: many(11, "A".repeat(1024 * 1024 * 1.5)) },
    ]
    for (const input of bad) expect(await capture.captureArtifact(input)).toEqual({ ok: false })
    expect(made.sessions).toHaveLength(0)
    expect(capture.parseCapture({ ...INPUT, assets: many(40) })?.assets.size).toBe(40)
  })
})

describe("what the page may reach", () => {
  const allows = (url: string, resourceType: string, options: { started?: boolean; method?: string } = {}) =>
    capture.allowsCaptureRequest(
      { url, resourceType: resourceType as "image", method: options.method ?? "GET" },
      options.started ?? true,
    )

  test("itself once, its own files, and images and fonts written inline", () => {
    expect(allows(capture.PAGE, "mainFrame", { started: false })).toBe(true)
    for (const kind of ["stylesheet", "script", "image", "font"]) expect(allows(`${capture.PAGE}a/b`, kind)).toBe(true)
    for (const kind of ["image", "font"]) expect(allows("data:image/png;base64,AAAA", kind)).toBe(true)
  })

  test("nothing else, whatever asks", () => {
    expect(allows(capture.PAGE, "mainFrame")).toBe(false)
    expect(allows(capture.PAGE, "mainFrame", { started: false, method: "POST" })).toBe(false)
    expect(allows(`${capture.PAGE}a.html`, "mainFrame", { started: false })).toBe(false)
    for (const url of [
      "http://a.example/",
      "https://a.example/",
      "http://127.0.0.1:4096/",
      "ws://a.example/",
      "wss://a.example/",
      "file:///etc/passwd",
      "blob:vector-artifact://artifact/1",
      "about:blank",
      "ftp://a.example/",
      "devtools://devtools/",
      "oc://renderer/index.html",
      "vector-artifact://artifact.example/",
      "vector-artifact://artifact@renderer/",
    ])
      for (const kind of ["mainFrame", "subFrame", "script", "image", "font", "xhr", "ping", "webSocket", "other"])
        expect(allows(url, kind, { started: false })).toBe(false)
    for (const kind of ["mainFrame", "subFrame", "script", "stylesheet", "xhr"])
      expect(allows("data:text/html,hi", kind, { started: false })).toBe(false)
    for (const kind of ["subFrame", "object", "xhr", "ping", "media", "cspReport", "webSocket", "other"])
      expect(allows(`${capture.PAGE}a`, kind)).toBe(false)
  })

  test("the handler serves the page and its files with the closed policy, and nothing else", async () => {
    const parsed = capture.parseCapture({
      ...INPUT,
      assets: {
        "css/a b.css": { mime: "text/css", base64: base64("h1{}") },
        "a.png": { mime: "image/png", base64: "" },
      },
    })!
    const get = (url: string, method = "GET") => capture.serveCapture(parsed, { url, method })
    const all = [get(capture.PAGE), get(`${capture.PAGE}css/a%20b.css?v=1`), get(`${capture.PAGE}a.png`)]
    expect(all.map((response) => response.headers.get("content-type"))).toEqual([
      "text/html; charset=utf-8",
      "text/css; charset=utf-8",
      "image/png",
    ])
    expect(await all[0]!.text()).toBe(INPUT.html)
    expect(await all[1]!.text()).toBe("h1{}")
    const missing = [
      get(`${capture.PAGE}missing.css`),
      get(`${capture.PAGE}%`),
      get(`${capture.PAGE}__proto__`),
      get(`${capture.PAGE}..%2f..%2fetc%2fpasswd`),
      get("oc://renderer/"),
      get("vector-artifact://renderer/"),
      get(capture.PAGE, "POST"),
      get("nonsense"),
    ]
    expect(missing.map((response) => response.status)).toEqual(missing.map(() => 404))
    for (const response of [...all, ...missing]) {
      expect(response.headers.get("x-dns-prefetch-control")).toBe("off")
      expect(response.headers.get("x-content-type-options")).toBe("nosniff")
      expect(response.headers.get("referrer-policy")).toBe("no-referrer")
      const policy = response.headers.get("content-security-policy")!.split("; ")
      for (const rule of ["default-src", "connect-src", "worker-src", "frame-src", "object-src", "form-action"])
        expect(policy).toContain(`${rule} 'none'`)
      expect(policy).toContain("base-uri 'none'")
      // Sandboxed with no origin, so a sandboxed frame shares the page's renderer, where names are not looked up.
      expect(policy).toContain("sandbox allow-scripts")
      expect(response.headers.get("access-control-allow-origin")).toBe("*")
      expect(policy.join()).not.toMatch(
        /https?:|\*|unsafe-eval|allow-(?:same-origin|popups|modals|forms|downloads|top)/,
      )
    }
  })
})

describe("one capture", () => {
  test("opens a hidden, closed window in a session of its own, and returns the picture", async () => {
    expect(await capture.captureArtifact({ ...INPUT, width: 390 })).toEqual({ ok: true, png: PNG, height: 1_235 })
    expect(await capture.captureArtifact(INPUT)).toMatchObject({ ok: true })
    expect(made.sessions).toHaveLength(2)
    expect(new Set(made.sessions.map((item) => item.name)).size).toBe(2)
    for (const item of made.sessions) {
      expect(item.name.startsWith("persist:")).toBe(false)
      expect(item.options).toEqual({ cache: false })
      expect(item.languages).toEqual([])
    }
    const window = made.windows[0]!
    expect(window.options).toMatchObject({ show: false, focusable: false, skipTaskbar: true })
    expect(window.options.webPreferences).toMatchObject({
      session: made.sessions[0],
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
      plugins: false,
      disableDialogs: true,
      devTools: false,
      webgl: false,
      spellcheck: false,
      additionalArguments: ["--blink-settings=dnsPrefetchingEnabled=false"],
    })
    expect(window.options.webPreferences).not.toHaveProperty("preload")
    expect(window.webContents.muted).toBe(true)
    expect(window.webContents.webrtc).toBe("disable_non_proxied_udp")
    expect(window.sizes).toEqual([
      [390, 844],
      [390, 1_235],
    ])
  })

  test("points the session at a proxy that hangs up, and takes peer connections away, before the page loads", async () => {
    const dialled: string[] = []
    page.current.load = async () => void dialled.push(await dial(proxyPort(made.sessions[0]!)))
    await capture.captureArtifact(INPUT)
    expect(dialled).toEqual(["hung up"])
    expect(made.sessions[0]!.proxy).toMatchObject({ mode: "fixed_servers", proxyBypassRules: "<-loopback>" })
    expect(made.sessions[0]!.proxy!.proxyRules).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    const before = made.order.slice(0, made.order.indexOf(capture.PAGE))
    expect(before).toEqual([
      "proxy",
      "window",
      "about:blank",
      "Page.enable",
      "Emulation.setScrollbarsHidden",
      "Page.addScriptToEvaluateOnNewDocument",
    ])
    const script = made.windows[0]!.webContents.commands.find((item) => item.method.startsWith("Page.addScript"))
    expect(script?.params).toEqual({ source: capture.NO_PEER_CONNECTIONS })
  })

  test("denies permissions, devices, downloads, pop-ups and every way to leave", async () => {
    await capture.captureArtifact(INPUT)
    const session = made.sessions[0]!
    const contents = made.windows[0]!.webContents
    const answers: boolean[] = []
    for (const name of ["media", "geolocation", "notifications", "fullscreen"])
      session.permission!(undefined, name, (allowed) => answers.push(allowed))
    expect(answers).toEqual([false, false, false, false])
    expect([session.check!(), session.device!()]).toEqual([false, false])
    expect(contents.open!()).toEqual({ action: "deny" })
    const prevented: string[] = []
    const event = (name: string) => ({ preventDefault: () => prevented.push(name) })
    session.emit("will-download", event("download"))
    for (const name of ["will-frame-navigate", "will-redirect", "will-attach-webview"]) contents.emit(name, event(name))
    const credentials: unknown[][] = []
    const callback = (...given: unknown[]) => void credentials.push(given)
    contents.emit("login", event("login"), {}, {}, callback)
    contents.emit("select-client-certificate", event("certificate"), "", [], callback)
    expect(prevented).toEqual([
      "download",
      "will-frame-navigate",
      "will-redirect",
      "will-attach-webview",
      "login",
      "certificate",
    ])
    // No certificate is said as null: Electron does not take an empty call for one.
    expect(credentials).toEqual([[], [null]])
  })

  test("goes through the shared dispatcher: one listener, Vector Local first, the page only once", async () => {
    const allowed: boolean[] = []
    page.current.load = async () => {
      const session = made.sessions[0]!
      allowed.push(await session.ask({ url: capture.PAGE, resourceType: "mainFrame" }))
      allowed.push(await session.ask({ url: capture.PAGE, resourceType: "mainFrame" }))
      allowed.push(await session.ask({ url: `${capture.PAGE}a.css`, resourceType: "stylesheet" }))
      allowed.push(await session.ask({ url: "http://127.0.0.1:4096/", resourceType: "image" }))
    }
    await capture.captureArtifact(INPUT)
    expect(allowed).toEqual([true, false, true, false])
    expect(made.sessions[0]!.listeners_).toBe(1)

    // With Vector Local on and Web access None the page still draws, and its refusals are still refusals.
    Egress.configure(LocalPolicy.resolve({ global: { enabled: true, web: "none" } }))
    made.sessions = []
    allowed.length = 0
    expect(await capture.captureArtifact(INPUT)).toMatchObject({ ok: true })
    expect(allowed).toEqual([true, false, true, false])
  })

  test("the height is a whole number in bounds, whatever the page made of itself", async () => {
    const height = (value: unknown) => capture.pageHeight({ cssContentSize: { height: value } })
    expect([height(1e9), height(0), height(-5), height(700.1)]).toEqual([8_000, 100, 100, 701])
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, "900", undefined, { valueOf: () => 900 }])
      expect(() => height(value)).toThrow()
    expect(() => capture.pageHeight(undefined)).toThrow()
    page.current.height = 1e9
    expect(await capture.captureArtifact(INPUT)).toMatchObject({ ok: true, height: 8_000 })
    page.current.height = "900"
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
  })

  test("a high-density picture is brought to the size asked for; an empty one, or no PNG, is a failure", async () => {
    page.current.shot = async () => image({ width: 2_048, height: 2_470 })
    expect(await capture.captureArtifact(INPUT)).toMatchObject({ ok: true, png: `${PNG}#1024x1235` })
    page.current.shot = async () => image({ width: 0, height: 0 }, { empty: true })
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
    page.current.shot = async () => image({ width: 1_024, height: 1_235 }, { url: "data:text/html,hi" })
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
  })
})

describe("taking it down", () => {
  const CLEANED = [
    "destroy",
    `kill ${PID}`,
    "closeAllConnections",
    "clearStorageData",
    "clearCache",
    "clearAuthCache",
    "clearHostResolverCache",
    "unhandle",
  ]
  const expectGone = async () => {
    // The window and its renderer are gone by the time there is an answer; the session is emptied right after.
    expect(made.windows.every((window) => window.destroyed)).toBe(true)
    await settled()
    expect(made.order.slice(made.order.indexOf("destroy"))).toEqual(CLEANED)
    expect(made.sessions[0]!.handler).toBeUndefined()
    // The capture's own step is off the dispatcher, which now decides alone.
    expect(await made.sessions[0]!.ask({ url: "https://a.example/", resourceType: "image" })).toBe(true)
    expect(await dial(proxyPort(made.sessions[0]!))).toBe("refused")
  }

  test("after a picture", async () => {
    expect(await capture.captureArtifact(INPUT)).toMatchObject({ ok: true })
    await expectGone()
  })

  test("when the renderer dies", async () => {
    page.current.load = () => {
      made.windows[0]!.webContents.emit("render-process-gone", {}, { reason: "crashed" })
      return new Promise(() => {})
    }
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
    await expectGone()
  })

  test("when the renderer dies and Electron throws for its frames", async () => {
    page.current.load = () => {
      page.current.frames = () => {
        throw new Error("Render frame was disposed before WebFrameMain could be accessed")
      }
      made.windows[0]!.webContents.emit("render-process-gone", {}, { reason: "crashed" })
      return new Promise(() => {})
    }
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
    await expectGone()
  })

  test("when the page's renderer holds more than a gigabyte", async () => {
    // Electron counts in kilobytes: exactly the limit is allowed.
    page.current.memory = capture.MAX_MEMORY_BYTES / 1024
    expect(await capture.captureArtifact(INPUT)).toMatchObject({ ok: true })
    await settled()
    made.order = []
    made.sessions = []
    const started = performance.now()
    page.current.load = () => {
      page.current.memory = capture.MAX_MEMORY_BYTES / 1024 + 1
      return new Promise(() => {})
    }
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
    expect(performance.now() - started).toBeLessThan(1_000)
    await expectGone()
  })

  test("when a frame gets a renderer of its own, which is ended too", async () => {
    page.current.load = () => {
      page.current.frames = () => [frame(PID), frame(PID), frame(PID + 1)]
      made.windows[0]!.webContents.emit("did-frame-navigate")
      return new Promise(() => {})
    }
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
    expect(kill.mock.calls).toEqual([
      [PID, "SIGKILL"],
      [PID + 1, "SIGKILL"],
    ])
  })

  test("when the debugger is lost or never attaches, so the page would keep its peer connections", async () => {
    page.current.attach = () => {
      throw new Error("Another debugger is already attached")
    }
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
    expect(made.windows[0]!.webContents.urls).toEqual(["about:blank"])
    await expectGone()
    page.current = { load: () => void made.windows[1]!.webContents.debugger.emit("detach") }
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
  })

  test("when the page closes its window", async () => {
    page.current.load = () => {
      made.windows[0]!.destroyed = true
      made.windows[0]!.emit("closed")
      return new Promise(() => {})
    }
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
    await settled()
    expect(made.order).toContain("clearStorageData")
    expect(kill).not.toHaveBeenCalled()
  })

  test("when clearing the session fails, the rest is still done and the next capture runs", async () => {
    page.current.load = () => void (made.sessions[0]!.failClear = true)
    expect(await capture.captureArtifact(INPUT)).toMatchObject({ ok: true })
    await expectGone()
    page.current = {}
    expect(await capture.captureArtifact(INPUT)).toMatchObject({ ok: true })
  })

  test("at five seconds, when the page never stops", async () => {
    page.current.load = () => new Promise(() => {})
    const started = performance.now()
    expect(await capture.captureArtifact(INPUT)).toEqual({ ok: false })
    expect(performance.now() - started).toBeGreaterThanOrEqual(capture.LIMIT_MS - 20)
    expect(performance.now() - started).toBeLessThan(capture.LIMIT_MS + 1_500)
    await expectGone()
  }, 15_000)
})

test("draws one at a time, and refuses more than eight waiting", async () => {
  const open = { now: 0, most: 0 }
  page.current.load = async () => {
    open.now++
    open.most = Math.max(open.most, made.windows.filter((window) => !window.destroyed).length)
    await new Promise((resolve) => setTimeout(resolve, 5))
    open.now--
  }
  const results = await Promise.all(Array.from({ length: 12 }, () => capture.captureArtifact(INPUT)))
  expect(results.map((result) => result.ok)).toEqual([...Array(9).fill(true), ...Array(3).fill(false)])
  expect(open.most).toBe(1)
  await settled()
  expect(await capture.captureArtifact(INPUT)).toMatchObject({ ok: true })
}, 15_000)

test("the call goes through the guarded handler and hands on nothing else", async () => {
  const [main, preload] = await Promise.all(
    ["./ipc.ts", "../preload/index.ts"].map((file) => readFile(new URL(file, import.meta.url), "utf8")),
  )
  expect(main).toMatch(/\n {2}handle\("artifact-capture", \(_event, input: unknown\) => captureArtifact\(input\)\)/)
  expect(preload).toContain('captureArtifact: (input) => ipcRenderer.invoke("artifact-capture", input)')
})
