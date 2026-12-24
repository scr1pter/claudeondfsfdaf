import { randomUUID } from "node:crypto"
import { once } from "node:events"
import { createServer, type AddressInfo } from "node:net"
import {
  app,
  BrowserWindow,
  session,
  type OnBeforeRequestListenerDetails,
  type Session,
  type WebContents,
} from "electron"
import { egressFilter } from "./egress-filter"

// A picture of an HTML file for the Artifacts pane. The file may have been written under the influence of a hostile web
// page, so its scripts run here as hostile code: nothing may leave this computer, and nothing but a PNG comes back.
//
// - Each capture has a hidden window and an in-memory session of its own, under a random name, so no capture meets
//   another's storage, service workers or cache. Electron has no call that frees a session, so an emptied one stays
//   until Vector quits. The window is sandboxed, with no preload, no Node and no dialogs.
// - The page is served as vector-artifact://artifact/, by a handler on that session alone, which serves no file. Its
//   relative addresses need a "standard" scheme and its fonts and module scripts one with CORS; Electron takes that
//   list once, before the app is ready, so windows.ts names it. It is not a "secure" one, which keeps service workers,
//   WebTransport and device access from the page. Vector Local knows it as a scheme that stays on this computer.
// - The dispatcher step refuses every request but the page, once, and the files it was given. The Content-Security-
//   Policy refuses the same things earlier, in the renderer.
// - Chromium looks up names and connects below both. The session's proxy is a listener of Vector's own that hangs up
//   without reading. It is held open rather than being a port believed closed: another program could listen on a closed
//   one and be handed what the page sends, while a held one cannot be taken.
// - Two lookups go around the proxy as well (seen in Electron 42 on Linux). `<link rel="dns-prefetch">` ignores the
//   x-dns-prefetch-control header, so the renderer is started with name prefetching off. A WebRTC TURN server's name is
//   looked up whatever the UDP policy is, so RTCPeerConnection is taken from every document and frame before its own
//   scripts, through the debugging protocol. A capture that cannot set that up draws nothing.
//   Neither reaches a second renderer process, and an <iframe sandbox srcdoc> of an ordinary page gets one, whatever
//   `frame-src` says. So the page itself is sandboxed without an origin of its own: its frames are then no more
//   confined than it is, and share its renderer. A capture that still comes to have two renderers is ended.
// - A page could fill this computer's memory well within its time, so its renderer is measured as it runs.
// - The page's height is Chromium's own layout measure, asked over the debugging protocol, which runs no script in the
//   page, so nothing the page redefines answers. The page still chooses how tall it is, so the number is clamped.

/** The most one capture may take, from its turn in the queue to its picture. */
export const LIMIT_MS = 5_000
/** How long the page's scripts have after it has loaded, to draw what they build. */
export const SETTLE_MS = 250
/** The most captures waiting behind the one being drawn; one more is refused. */
export const MAX_WAITING = 8
export const MAX_ASSETS = 40
export const MAX_HTML_BYTES = 5 * 1024 * 1024
/** The page and its files together. */
export const MAX_BYTES = 10 * 1024 * 1024
export const WIDTH = { min: 320, max: 1_600 } as const
export const HEIGHT = { min: 100, max: 8_000 } as const
/** The most memory the page's renderer may hold. */
export const MAX_MEMORY_BYTES = 1024 * 1024 * 1024
export const SCHEME = "vector-artifact"
export const ORIGIN = `${SCHEME}://artifact`
export const PAGE = `${ORIGIN}/`

const MAX_PATH = 1_024
// How long each step of taking a finished capture down may hold the next one.
const CLEAN_MS = 500
const WATCH_MS = 100
const FAILED = { ok: false } as const
const MIMES = new Set([
  "text/css",
  "text/javascript",
  "application/javascript",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/bmp",
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "font/woff",
  "font/woff2",
  "font/ttf",
  "font/otf",
])
// What the page may load from its own files; any other kind of request (a frame, a fetch, a ping) is refused.
const FILES = new Set(["stylesheet", "script", "image", "font"])
const INLINE = new Set(["image", "font"])

