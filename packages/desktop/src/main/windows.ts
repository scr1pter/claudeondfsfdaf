import windowState from "electron-window-state"
import { signatureByDefault, signatureZoom } from "@vectordevai/app/signature-default"
import { resolveThemeVariant } from "@vectordevai/ui/theme/resolve"
import type { DesktopTheme } from "@vectordevai/ui/theme/types"
import vectorModernThemeJson from "../../../ui/src/theme/themes/vector-modern.json"
import { randomUUID } from "node:crypto"
import { rmSync } from "node:fs"
import {
  app,
  BrowserWindow,
  dialog,
  net,
  nativeImage,
  nativeTheme,
  protocol,
  screen,
  type Session,
  type WebContents,
} from "electron"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { TitlebarTheme } from "../preload/types"
import { APP_NAMES } from "../shared/app-names"
import { CHANNEL } from "./constants"
import { exportDebugLogs, write as writeLog } from "./logging"
import { loggedAddress } from "./security-redaction"
import { getStore, removeStoreFile } from "./store"
import { ALONGSIDE_KEY, PINCH_ZOOM_ENABLED_KEY, WINDOW_DESIGN_KEY, WINDOW_IDS_KEY } from "./store-keys"
import { readAlongside, reopenedBounds, type AlongsideStore } from "./alongside"
import { createUnresponsiveSampler } from "./unresponsive"
import { createWindowMaterials, readDesign } from "./window-material"
import { openingBounds, openingSize } from "./window-size"
import { createWindowRegistry } from "./window-registry"
import { allowsRendererPermission, allowsRendererPermissionRequest } from "./renderer-permissions"
import { isComputerOverlay, shouldEmitWindowAllClosed } from "./computer-overlay-registry"
import { SURFACE_PREFERENCES, surfacePage, type Surface } from "./app-surface"

const root = dirname(fileURLToPath(import.meta.url))
const rendererRoot = join(root, "../renderer")
const rendererProtocol = "oc"
const rendererHost = "renderer"
const vectorModernTheme = vectorModernThemeJson as DesktopTheme
const vectorModernBackground = {
  light: resolveThemeVariant(vectorModernTheme.light, false)["background-base"],
  dark: resolveThemeVariant(vectorModernTheme.dark, true)["background-base"],
}
const documentPolicyHeader = "Document-Policy"
const jsCallStacksDocumentPolicy = "include-js-call-stacks-in-crash-reports"

protocol.registerSchemesAsPrivileged([
  {
    scheme: rendererProtocol,
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
    },
  },
  // The hidden window that draws an HTML file (artifact-capture.ts), which handles it on its own session only.
  { scheme: "vector-artifact", privileges: { standard: true, corsEnabled: true } },
])

let backgroundColor: string | undefined
// index.ts replaces this before any window opens. Without its deep link queue there is no telling whether a page
// handled the launch's vector:// links, so this keeps Electron's default: the same command line, links included.
let relaunchHandler = () => {
  setAppQuitting()
  app.relaunch()
  app.exit(0)
}
/** Main windows on Windows: the only ones made with a title bar overlay. */
const overlaid = new WeakSet<BrowserWindow>()
const titlebarThemes = new WeakMap<BrowserWindow, Partial<TitlebarTheme>>()
const pinchZoomEnabled = new WeakMap<BrowserWindow, boolean>()
const windowIDs = new WeakMap<BrowserWindow, string>()
// The app's second copies (app-surface.ts), by web contents. They are Vector's own pages, but no main window.
const surfaces = new Set<number>()
const permissionSessions = new WeakSet<Session>()
const registry = createWindowRegistry<BrowserWindow>({
  read: () => getStore().get(WINDOW_IDS_KEY),
  write: (ids) => getStore().set(WINDOW_IDS_KEY, ids),
  cleanup: (id) => {
    rmSync(join(app.getPath("userData"), windowStateFile(id)), { force: true })
    removeStoreFile(windowDataFile(id))
  },
})
const materials = createWindowMaterials({
  system: () => ({
    reducedTransparency: nativeTheme.prefersReducedTransparency,
    highContrast: nativeTheme.shouldUseHighContrastColors,
    // Windows alone has forced colours; elsewhere Electron does not say.
    forcedColors: process.platform === "win32" ? nativeTheme.inForcedColorsMode : false,
  }),
  dark: (win) => (win && titlebarThemes.get(win)?.mode) !== "light",
  background: () => backgroundColor ?? defaultBackgroundColor(),
  updateTitlebar: (win) => updateTitlebar(win),
  signatureByDefault,
  read: () => getStore().get(WINDOW_DESIGN_KEY),
  write: (design) => (design ? getStore().set(WINDOW_DESIGN_KEY, design) : getStore().delete(WINDOW_DESIGN_KEY)),
})
const titlebarHeight = 40
const signatureTitlebarHeight = 44
const maxZoomLevel = 10
const minZoomLevel = 0.2

