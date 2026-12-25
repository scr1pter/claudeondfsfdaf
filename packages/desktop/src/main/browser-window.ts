// The browser in a window of its own ("Open in a window"), and the chat card that floats over the page in the full
// view. The page is a native view, which paints over everything the app draws, so the card is a view above it.
import { BrowserWindow, WebContentsView, type IpcMainInvokeEvent, type WebContents } from "electron"
import type { BrowserAgentBounds, BrowserStepPill } from "../preload/types"
import { SURFACE_PREFERENCES, surfaceRoute } from "./app-surface"
import { ownWindow, scaledBounds } from "./browser-agent"
import { setNativeView } from "./native-views"
import { createBrowserWindow, getMainWindows, isAppQuitting, loadSurface } from "./windows"

const windows = new Map<string, BrowserWindow>()
const openers = new Map<string, BrowserWindow>()
// Each holds its page itself: Electron's view has none once the page is gone.
const pills = new Map<BrowserWindow, { view: WebContentsView; contents: WebContents }>()
const cards = new Map<BrowserWindow, { view: WebContentsView; contents: WebContents; route: string }>()
/** Windows whose page is under a dialog or a menu of the app, and those watched for a page that starts anew. */
const covered = new WeakSet<BrowserWindow>()
// The windows whose chat card had the keyboard when it was hidden.
const typing = new WeakSet<BrowserWindow>()
const watched = new WeakSet<BrowserWindow>()

function requireContext(id: unknown) {
  if (typeof id === "string" && id.trim() && id.length <= 200) return id.trim()
  throw new Error("The browser window needs an active Vector task.")
}

function requireRoute(route: unknown) {
  const found = surfaceRoute(route)
  if (!found) throw new Error("Vector opens only one of its own sessions here.")
  return found
}

function requireWindow(event: IpcMainInvokeEvent) {
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window) throw new Error("The requesting Vector window is closed.")
  return window
}

const announce = (contextId: string, open: boolean) =>
  getMainWindows().forEach((window) => window.webContents.send("browser-window", { contextId, open }))

/** Opens a task's browser in a window of its own, or brings the one it has forward. Its page asks for the tabs itself. */
export function openBrowserWindow(event: IpcMainInvokeEvent, input: { contextId: string; route: string }) {
  const contextId = requireContext(input.contextId)
  const route = requireRoute(input.route)
  const existing = windows.get(contextId)
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore()
    existing.focus()
    return
  }
  const opener = requireWindow(event)
  const window = createBrowserWindow(route)
  windows.set(contextId, window)
  openers.set(contextId, opener)
  ownWindow(window, () => !opener.isDestroyed() && !isAppQuitting())
  // A browser window left behind would keep Vector open with no way back to the task.
  const close = () => {
    if (!window.isDestroyed()) window.close()
  }
  opener.once("closed", close)
  window.once("closed", () => {
    if (!opener.isDestroyed()) opener.removeListener("closed", close)
    windows.delete(contextId)
    openers.delete(contextId)
    announce(contextId, false)
  })
  announce(contextId, true)
}

/** Closes a task's browser window, which hands its tabs back. */
export function closeBrowserWindow(contextId: string) {
  windows.get(requireContext(contextId))?.close()
}

/**
 * Brings the window with the chat forward. From the browser's own window that is the one it was opened from; from the
 * chat card, the one it floats in. `href` is what a link in the second copy leads to; without one the user wants to
 * answer what the chat asks.
 */
export function showBrowserChat(event: IpcMainInvokeEvent, href?: string) {
  if (href !== undefined && !/^\/(?!\/)/.test(String(href))) throw new Error("Vector opens only its own pages here.")
  const own = [...windows].find(([, window]) => window.webContents === event.sender)?.[0]
  const target = (own ? openers.get(own) : undefined) ?? BrowserWindow.fromWebContents(event.sender)
  if (!target || target.isDestroyed()) return
  if (target.isMinimized()) target.restore()
  target.focus()
  target.webContents.focus()
  target.webContents.send("browser-window-show", { contextId: own, href })
}

export function browserWindows() {
  return [...windows.keys()]
}

/** Shows the chat card over the page at `bounds`, moves it, or, with no bounds, takes it away. */
export function placeChatCard(
  event: IpcMainInvokeEvent,
  input: { route: string; bounds?: BrowserAgentBounds; focus?: boolean },
) {
  const window = requireWindow(event)
  if (isChatCard(event.sender)) throw new Error("The chat card cannot place itself.")
  if (!input.bounds) return dropCard(window)
  const route = requireRoute(input.route)
  if (cards.get(window)?.route !== route) dropCard(window)
  const card = cards.get(window) ?? addCard(window, route)
  card.view.setBounds(scaledBounds(event.sender, input.bounds))
  // Minimized it is a pill, whose ends are round.
  card.view.setBorderRadius(input.bounds.height <= 40 ? 16 : 12)
  if (input.focus) card.contents.focus()
}

/** What floats over a page goes with it: a reloaded page starts beside the chat and knows of neither. */
function watch(window: BrowserWindow) {
  if (watched.has(window)) return
  watched.add(window)
  const drop = () => {
    dropCard(window)
    dropPill(window)
  }
  window.once("closed", drop)
  window.webContents.on("render-process-gone", drop)
  window.webContents.on("did-start-navigation", (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    covered.delete(window)
    drop()
  })
}

// Both come and go, and load again, while the user may be typing in the page under them.
const NO_FOCUS = { focusOnNavigation: false }
const CARD_RELOADS = 3
const CARD_CRASHES_WITHIN = 60_000

