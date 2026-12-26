// A second copy of the app that shows one part of a session: the browser in a window of its own, or the chat as a card
// over the page. It is Vector's own renderer with Vector's own preload, so it is loaded and guarded as a main window is.
import { join, dirname } from "node:path"
import { fileURLToPath } from "node:url"

export type Surface = "browser" | "chat"

const root = dirname(fileURLToPath(import.meta.url))
export const SURFACE_PREFERENCES = {
  preload: join(root, "../preload/index.js"),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
} as const

/** The app's own path to one session, with a server or a folder before it. Nothing else opens as a surface. */
export function surfaceRoute(route: unknown) {
  return typeof route === "string" && /^\/(?:server\/)?[A-Za-z0-9_%.-]{1,8192}\/session\/[A-Za-z0-9_-]{1,128}$/.test(route)
    ? route
    : undefined
}

export function surfacePage(surface: Surface, route: string) {
  return `index.html?${new URLSearchParams({ surface, route })}`
}