export function setRelaunchHandler(handler: () => void) {
  relaunchHandler = handler
}

const leaving = { now: false, told: () => {} }
export const isAppQuitting = () => leaving.now

export function setAppQuitting(quitting = true) {
  leaving.now = quitting
  registry.setQuitting(quitting)
  if (quitting) leaving.told()
}

/** Called each time the app starts to leave, for whatever reason. */
export function setLeavingHandler(handler: () => void) {
  leaving.told = handler
}

export function setBackgroundColor(color: string) {
  backgroundColor = color
  BrowserWindow.getAllWindows()
    .filter((win) => !isComputerOverlay(win))
    .forEach((win) => win.setBackgroundColor(materials.background(win) ?? color))
}

/** What a main window's own page says of its design; anyone else, and anything unreadable, is ignored. */
export function setWindowDesign(contents: WebContents, value: unknown) {
  const design = readDesign(value)
  const win = getMainWindows().find((item) => item.webContents.id === contents.id)
  if (!design || !win) return
  materials.set(win, design)
  designed.told(design.signature)
}

const designed = { told: (_signature: boolean) => {} }

/** Whether the next window opens in the new design: what a page last said, or the build's default. */
export const opensInSignature = () => materials.opening().design.signature

/** Called each time a main window's page has said which design it is in. */
export function setDesignHandler(handler: (signature: boolean) => void) {
  designed.told = handler
}

/** The system says when its look changes; a window that gets focus asks again, since not every change is said. */
export function watchSystemLook() {
  nativeTheme.on("updated", materials.refreshAll)
}

export function getBackgroundColor(): string | undefined {
  return backgroundColor
}

function iconsDir() {
  return app.isPackaged ? join(process.resourcesPath, "icons") : join(root, "../../resources/icons")
}

function iconPath() {
  const ext = process.platform === "win32" ? "ico" : "png"
  return join(iconsDir(), `icon.${ext}`)
}

function tone() {
  return nativeTheme.shouldUseDarkColors ? "dark" : "light"
}

function defaultBackgroundColor() {
  return vectorModernBackground[tone()]
}

function overlay(theme: Partial<TitlebarTheme> = {}, zoom = 1, signature = false) {
  const mode = theme.mode ?? tone()
  if (signature)
    return {
      color: "#00000000",
      symbolColor: mode === "dark" ? "#ECEBEF" : "#1C1B21",
      // As high as the header they stand in at every size, so they never cover the row below it.
      height: Math.round(signatureTitlebarHeight * zoom),
    }
  return {
    color: "#00000000",
    symbolColor: mode === "dark" ? "white" : "black",
    height: Math.max(titlebarHeight, Math.round(titlebarHeight * zoom)),
  }
}