function addCard(window: BrowserWindow, route: string) {
  const view = new WebContentsView({ webPreferences: { ...SURFACE_PREFERENCES, ...NO_FOCUS } })
  const contents = view.webContents
  const card = { view, contents, route }
  loadSurface(contents, "chat", route)
  // As when the browser's own window closes: the page stands beside the chat again, where there is one.
  const lost = () => {
    if (cards.get(window) !== card) return
    dropCard(window)
    if (window.isDestroyed()) return
    window.webContents.send("browser-window", { contextId: route.split("/").at(-1), open: false })
  }
  contents.once("destroyed", lost)
  // A crashed page is a blank card over the user's page. It loads again, and one that keeps crashing goes away.
  const crashes = { at: [] as number[] }
  contents.on("render-process-gone", (_event, details) => {
    if (details.reason === "clean-exit" || cards.get(window) !== card) return
    crashes.at = [...crashes.at.filter((at) => Date.now() - at < CARD_CRASHES_WITHIN), Date.now()]
    if (crashes.at.length <= CARD_RELOADS) return contents.reload()
    lost()
  })
  setNativeView(view, window)
  window.contentView.addChildView(view)
  view.setVisible(!covered.has(window))
  watch(window)
  cards.set(window, card)
  return card
}

function dropCard(window: BrowserWindow) {
  const card = cards.get(window)
  if (!card) return
  cards.delete(window)
  if (!window.isDestroyed()) window.contentView.removeChildView(card.view)
  setNativeView(card.view, undefined)
  if (!card.contents.isDestroyed()) card.contents.close()
}

// The words in it come from the page and from Vector, so they are only ever set as text, in a page of its own that has
// no preload and may load nothing.
const PILL = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
div{box-sizing:border-box;height:28px;display:flex;align-items:center;justify-content:center;gap:8px;padding:0 12px;border-radius:14px;background:rgba(23,21,30,.92);border:1px solid rgba(255,255,255,.12);font:12px/16px -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;color:#ecebef;white-space:nowrap;cursor:default;user-select:none}
i{flex:none;width:7px;height:7px;border-radius:50%;background:#a58cf2}[data-tone=waiting] i{border-radius:1.5px;transform:rotate(45deg);background:#e2ab57}[data-tone=paused] i{border-radius:1px;background:#a9a7b0}
b{flex:none;font-weight:400;color:#95929c}span{overflow:hidden;text-overflow:ellipsis}</style><div role="status"><i></i><b></b><span></span></div>`

/** The step Vector is on, over the page's top edge. The page never sees it, and no screenshot of the page shows it. */
export async function placeStepPill(event: IpcMainInvokeEvent, pill?: BrowserStepPill) {
  const window = requireWindow(event)
  if (!pill) return dropPill(window)
  const { view, contents } = pills.get(window) ?? addPill(window)
  view.setBounds(scaledBounds(event.sender, pill.bounds))
  const shown = JSON.stringify({ tone: String(pill.tone), step: String(pill.step), text: String(pill.text) })
  await contents.executeJavaScript(
    `{ const s = ${shown}, d = document.querySelector("div"); d.dataset.tone = s.tone; d.setAttribute("aria-live", s.tone === "driving" ? "off" : "polite"); d.children[1].textContent = s.step; d.children[1].hidden = !s.step; d.children[2].textContent = s.text }`,
  )
}

function addPill(window: BrowserWindow) {
  const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, ...NO_FOCUS } })
  view.setBackgroundColor("#00000000")
  view.setBorderRadius(14)
  const contents = view.webContents
  const added = { view, contents }
  contents.once("destroyed", () => {
    if (pills.get(window) === added) dropPill(window)
  })
  contents.setWindowOpenHandler(() => ({ action: "deny" }))
  void contents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PILL)}`)
  setNativeView(view, window)
  // Under the chat card, over the page.
  window.contentView.addChildView(view)
  const card = cards.get(window)
  if (card) window.contentView.addChildView(card.view)
  view.setVisible(!covered.has(window))
  watch(window)
  pills.set(window, added)
  return added
}

function dropPill(window: BrowserWindow) {
  const pill = pills.get(window)
  if (!pill) return
  pills.delete(window)
  if (!window.isDestroyed()) window.contentView.removeChildView(pill.view)
  setNativeView(pill.view, undefined)
  if (!pill.contents.isDestroyed()) pill.contents.close()
}

/** The chat cards, as windows: what every window is told, a card's page must hear too, and it is none of its own. */
export function getChatCards() {
  return [...cards.values()].map((card) => ({
    isDestroyed: () => card.contents.isDestroyed(),
    webContents: card.contents,
  }))
}

function isChatCard(contents: WebContents) {
  return [...cards.values()].some((card) => card.contents === contents)
}

/**
 * Whether a command to hide or show the window's browser views goes on to them. The card hides with the page while a
 * dialog or a menu of the app lies over both; the card's own dialogs stay inside it and hide nothing.
 */
export function coverViews(event: IpcMainInvokeEvent, visible: boolean) {
  if (isChatCard(event.sender)) return false
  const window = BrowserWindow.fromWebContents(event.sender)
  if (!window) return true
  const card = cards.get(window)
  // Hiding the card takes the keyboard from it: the user who was typing there goes on there.
  if (!visible && !covered.has(window) && card?.contents.isFocused()) typing.add(window)
  if (visible) covered.delete(window)
  else covered.add(window)
  card?.view.setVisible(visible)
  if (visible && typing.delete(window) && window.isFocused()) card?.contents.focus()
  pills.get(window)?.view.setVisible(visible)
  return true
}

/** The windows that hear what the agent's browsers are doing: every main window, and the browser's own. */
export function getBrowserWatchers() {
  return [...getMainWindows(), ...windows.values()].filter((window) => !window.isDestroyed())
}
