import { describe, expect, test } from "bun:test"
import { createDeepLinkQueue, launchDeepLinks } from "./deep-link-queue"

// A window and its page: the webContents id, and the navigation, crash and destroyed events the queue watches.
function page(id: number) {
  const listeners = new Map<string, ((details?: { isMainFrame: boolean; isSameDocument: boolean }) => void)[]>()
  const add = (event: string, listener: (details: never) => void) =>
    listeners.set(event, [...(listeners.get(event) ?? []), listener])
  const fire = (event: string, details?: { isMainFrame: boolean; isSameDocument: boolean }) =>
    (listeners.get(event) ?? []).forEach((fn) => fn(details))
  const contents = {
    id,
    on: add,
    once: add,
    navigate: (details: { isMainFrame: boolean; isSameDocument: boolean }) => fire("did-start-navigation", details),
    crash: () => fire("render-process-gone"),
    destroy: () => fire("destroyed"),
  }
  return { webContents: contents, ...contents }
}
const send = (sent: string[][]) => (_win: unknown, urls: string[]) => sent.push(urls)

describe("deep link queue", () => {
  test("a link sent live to a listening page is not handed out again on reload or to a new window", () => {
    const queue = createDeepLinkQueue()
    const first = page(1)
    const sent: string[][] = []
    expect(queue.consume(first)).toEqual([])

    queue.emit(["vector://open-project?directory=/work"], first, send(sent))
    expect(sent).toEqual([["vector://open-project?directory=/work"]])

    // View > Reload: the same page consumes again; File > New Window: another page consumes.
    first.navigate({ isMainFrame: true, isSameDocument: false })
    expect(queue.consume(first)).toEqual([])
    expect(queue.consume(page(2))).toEqual([])
  })

  test("a link waits for the next page that loads when no page is listening", () => {
    const queue = createDeepLinkQueue()
    const sent: string[][] = []
    queue.emit(["vector://new-session?directory=/work"], null, send(sent))

    const loading = page(1)
    // A window that exists but has not consumed yet has no listener, so nothing is sent to it.
    queue.emit(["vector://open-project?directory=/other"], loading, send(sent))
    expect(sent).toEqual([])
    expect(queue.consume(loading)).toEqual([
      "vector://new-session?directory=/work",
      "vector://open-project?directory=/other",
    ])
    expect(queue.consume(page(2))).toEqual([])
  })

  test("a page that reloads, crashes or is destroyed stops listening until it consumes again", () => {
    const queue = createDeepLinkQueue()
    const win = page(1)
    const sent: string[][] = []
    queue.consume(win)

    // In-page and subframe navigations keep the listener.
    win.navigate({ isMainFrame: true, isSameDocument: true })
    win.navigate({ isMainFrame: false, isSameDocument: false })
    queue.emit(["vector://open-project?directory=/a"], win, send(sent))
    expect(sent).toEqual([["vector://open-project?directory=/a"]])

    win.navigate({ isMainFrame: true, isSameDocument: false })
    queue.emit(["vector://open-project?directory=/b"], win, send(sent))
    expect(sent).toHaveLength(1)
    expect(queue.consume(win)).toEqual(["vector://open-project?directory=/b"])

    win.crash()
    queue.emit(["vector://open-project?directory=/c"], win, send(sent))
    expect(sent).toHaveLength(1)
    expect(queue.consume(win)).toEqual(["vector://open-project?directory=/c"])

    win.destroy()
    queue.emit(["vector://open-project?directory=/d"], win, send(sent))
    expect(sent).toHaveLength(1)
    expect(queue.consume(page(2))).toEqual(["vector://open-project?directory=/d"])
  })

  test("Windows and Linux pass the link that launches Vector in its arguments; macOS uses open-url", () => {
    const argv = ["C:\\Program Files\\Vector\\Vector.exe", "--", "vector://open-project?directory=C:%5Cwork"]
    expect(launchDeepLinks(argv, "win32")).toEqual(["vector://open-project?directory=C:%5Cwork"])
    expect(launchDeepLinks(["/opt/Vector/vector", "vector://new-session?directory=/work"], "linux")).toEqual([
      "vector://new-session?directory=/work",
    ])
    expect(launchDeepLinks(["/Applications/Vector.app/Contents/MacOS/Vector"], "linux")).toEqual([])
    expect(launchDeepLinks(["/Applications/Vector.app/Contents/MacOS/Vector", "vector://x"], "darwin")).toEqual([])
  })
})