export function setTitlebar(win: BrowserWindow, theme: Partial<TitlebarTheme> = {}) {
  titlebarThemes.set(win, theme)
  updateTitlebar(win)
  materials.refresh(win)
}

export function updateTitlebar(win: BrowserWindow) {
  // Windows throws for a window made without an overlay, as the browser's own window is.
  if (process.platform !== "win32" || !overlaid.has(win)) return
  win.setTitleBarOverlay(overlay(titlebarThemes.get(win), win.webContents.getZoomFactor(), materials.signature(win)))
}

export function setPinchZoomEnabled(enabled: boolean) {
  getStore().set(PINCH_ZOOM_ENABLED_KEY, enabled)
  for (const win of BrowserWindow.getAllWindows()) {
    if (isComputerOverlay(win)) continue
    pinchZoomEnabled.set(win, enabled)
    win.webContents.send("pinch-zoom-enabled-changed", enabled)
    if (!enabled && win.webContents.getZoomFactor() !== (uiScale ?? 1)) win.webContents.setZoomFactor(uiScale ?? 1)
    updateZoom(win)
  }
}

export function getPinchZoomEnabled() {
  return getStore().get(PINCH_ZOOM_ENABLED_KEY) === true
}

/** The size a main window had before it was set beside another app; see alongside.ts. */
export const alongsideStore: AlongsideStore = {
  read: (id) => readAlongside(getStore().get(`${ALONGSIDE_KEY}.${id}`)),
  write: (id, value) =>
    value ? getStore().set(`${ALONGSIDE_KEY}.${id}`, value) : getStore().delete(`${ALONGSIDE_KEY}.${id}`),
}

export function getWindowID(win: BrowserWindow) {
  return windowIDs.get(win)
}

export function getLastFocusedWindow() {
  const focused = BrowserWindow.getFocusedWindow()
  // The browser's own window takes no menu command and no vector:// link: the main window behind it does.
  if (focused && !isComputerOverlay(focused) && !surfaces.has(focused.webContents.id)) return focused
  const win = registry.lastFocused()
  if (!win || win.isDestroyed()) return null
  return win
}

/** The main window a Dock click, a second launch or the tray shows; null when none is open. */
export function getMainWindow() {
  const win = registry.pick(BrowserWindow.getFocusedWindow())
  if (!win || win.isDestroyed()) return null
  return win
}

/** Every open main window: never a helper window, such as the research browsers' hidden host. */
export function getMainWindows() {
  return registry.all().filter((win) => !win.isDestroyed())
}

/** How many main windows are open: helper windows, such as the research browsers' hidden host, do not count. */
export function getMainWindowCount() {
  return registry.count()
}

export function restoreMainWindows() {
  // macOS emits "activate" for a Dock click while Vector is still starting,
  // before "ready". A window created then throws (electron-window-state reads
  // the screen module), so startup's own restore opens the windows instead.
  if (!app.isReady()) return []
  // A restore that runs while main windows already exist (a Dock click during
  // the engine wait, then startup's restore) must not open a second set.
  const open = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed() && windowIDs.has(win))
  if (open.length) return open
  // Vector started again, or its tray pressed, while it quits: a window would open only to vanish.
  if (leaving.now) return []
  const ids = registry.persisted()
  return (ids.length ? ids : [randomUUID()]).map((id) => createMainWindow(id))
}

export function setDockIcon() {
  // Packaged macOS apps already get the correctly padded icon from icon.icns.
  // Replacing it at runtime with a full-canvas PNG makes the running Dock icon
  // visibly larger than every neighboring app.
  if (process.platform !== "darwin" || app.isPackaged) return
  const icon = nativeImage.createFromPath(join(iconsDir(), "dock.png"))
  if (!icon.isEmpty()) app.dock?.setIcon(icon)
}