export const HEADERS = {
  "content-security-policy": [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${ORIGIN}`,
    `style-src 'unsafe-inline' ${ORIGIN}`,
    `img-src ${ORIGIN} data:`,
    `font-src ${ORIGIN} data:`,
    "connect-src 'none'",
    "worker-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    // No pop-ups, dialogs, printing, forms or downloads, and no origin: allow-same-origin would give a sandboxed frame
    // a renderer of its own, where names are looked up again (above).
    "sandbox allow-scripts",
  ].join("; "),
  // A page with no origin asks for its own fonts and module scripts as a stranger would.
  "access-control-allow-origin": "*",
  "x-dns-prefetch-control": "off",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
}

/** Added to the renderer's own command line, where Chromium reads it: no name lookups for dns-prefetch links. */
export const NO_NAME_PREFETCH = "--blink-settings=dnsPrefetchingEnabled=false"

/** Run in every document and frame, blank ones included, before any script of the page. */
export const NO_PEER_CONNECTIONS = `for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"])
  Object.defineProperty(globalThis, name, { value: undefined, configurable: false, writable: false })`

export type CaptureResult = { ok: true; png: string; height: number } | { ok: false }
type Asset = { readonly mime: string; readonly body: Buffer }
type Capture = { readonly html: string; readonly width: number; readonly assets: ReadonlyMap<string, Asset> }

const queue = { size: 0, tail: Promise.resolve() }

/** Draws an HTML page with the files it names, one at a time. It never throws and never says why it failed. */
export async function captureArtifact(input: unknown): Promise<CaptureResult> {
  if (queue.size > MAX_WAITING) return FAILED
  const capture = parseCapture(input)
  if (!capture) return FAILED
  queue.size++
  const drawn = queue.tail.then(() => draw(capture))
  // The next capture waits until this one's session is empty, but its answer does not.
  queue.tail = drawn.then((item) => item.cleaned).finally(() => void queue.size--)
  return (await drawn).result
}

/** The capture an IPC message asks for, or undefined when any part of it is not as it must be. */
export function parseCapture(input: unknown): Capture | undefined {
  if (!isRecord(input) || typeof input.html !== "string" || !isRecord(input.assets)) return undefined
  if (typeof input.width !== "number" || !Number.isFinite(input.width)) return undefined
  if (input.html.length > MAX_HTML_BYTES) return undefined
  const size = Buffer.byteLength(input.html)
  if (size > MAX_HTML_BYTES) return undefined
  const entries = Object.entries(input.assets)
  if (entries.length > MAX_ASSETS) return undefined
  const encoded = entries.flatMap(([path, value]) => {
    if (!isAssetPath(path) || !isRecord(value)) return []
    if (typeof value.mime !== "string" || typeof value.base64 !== "string") return []
    const mime = value.mime.replace(/;.*/s, "").trim().toLowerCase()
    return MIMES.has(mime) ? [{ path, mime, base64: value.base64 }] : []
  })
  if (encoded.length !== entries.length) return undefined
  // Measured before it is decoded, so an oversized message costs no more memory than it already took.
  if (size + encoded.reduce((sum, item) => sum + Buffer.byteLength(item.base64, "base64"), 0) > MAX_BYTES)
    return undefined
  if (!encoded.every((item) => item.base64.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(item.base64)))
    return undefined
  const assets = new Map(
    encoded.map((item) => [item.path, { mime: item.mime, body: Buffer.from(item.base64, "base64") }] as const),
  )
  return { html: input.html, width: clamp(input.width, WIDTH), assets }
}

/** A relative path already in its shortest form: no scheme, leading slash, backslash, empty part, `.` or `..`. */
export function isAssetPath(path: string) {
  if (!path || path.length > MAX_PATH || /^[a-z][a-z0-9+.-]*:|[\\\u0000-\u001f\u007f]/i.test(path)) return false
  return path.split("/").every((part) => part !== "" && part !== "." && part !== "..")
}

/** Whether the page may make this request: itself, once, then its own files and images or fonts written inline. */
export function allowsCaptureRequest(
  details: Pick<OnBeforeRequestListenerDetails, "url" | "method" | "resourceType">,
  started: boolean,
) {
  if (details.method !== "GET") return false
  if (details.resourceType === "mainFrame") return !started && details.url === PAGE
  if (details.url.startsWith("data:")) return INLINE.has(details.resourceType)
  return details.url.startsWith(PAGE) && FILES.has(details.resourceType)
}

/** The page or one of the files it was given; everything else is missing. */
export function serveCapture(capture: Capture, request: Pick<Request, "url" | "method">) {
  const url = URL.canParse(request.url) ? new URL(request.url) : undefined
  const path = url && request.method === "GET" && url.host === "artifact" ? decoded(url.pathname.slice(1)) : undefined
  if (path === "")
    return new Response(capture.html, { headers: { ...HEADERS, "content-type": "text/html; charset=utf-8" } })
  const asset = path === undefined ? undefined : capture.assets.get(path)
  if (!asset) return new Response(null, { status: 404, headers: HEADERS })
  const text = asset.mime.startsWith("text/") || asset.mime === "application/javascript"
  return new Response(new Uint8Array(asset.body), {
    headers: { ...HEADERS, "content-type": text ? `${asset.mime}; charset=utf-8` : asset.mime },
  })
}

async function draw(capture: Capture) {
  const ending = new AbortController()
  // What to take down, the last made first.
  const undo: (() => unknown)[] = []
  // A script that never returns holds only its own renderer, so this still fires.
  const timer = setTimeout(() => ending.abort(), LIMIT_MS)
  const stopped = once(ending.signal, "abort").then(() => FAILED)
  const result = await Promise.race([render(capture, ending, undo).catch(() => FAILED), stopped])
  clearTimeout(timer)
  // A step still under way stops at its next turn, before it makes anything else.
  ending.abort()
  return { result, cleaned: clean(undo.reverse()) }
}

async function render(capture: Capture, ending: AbortController, undo: (() => unknown)[]): Promise<CaptureResult> {
  const step = async <T>(work: Promise<T>) => {
    const value = await work
    ending.signal.throwIfAborted()
    return value
  }
  // Below the window's own clean-up in the list, so the port stays Vector's until nothing is left to connect to it.
  const nowhere = createServer({ pauseOnConnect: true }, (socket) => socket.destroy())
  undo.push(() => nowhere.close())
  nowhere.listen(0, "127.0.0.1")
  await step(once(nowhere, "listening"))
  nowhere.on("error", () => ending.abort())

  const partition = session.fromPartition(`vector-artifact-${randomUUID()}`, { cache: false })
  undo.push(...harden(partition, capture))
  // Before the window exists, so nothing it does is ever sent any other way. `<-loopback>` takes away Chromium's own
  // exception for this computer.
  await step(
    partition.setProxy({
      mode: "fixed_servers",
      proxyRules: `http://127.0.0.1:${(nowhere.address() as AddressInfo).port}`,
      proxyBypassRules: "<-loopback>",
    }),
  )

  const window = hiddenWindow(partition, capture.width)
  const contents = window.webContents
  const watch = setInterval(() => {
    if (!window.isDestroyed() && !withinBounds(contents)) ending.abort()
  }, WATCH_MS)
  undo.push(() => {
    clearInterval(watch)
    if (window.isDestroyed()) return
    // Destroying the window alone can leave its renderer running. The session is this capture's alone, so the renderer
    // is too. Killed rather than crashed: forcefullyCrashRenderer writes a crash report of the page's memory.
    const running = renderers(contents)
    window.destroy()
    running.forEach((pid) => void attempt(() => process.kill(pid, "SIGKILL")))
  })
  confine(contents, () => ending.abort())
  window.once("closed", () => ending.abort())
  contents.on("did-frame-navigate", () => {
    if (renderers(contents).length > 1) ending.abort()
  })
  // A new window is cut to the screen; one resized is not, and the page must be laid out at the width asked for.
  window.setContentSize(capture.width, viewportHeight(capture.width))

  // A window that has loaded nothing has no page the debugging protocol can prepare.
  await step(contents.loadURL("about:blank"))
  contents.debugger.attach("1.3")
  contents.debugger.on("detach", () => ending.abort())
  await step(contents.debugger.sendCommand("Page.enable"))
  await step(contents.debugger.sendCommand("Emulation.setScrollbarsHidden", { hidden: true }))
  await step(contents.debugger.sendCommand("Page.addScriptToEvaluateOnNewDocument", { source: NO_PEER_CONNECTIONS }))

  // loadURL fails when the page tries to leave while it loads, though it stays and finishes; the event does not.
  const loaded = once(contents, "did-finish-load")
  void contents.loadURL(PAGE).catch(() => undefined)
  await step(loaded)
  await step(new Promise((resolve) => setTimeout(resolve, SETTLE_MS)))
  const height = pageHeight(await step(contents.debugger.sendCommand("Page.getLayoutMetrics")))
  window.setContentSize(capture.width, height)
  const image = await step(contents.capturePage({ x: 0, y: 0, width: capture.width, height }))
  if (image.isEmpty()) return FAILED
  // A high-density screen gives more pixels than asked for: up to four times the encoding, which holds this process.
  const size = image.getSize()
  const exact = size.width === capture.width && size.height === height
  const png = (exact ? image : image.resize({ width: capture.width, height })).toDataURL()
  return png.startsWith("data:image/png;base64,") ? { ok: true, png, height } : FAILED
}

