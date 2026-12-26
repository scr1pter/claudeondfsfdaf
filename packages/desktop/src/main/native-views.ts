import type { BrowserWindow, WebContentsView } from "electron"

// The native views that show inside Vector's windows: the Browser panel's page (browser-agent.ts), what floats over it
// (browser-window.ts) and the cloud computer's screen (hosted-pane.ts). On macOS a window's vibrancy can wipe such a
// view (Electron issue 41979), so a window has no material while it shows one (window-material.ts). The owners say it
// here before a view shows and after it has gone.

const windows = new Map<WebContentsView, BrowserWindow>()
const listeners = new Set<(window: BrowserWindow) => void>()

/** `window` is about to show this view, or, without a window, nothing shows it any more. */
export function setNativeView(view: WebContentsView, window: BrowserWindow | undefined) {
  const before = windows.get(view)
  if (before === window) return
  if (window) windows.set(view, window)
  if (!window) windows.delete(view)
  const changed = [window, before].filter((item) => item !== undefined)
  changed.forEach((item) => listeners.forEach((listener) => listener(item)))
}

export function hasNativeView(window: BrowserWindow) {
  return [...windows.values()].includes(window)
}

/** Runs in the same turn, so a window is ready for the view before the view shows. */
export function onNativeView(listener: (window: BrowserWindow) => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
