// The browser in a window of its own ("Open in a window"), and the chat card that floats over the page in the full
// view. The page is a native view, which paints over everything the app draws, so the card is a view above it.
import { BrowserWindow, WebContentsView, type IpcMainInvokeEvent, type WebContents } from "electron"
import type { BrowserAgentBounds } from "../preload/types"
import { SURFACE_PREFERENCES, surfaceRoute } from "./app-surface"
import { ownWindow, scaledBounds } from "./browser-agent"
import { createBrowserWindow, getMainWindows, loadSurface } from "./windows"

const windows = new Map<string, BrowserWindow>()
const cards = new Map<BrowserWindow, { view: WebContentsView; route: string }>()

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
  ownWindow(window)
  // A browser window left behind would keep Vector open with no way back to the task.
  const close = () => {
    if (!window.isDestroyed()) window.close()
  }
  opener.once("closed", close)
  window.once("closed", () => {
    if (!opener.isDestroyed()) opener.removeListener("closed", close)
    windows.delete(contextId)
    announce(contextId, false)
  })
  announce(contextId, true)
}

/** Closes a task's browser window, which hands its tabs back. */
export function closeBrowserWindow(contextId: string) {
  windows.get(requireContext(contextId))?.close()
}

export function browserWindows() {
  return [...windows.keys()]
}

/** Shows the chat card over the page at `bounds`, moves it, or, with no bounds, takes it away. */
export function placeChatCard(event: IpcMainInvokeEvent, input: { route: string; bounds?: BrowserAgentBounds }) {
  const window = requireWindow(event)
  if (isChatCard(event.sender)) throw new Error("The chat card cannot place itself.")
  if (!input.bounds) return dropCard(window)
  const route = requireRoute(input.route)
  if (cards.get(window)?.route !== route) dropCard(window)
  const card = cards.get(window) ?? addCard(window, route)
  card.view.setBounds(scaledBounds(event.sender, input.bounds))
}

function addCard(window: BrowserWindow, route: string) {
  const view = new WebContentsView({ webPreferences: SURFACE_PREFERENCES })
  const card = { view, route }
  view.setBorderRadius(12)
  loadSurface(view.webContents, "chat", route)
  window.contentView.addChildView(view)
  if (!cards.has(window)) window.once("closed", () => dropCard(window))
  cards.set(window, card)
  return card
}

function dropCard(window: BrowserWindow) {
  const card = cards.get(window)
  if (!card) return
  cards.delete(window)
  if (!window.isDestroyed()) window.contentView.removeChildView(card.view)
  if (!card.view.webContents.isDestroyed()) card.view.webContents.close()
}

function isChatCard(contents: WebContents) {
  return [...cards.values()].some((card) => card.view.webContents === contents)
}

/**
 * Whether a command to hide or show the window's browser views goes on to them. The card hides with the page while a
 * dialog or a menu of the app lies over both; the card's own dialogs stay inside it and hide nothing.
 */
export function coverViews(event: IpcMainInvokeEvent, visible: boolean) {
  if (isChatCard(event.sender)) return false
  const window = BrowserWindow.fromWebContents(event.sender)
  if (window) cards.get(window)?.view.setVisible(visible)
  return true
}

/** The windows that hear what the agent's browsers are doing: every main window, and the browser's own. */
export function getBrowserWatchers() {
  return [...getMainWindows(), ...windows.values()].filter((window) => !window.isDestroyed())
}