export function createMainWindow(id: string = randomUUID()) {
  const primary = screen.getPrimaryDisplay().workArea
  const size = openingSize(primary)
  const state = windowState({
    file: windowStateFile(id),
    defaultWidth: size.width,
    defaultHeight: size.height,
  })

  const before = reopenedBounds(
    id,
    { x: state.x, y: state.y, width: state.width, height: state.height },
    alongsideStore,
  )
  const bounds = openingBounds(before ?? state, primary, (saved) => screen.getDisplayMatching(saved).workArea)
  const mode = tone()
  const look = materials.opening()
  const win = new BrowserWindow({
    ...look.options,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    show: false,
    autoHideMenuBar: true,
    title: APP_NAMES[CHANNEL],
    icon: iconPath(),
    ...(process.platform === "darwin" ? { titleBarStyle: "hidden" as const } : {}),
    ...(process.platform === "win32"
      ? {
          frame: false,
          titleBarStyle: "hidden" as const,
          titleBarOverlay: overlay({ mode }, 1, look.design.signature),
        }
      : {}),
    webPreferences: {
      preload: join(root, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  if (process.platform === "win32") overlaid.add(win)
  keepTitle(win)
  allowRendererPermissions(win)
  wireWindowRecovery(win, id)
  keepOnRenderer(win.webContents)

  win.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    const { responseHeaders = {} } = details
    addRendererHeaders(details.url, responseHeaders)
    callback({ responseHeaders })
  })

  state.manage(win)
  // The saved state still holds the docked size until the next close, which a crash would skip. It takes sizes from a
  // normal window only: one that opened maximized or full screen keeps the record for the next launch.
  if (before && win.isNormal() && !win.isFullScreen()) {
    state.saveState(win)
    alongsideStore.write(id, undefined)
  }
  registerWindow(win, id)
  // Before the timer below: a page that is still silent when the window shows by itself must not leave it see-through.
  materials.follow(win, look)
  wireZoom(win)

  const showWindow = () => {
    if (win.isDestroyed()) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.moveTop()
    win.focus()
  }
  win.once("ready-to-show", showWindow)
  win.webContents.once("did-finish-load", showWindow)
  const showFallback = setTimeout(showWindow, 5_000)
  showFallback.unref()
  win.once("closed", () => clearTimeout(showFallback))

  loadWindow(win, "index.html")

  return win
}

/** A window of its own for one task's browser. It is not a main window: it is never restored and keeps Vector open for nothing. */
export function createBrowserWindow(route: string) {
  const win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 420,
    minHeight: 320,
    show: false,
    autoHideMenuBar: true,
    title: APP_NAMES[CHANNEL],
    icon: iconPath(),
    backgroundColor: backgroundColor ?? defaultBackgroundColor(),
    webPreferences: SURFACE_PREFERENCES,
  })
  keepTitle(win)
  wireWindowRecovery(win, "browser")
  wireZoom(win)
  win.once("ready-to-show", () => win.show())
  // It closes after the main window it was opened from, so it can be the last one.
  win.once("closed", () => lastWindow(win))
  loadSurface(win.webContents, "browser", route)
  return win
}

/** The page is called "Vector" in every build, so it may not rename the window: Vector Beta runs beside Vector. */
function keepTitle(win: BrowserWindow) {
  win.on("page-title-updated", (event) => event.preventDefault())
}

/** Loads a second copy of the app that shows one part of one session, guarded as a main window's page is. */
export function loadSurface(contents: WebContents, surface: Surface, route: string) {
  const id = contents.id
  surfaces.add(id)
  contents.once("destroyed", () => surfaces.delete(id))
  keepOnRenderer(contents)
  void contents.loadURL(rendererPage(surfacePage(surface, route)))
}

function keepOnRenderer(contents: WebContents) {
  contents.setWindowOpenHandler(() => ({ action: "deny" }))
  contents.on("will-navigate", (event, url) => {
    if (isTrustedRendererUrl(url)) return
    event.preventDefault()
    writeLog("window", "blocked renderer navigation", { url: loggedAddress(url) }, "warn")
  })
}

