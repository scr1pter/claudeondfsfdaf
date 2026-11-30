// A window's page, as the queue needs it: its webContents id and the events that end its listener.
type Page = {
  id: number
  on(
    event: "did-start-navigation",
    listener: (details: { isMainFrame: boolean; isSameDocument: boolean }) => void,
  ): unknown
  on(event: "render-process-gone", listener: () => void): unknown
  once(event: "destroyed", listener: () => void): unknown
}

/**
 * The deep links main forwards to the renderer. A page takes the queue once, when it loads
 * (consume-initial-deep-links), and listens for live links from then on. So a link goes live only to a page that is
 * listening and waits in the queue otherwise: a link both sent live and queued would open again on the next reload
 * or new window.
 */
export function createDeepLinkQueue() {
  const pending: string[] = []
  const listening = new Set<number>()
  const watched = new Set<number>()
  return {
    /** Sends `urls` to `win` when its page listens; otherwise keeps them for the next page that loads. */
    emit<W extends { webContents: Page }>(urls: string[], win: W | null, send: (win: W, urls: string[]) => void) {
      if (urls.length === 0) return
      if (win && listening.has(win.webContents.id)) return send(win, urls)
      pending.push(...urls)
    },
    /** A page has loaded and listens from now on: it takes every link that waited. */
    consume(page: Page) {
      listening.add(page.id)
      if (!watched.has(page.id)) {
        watched.add(page.id)
        // A reload, a new document or a crash drops the page's listener until that page consumes again. A webContents
        // keeps its id across reloads, so it is watched once.
        page.on("did-start-navigation", (details) => {
          if (details.isMainFrame && !details.isSameDocument) listening.delete(page.id)
        })
        page.on("render-process-gone", () => listening.delete(page.id))
        page.once("destroyed", () => {
          listening.delete(page.id)
          watched.delete(page.id)
        })
      }
      return pending.splice(0)
    },
  }
}

/** The vector:// links a launch was given. Windows and Linux pass the link that starts Vector this way; macOS sends open-url. */
export function launchDeepLinks(argv: readonly string[], platform: NodeJS.Platform) {
  if (platform === "darwin") return []
  return argv.filter((arg) => arg.startsWith("vector://"))
}
