import { app, BrowserWindow, WebContentsView, type WebContents } from "electron"
import { egressFilter, type Step } from "./egress-filter"
import {
  liveViewStep,
  liveViewTarget,
  liveViewTitle,
  liveViewWindowOptions,
  type LiveViewTarget,
} from "./hosted-client"
import { createHostedPanes } from "./hosted-pane"
import { write as writeLog } from "./logging"

// The cloud computer's live view window (WP A56): Electron's half of hosted-client.ts. One window per session; asking
// again (another live view link, or control after a take-over) loads the new link in that session's window. The
// window shows only the computer's own viewer page: every request to anywhere else is cancelled before it leaves
// (liveViewStep), new windows and downloads are refused, every permission is denied, and its in-memory session is
// cleared when it closes. Under Vector Local the window's requests are the `cloud-computer` source, which is blocked.
// The Cloud computer pane (hosted-pane.ts) shows the same page beside the chat, under the same rules (hardenLiveView).

const windows = new Map<string, BrowserWindow>()
const owned = new WeakSet<BrowserWindow>()
/** The windows whose page can type on the computer. */
const driving = new WeakSet<BrowserWindow>()

export function openLiveViewWindow(input: LiveViewTarget, parent?: BrowserWindow | null) {
  const target = liveViewTarget(input)
  if (!target) return
  const open = windows.get(target.session)
  if (open && !open.isDestroyed()) {
    if (target.mode === "control") driving.add(open)
    if (target.mode === "view") driving.delete(open)
    // The open window keeps its own origin rule; a link to another computer gets its own window.
    if (URL.parse(open.webContents.getURL())?.origin === target.origin || open.webContents.getURL() === "") {
      open.setTitle(liveViewTitle(target.mode))
      void open.loadURL(target.url).catch(() => undefined)
      if (open.isMinimized()) open.restore()
      open.focus()
      return
    }
    open.close()
  }
  const owner = parent && !parent.isDestroyed() && !owned.has(parent) ? parent : undefined
  const window = new BrowserWindow({
    ...(owner ? { parent: owner } : {}),
    ...liveViewWindowOptions(target.mode, target.session, app.isPackaged),
  })
  owned.add(window)
  if (target.mode === "control") driving.add(window)
  windows.set(target.session, window)
  const view = window.webContents.session
  const unregister = hardenLiveView(window.webContents, target.origin)
  const show = () => {
    if (!window.isDestroyed() && !window.isVisible()) window.show()
  }
  window.once("ready-to-show", show)
  setTimeout(show, 3_000)
  window.once("closed", () => {
    unregister()
    if (windows.get(target.session) === window) windows.delete(target.session)
    void view.clearStorageData().catch(() => undefined)
  })
  void window.loadURL(target.url).catch(() => undefined)
}

/** Closes the run's window if it can type on the computer. A window that only watches stays. Whether one was closed. */
export function endLiveViewControl(run: unknown) {
  const window = typeof run === "string" ? windows.get(run) : undefined
  if (!window || window.isDestroyed() || !driving.has(window)) return false
  // Its page cannot hold this up, as it could a `close()`.
  window.destroy()
  return true
}

/**
 * The rules for a page that shows the computer's screen, in its window or in the pane: it stays on the viewer's own
 * origin, and gets no permission, new window, download or title of its own. `contents` must have a session no other
 * page uses. Returns what takes the origin rule off that session again, for when the page is gone; the rest stays.
 */
export function hardenLiveView(contents: WebContents, origin: string) {
  const view = contents.session
  const keep = (url: string) => {
    const allowed = liveViewStep(url, origin) === "load"
    if (!allowed) writeLog("hosted", "kept a request out of the live view window", { origin: URL.parse(url)?.origin }, "warn")
    return allowed
  }
  view.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  view.setPermissionCheckHandler(() => false)
  const unregister = egressFilter.register(view, liveViewRequests(origin), { kind: "cloud-computer" })
  contents.on("will-navigate", (event) => {
    if (!keep(event.url)) event.preventDefault()
  })
  contents.on("will-redirect", (event) => {
    if (!keep(event.url)) event.preventDefault()
  })
  contents.on("will-frame-navigate", (event) => {
    if (!keep(event.url)) event.preventDefault()
  })
  contents.setWindowOpenHandler(() => ({ action: "deny" }))
  // One listener for the session, whose later pages (the pane's next link) come here again.
  view.removeListener("will-download", refuse)
  view.on("will-download", refuse)
  // The window's title stays Vector's, so it always says whose computer this is.
  contents.on("page-title-updated", refuse)
  return unregister
}

function refuse(event: { preventDefault(): void }) {
  event.preventDefault()
}

/** The Cloud computer pane's screens on Electron. */
export function hostedPanes() {
  return createHostedPanes({
    packaged: app.isPackaged,
    create: (webPreferences) => new WebContentsView({ webPreferences }),
    register: hardenLiveView,
    changed: (owner, state) => owner.send("hosted-pane-changed", state),
  })
}

/** The window's step on its session's requests: the viewer's own origin only (its page, script and socket). */
export function liveViewRequests(origin: string): Step {
  return (details, callback) => callback(liveViewStep(details.url, origin) === "load" ? {} : { cancel: true })
}