function registerWindow(win: BrowserWindow, id: string) {
  windowIDs.set(win, id)
  registry.register(id, win)

  win.on("focus", () => registry.focused(id))
  // Windows never emits before-quit on OS shutdown/logoff, but each window
  // gets session-end before it closes; flag the quit so ids stay persisted.
  win.on("session-end", () => setAppQuitting())
  win.on("close", () => {
    writeLog("window", "main window closing", { id })
  })
  win.on("closed", () => {
    writeLog("window", "main window closed", { id })
    registry.closed(id)
    lastWindow(win)
  })
}

// Electron sends window-all-closed only once no window at all is left. A hidden helper window (the research browsers'
// host, a cloud browser check) must not keep Vector open behind the user's back, so the last window the user sees
// closing with only hidden windows left counts as every window closed.
function lastWindow(win: BrowserWindow) {
  const other = BrowserWindow.getAllWindows().filter((item) => item !== win && !item.isDestroyed())
  if (shouldEmitWindowAllClosed(registry.count(), other)) app.emit("window-all-closed")
}

function windowStateFile(id: string) {
  return `window-state-${id.replace(/[^a-zA-Z0-9._-]/g, "-")}.json`
}

// Mirrors windowStorage() in packages/app/src/utils/persist.ts, which names
// the per-window renderer store this window persists its tabs into.
function windowDataFile(id: string) {
  return `vector.window.${id.replace(/[^a-zA-Z0-9._-]/g, "-")}.dat`
}

export function registerRendererProtocol() {
  if (protocol.isProtocolHandled(rendererProtocol)) return

  protocol.handle(rendererProtocol, async (request) => {
    const url = new URL(request.url)
    if (url.host !== rendererHost) {
      writeLog("protocol", "rejected host", { url: request.url }, "warn")
      return new Response("Not found", { status: 404 })
    }

    const file = resolve(rendererRoot, `.${decodeURIComponent(url.pathname)}`)
    const rel = relative(rendererRoot, file)
    if (rel.startsWith("..") || isAbsolute(rel)) {
      writeLog("protocol", "rejected path", { url: request.url, file }, "warn")
      return new Response("Not found", { status: 404 })
    }

    try {
      const response = await net.fetch(pathToFileURL(file).toString())
      if (response.status >= 400) {
        writeLog(
          "protocol",
          "fetch failed",
          {
            url: request.url,
            file,
            status: response.status,
            statusText: response.statusText,
          },
          "error",
        )
      }
      return addDocumentPolicy(response, file)
    } catch (error) {
      writeLog("protocol", "fetch error", { url: request.url, file, error }, "error")
      return new Response("Not found", { status: 404 })
    }
  })
}

function loadWindow(win: BrowserWindow, html: string) {
  void win.loadURL(rendererPage(html))
}

function rendererPage(html: string) {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) return new URL(html, devUrl).toString()
  return `${rendererProtocol}://${rendererHost}/${html}`
}