/** The height Chromium laid the page out at, as a whole number in bounds. */
export function pageHeight(metrics: unknown) {
  const content = isRecord(metrics) && isRecord(metrics.cssContentSize) ? metrics.cssContentSize.height : undefined
  if (typeof content !== "number" || !Number.isFinite(content)) throw new Error("The page has no layout")
  return clamp(content, HEIGHT)
}

// Shuts the session and serves the page on it. Returns what takes that off again.
function harden(partition: Session, capture: Capture) {
  // Before anything else: making a session starts a spellcheck dictionary download on Windows and Linux.
  partition.setSpellCheckerLanguages([])
  partition.setSpellCheckerEnabled(false)
  partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  partition.setPermissionCheckHandler(() => false)
  partition.setDevicePermissionHandler(() => false)
  partition.on("will-download", (event) => event.preventDefault())
  const page = { started: false }
  const unregister = egressFilter.register(partition, (details, callback) => {
    const allowed = allowsCaptureRequest(details, page.started)
    if (details.resourceType === "mainFrame") page.started = true
    callback({ cancel: !allowed })
  })
  partition.protocol.handle(SCHEME, (request) => serveCapture(capture, request))
  return [
    unregister,
    () => partition.protocol.unhandle(SCHEME),
    () => partition.clearHostResolverCache(),
    () => partition.clearAuthCache(),
    () => partition.clearCache(),
    () => partition.clearStorageData(),
    () => partition.closeAllConnections(),
  ]
}

