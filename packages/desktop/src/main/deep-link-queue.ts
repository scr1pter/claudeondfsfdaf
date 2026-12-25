// A window's page, as the queue needs it: its webContents id and the events that end its listener.
type Page = {
  id: number
  on(event: "did-navigate", listener: () => void): unknown
  on(
    event: "did-fail-provisional-load",
    listener: (event: unknown, code: number, description: string, url: string, isMainFrame: boolean) => void,
  ): unknown
  on(event: "render-process-gone", listener: () => void): unknown
  once(event: "destroyed", listener: () => void): unknown
}

/**
 * The deep links main forwards to the renderer. A page takes the queue once, when it loads
 * (consume-initial-deep-links), and listens for live links from then on. So a link goes live only to a page that is
 * listening and waits in the queue otherwise: a link both sent live and queued would open again on the next reload
 * or new window. A page takes a link before it can open it: the app opens links once its layout mounts, which a
 * startup failure prevents. So a link stays unhandled until a page says it handled it (deep-links-handled), and a
 * relaunch passes on the launch's links that are still unhandled.
 */
export function createDeepLinkQueue() {
  const pending: string[] = []
  const unhandled = new Set<string>()
  const listening = new Set<number>()
  const watched = new Set<number>()
  return {
    /** Sends `urls` to `win` when its page listens; otherwise keeps them for the next page that loads. */
    emit<W extends { webContents: Page }>(urls: string[], win: W | null, send: (win: W, urls: string[]) => void) {
      if (urls.length === 0) return
      urls.forEach((url) => unhandled.add(url))
      if (win && listening.has(win.webContents.id)) return send(win, urls)
      pending.push(...urls)
    },
    /** A page has loaded and listens from now on: it takes every link that waited. */
    consume(page: Page) {
      listening.add(page.id)
      if (!watched.has(page.id)) {
        watched.add(page.id)
        // A reload, a new document or a crash drops the page's listener until that page consumes again. A webContents
        // keeps its id across reloads, so it is watched once. Only a main-frame navigation that commits replaces the
        // document: did-navigate, or did-fail-provisional-load for an error page. did-start-navigation also fires for
        // one that will-navigate then cancels, which leaves the page and its listener in place. Electron emits the
        // commit before the new document's first IPC message, so it never undoes that document's consume.
        page.on("did-navigate", () => listening.delete(page.id))
        page.on("did-fail-provisional-load", (_event, _code, _description, _url, isMainFrame) => {
          if (isMainFrame) listening.delete(page.id)
        })
        page.on("render-process-gone", () => listening.delete(page.id))
        page.once("destroyed", () => {
          listening.delete(page.id)
          watched.delete(page.id)
        })
      }
      return pending.splice(0)
    },
    /** A page has handled `urls`, so a relaunch no longer passes them on. */
    handled(urls: readonly string[]) {
      urls.forEach((url) => unhandled.delete(url))
    },
    /** The links forwarded to the renderer that no page has handled yet. */
    unhandled: () => [...unhandled],
  }
}

/**
 * The vector:// links a launch was given: on Windows and Linux the one that starts Vector, and on every system those a
 * Vector that quit passed on (open-again.ts). The link that starts Vector on macOS comes as open-url.
 */
export function launchDeepLinks(argv: readonly string[]) {
  return argv.filter((arg) => arg.startsWith("vector://"))
}

/**
 * app.relaunch's options for a restart that keeps this launch's arguments but not the links a page already handled:
 * by default Electron starts the new instance with the same arguments, so it would open them again. A link in
 * `unhandled` is kept, so one that no page opened (startup failed before the app's layout mounted) opens after the
 * restart. Electron drops every argument once `args` or `execPath` is given, so the others are passed on. `execPath`
 * is an AppImage's file, which runs from a mount that goes away with this process.
 */
export function relaunchOptions(argv: readonly string[], unhandled: readonly string[], execPath?: string) {
  const args = argv.slice(1).filter((arg) => !arg.startsWith("vector://") || unhandled.includes(arg))
  if (execPath) return { execPath, args }
  if (args.length < argv.length - 1) return { args }
  return undefined
}