function wireWindowRecovery(win: BrowserWindow, name: string) {
  let showing = false
  const sampler = createUnresponsiveSampler(win, name)
  const currentURL = () => {
    if (win.isDestroyed()) return "<destroyed>"
    const contents = win.webContents
    if (contents.isDestroyed()) return "<destroyed>"
    return loggedAddress(contents.getURL())
  }

  const handle = async (button: string | undefined, wait: boolean) => {
    if (button === "Export Logs") {
      const sampling = sampler.stopAndFlush()
      await exportDebugLogs().catch((error) => writeLog("main", "failed to export debug logs", { error }, "error"))
      if (wait && sampling) sampler.start()
      return true
    }
    if (button === "Relaunch") {
      sampler.stopAndFlush()
      relaunchHandler()
      return false
    }
    if (button === "Quit") {
      sampler.stopAndFlush()
      app.quit()
    }
    return false
  }

  const show = async (message: string, detail: string, wait: boolean) => {
    if (showing || win.isDestroyed()) return
    showing = true
    try {
      while (!win.isDestroyed()) {
        const buttons = wait ? ["Relaunch", "Export Logs", "Keep Waiting"] : ["Relaunch", "Export Logs", "Quit"]
        const result = await dialog.showMessageBox(win, {
          type: "warning",
          buttons,
          defaultId: 0,
          cancelId: 2,
          message,
          detail,
        })
        if (await handle(buttons[result.response], wait)) continue
        return
      }
    } finally {
      showing = false
    }
  }

  const failed = (
    event: string,
    errorCode: number,
    errorDescription: string,
    validatedURL: string,
    isMainFrame: boolean,
  ) => {
    writeLog(
      "window",
      "renderer load failed",
      {
        window: name,
        event,
        errorCode,
        errorDescription,
        validatedURL: loggedAddress(validatedURL),
        currentURL: currentURL(),
        isMainFrame,
      },
      "error",
    )

    if (!isMainFrame || errorCode === -3) return
    void show(
      "Vector failed to load",
      [`Window: ${name}`, `URL: ${validatedURL}`, `Error: ${errorCode} ${errorDescription}`].join("\n"),
      false,
    )
  }

  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    failed("did-fail-load", errorCode, errorDescription, validatedURL, isMainFrame)
  })
  win.webContents.on("did-fail-provisional-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    failed("did-fail-provisional-load", errorCode, errorDescription, validatedURL, isMainFrame)
  })
  win.webContents.on("render-process-gone", (_event, details) => {
    sampler.stopAndFlush()
    writeLog("window", "renderer process gone", { window: name, currentURL: currentURL(), details }, "error")
    void show(
      "Vector window terminated unexpectedly",
      [`Window: ${name}`, `Reason: ${details.reason}`, `Code: ${details.exitCode ?? "<unknown>"}`].join("\n"),
      false,
    )
  })
  win.on("unresponsive", () => {
    writeLog("window", "renderer unresponsive", { window: name, currentURL: currentURL() }, "error")
    sampler.start()
  })
  win.on("responsive", () => {
    writeLog("window", "renderer responsive", { window: name, currentURL: currentURL() }, "error")
    sampler.stopAndFlush()
  })
  win.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    if (message.toLowerCase().includes("terminal") || sourceId.toLowerCase().includes("terminal")) {
      writeLog("pty", "console", { window: name, level, message, line, sourceId })
    }
  })
  win.webContents.on("preload-error", (_event, preloadPath, error) => {
    writeLog("preload", "preload error", { window: name, preloadPath, error }, "error")
  })
}

function addDocumentPolicy(response: Response, file: string) {
  if (!file.toLowerCase().endsWith(".html")) return response
  const headers = new Headers(response.headers)
  headers.set(documentPolicyHeader, jsCallStacksDocumentPolicy)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

function allowRendererPermissions(win: BrowserWindow) {
  // Every main window shares the default session, and a session keeps one handler of each kind. Install them once
  // and accept any open main window: a handler per window would leave only the newest window with permissions.
  const session = win.webContents.session
  if (permissionSessions.has(session)) return
  permissionSessions.add(session)

  session.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(
      allowsRendererPermissionRequest(permission, "mediaTypes" in details ? details.mediaTypes : undefined) &&
        isTrustedRendererUrl(details.requestingUrl) &&
        isMainWebContents(webContents.id),
    )
  })
  session.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    if (!allowsRendererPermission(permission, details.mediaType)) return false
    if (webContents && !isMainWebContents(webContents.id)) return false
    return isTrustedRendererUrl(details.requestingUrl) || isTrustedRendererUrl(requestingOrigin)
  })
}

function isMainWebContents(id: number) {
  return surfaces.has(id) || getMainWindows().some((win) => win.webContents.id === id)
}