function hiddenWindow(partition: Session, width: number) {
  return new BrowserWindow({
    show: false,
    focusable: false,
    skipTaskbar: true,
    frame: false,
    useContentSize: true,
    // macOS otherwise cuts a window, hidden or not, to the screen.
    enableLargerThanScreen: true,
    backgroundColor: "#ffffff",
    width,
    height: viewportHeight(width),
    webPreferences: {
      session: partition,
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
      backgroundThrottling: false,
      navigateOnDragDrop: false,
      autoplayPolicy: "document-user-activation-required",
      // showOpenFilePicker, showSaveFilePicker and showDirectoryPicker, in every frame.
      disableBlinkFeatures: "FileSystemAccessLocal",
      additionalArguments: [NO_NAME_PREFETCH],
    },
  })
}

// The processes that run the page and its frames. Electron throws for the frames of a renderer that just died, which
// must not keep the window from being taken down.
function renderers(contents: WebContents) {
  try {
    const frames = contents.mainFrame.framesInSubtree.filter((frame) => !frame.isDestroyed())
    return [...new Set(frames.map((frame) => frame.osProcessId))].filter((pid) => pid > 0)
  } catch {
    return [contents.getOSProcessId()].filter((pid) => pid > 0)
  }
}

// One renderer, holding no more than it may.
function withinBounds(contents: WebContents) {
  const running = renderers(contents)
  if (running.length > 1) return false
  // Electron counts in kilobytes.
  return app
    .getAppMetrics()
    .every((item) => !running.includes(item.pid) || item.memory.workingSetSize * 1024 <= MAX_MEMORY_BYTES)
}

// The screen the page believes it is on until its own height is known: a phone's or a laptop's.
function viewportHeight(width: number) {
  return width < 500 ? 844 : 768
}

// Keeps the page where it is, silent and alone; `fail` ends the capture.
function confine(contents: WebContents, fail: () => void) {
  contents.setAudioMuted(true)
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp")
  contents.setWindowOpenHandler(() => ({ action: "deny" }))
  // Vector's own loadURL emits neither of these, so every one is the page trying to leave.
  contents.on("will-frame-navigate", (event) => event.preventDefault())
  contents.on("will-redirect", (event) => event.preventDefault())
  contents.on("will-attach-webview", (event) => event.preventDefault())
  contents.on("login", (event, _details, _info, callback) => {
    event.preventDefault()
    callback()
  })
  // Without an answer Electron would send the first certificate in the user's store. No certificate is null: Electron does
  // not take an empty call for one.
  contents.on("select-client-certificate", (event, _url, _list, callback) => {
    event.preventDefault()
    ;(callback as (certificate: Electron.Certificate | null) => void)(null)
  })
  contents.on("render-process-gone", fail)
}

// Takes everything down in order, whatever fails on the way. The first is the window, gone before this gives way.
async function clean(undo: readonly (() => unknown)[]) {
  for (const work of undo) await attempt(work)
}

function attempt(work: () => unknown) {
  const limit = new Promise((resolve) => setTimeout(resolve, CLEAN_MS).unref())
  return Promise.race([new Promise((resolve) => resolve(work())).catch(() => undefined), limit])
}

// The file name an address spells, or undefined when its percent signs spell none.
function decoded(path: string) {
  try {
    return decodeURIComponent(path)
  } catch {
    return undefined
  }
}

function clamp(value: number, range: { readonly min: number; readonly max: number }) {
  return Math.min(range.max, Math.max(range.min, Math.ceil(value)))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