export function isTrustedRendererUrl(value?: string) {
  return isRendererUrl(value)
}

function addRendererHeaders(value: string, headers: Record<string, any>) {
  if (isRendererUrl(value) || isLoopbackUrl(value)) {
    upsertKeyValue(headers, "Access-Control-Allow-Origin", ["*"])
    upsertKeyValue(headers, "Access-Control-Allow-Headers", ["*"])
  }
  if (isRendererUrl(value, true)) upsertKeyValue(headers, documentPolicyHeader, [jsCallStacksDocumentPolicy])
}

function isLoopbackUrl(value?: string) {
  if (!value || !URL.canParse(value)) return false
  const host = new URL(value).hostname.toLowerCase()
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]"
}

function isRendererUrl(value?: string, html = false) {
  if (!value || !URL.canParse(value)) return false
  const url = new URL(value)
  if (html && !url.pathname.endsWith(".html")) return false
  if (url.protocol === `${rendererProtocol}:` && url.host === rendererHost) return true
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (!devUrl || !URL.canParse(devUrl)) return false
  return url.origin === new URL(devUrl).origin
}

// The new design's UI scaling is the windows' own zoom, and its page says so: this is what a reset goes back to. Chromium
// keeps one zoom for all windows of Vector's address, so a window that opens must not put the others back to 100 %.
// Undefined in today's design, whose zoom lasts until the next reset.
let uiScale: number | undefined

/** The page asked for this zoom. `scale`: it is the person's UI scaling, not a zoom for now. */
export function setPageZoom(win: BrowserWindow | null, contents: WebContents, factor: number, scale: boolean) {
  const zoom = clampZoom(Number.isFinite(factor) ? factor : 1, scale)
  const shared = scale || uiScale !== undefined
  uiScale = scale ? zoom : undefined
  contents.setZoomFactor(zoom)
  if (shared) return BrowserWindow.getAllWindows().forEach(updateTitlebar)
  if (win) updateTitlebar(win)
}

/** What "Actual Size" goes back to. */
export const normalZoom = () => (uiScale === undefined ? 1 : signatureZoom)

function wireZoom(win: BrowserWindow) {
  pinchZoomEnabled.set(win, getPinchZoomEnabled())
  // Before its page has said what the person's scale is, the window has the design's normal size.
  win.webContents.setZoomFactor(uiScale ?? (materials.signature(win) ? signatureZoom : 1))
  win.webContents.on("zoom-changed", (event, zoomDirection) => {
    event.preventDefault()
    if (pinchZoomEnabled.get(win)) {
      const zoom = clampZoom(
        win.webContents.getZoomFactor() + (zoomDirection === "in" ? 0.2 : -0.2),
        uiScale !== undefined,
      )
      if (uiScale !== undefined) uiScale = zoom
      win.webContents.setZoomFactor(zoom)
      updateZoom(win)
      return
    }
    if (win.webContents.getZoomFactor() !== (uiScale ?? 1)) win.webContents.setZoomFactor(uiScale ?? 1)
    updateZoom(win)
  })
}

function clampZoom(value: number, scale: boolean) {
  // As the page's own limits (renderer/webview-zoom.ts).
  if (scale) return Math.min(Math.max(value, 0.5), 2)
  return Math.min(Math.max(value, minZoomLevel), maxZoomLevel)
}

function updateZoom(win: BrowserWindow) {
  updateTitlebar(win)
  win.webContents.send("zoom-factor-changed", win.webContents.getZoomFactor())
}

function upsertKeyValue(obj: Record<string, any>, keyToChange: string, value: any) {
  const keyToChangeLower = keyToChange.toLowerCase()
  for (const key of Object.keys(obj)) {
    if (key.toLowerCase() === keyToChangeLower) {
      // Reassign old key
      obj[key] = value
      // Done
      return
    }
  }
  // Insert at end instead
  obj[keyToChange] = value
}
