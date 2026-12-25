import { describe, expect, test } from "bun:test"
import { createDeepLinkQueue, launchDeepLinks, relaunchOptions } from "./deep-link-queue"

// A window and its page: the webContents id, and the events Electron 42 emits for its navigations, crash and end.
// Measured there: a navigation will-navigate cancels emits did-start-navigation and nothing that commits; a reload
// emits did-navigate before the new document's first IPC message; an error page emits did-fail-provisional-load.
function page(id: number) {
  const listeners = new Map<string, ((...args: never[]) => void)[]>()
  const add = (event: string, listener: (...args: never[]) => void) =>
    listeners.set(event, [...(listeners.get(event) ?? []), listener])
  const fire = (event: string, ...args: unknown[]) =>
    (listeners.get(event) ?? []).forEach((fn) => (fn as (...args: unknown[]) => void)(...args))
  const contents = {
    id,
    on: add,
    once: add,
    // A main-frame, cross-document navigation that starts; `blocked` is one will-navigate then cancels.
    navigate: (blocked = false) => {
      fire("did-start-navigation", { isMainFrame: true, isSameDocument: false })
      if (!blocked) fire("did-navigate", {}, "oc://renderer/index.html", 200, "OK")
    },
    errorPage: (isMainFrame: boolean) =>
      fire("did-fail-provisional-load", {}, -6, "ERR_FILE_NOT_FOUND", "oc://renderer/missing", isMainFrame),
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
    first.navigate()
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

  test("a page whose document is replaced, crashes or is destroyed stops listening until it consumes again", () => {
    const queue = createDeepLinkQueue()
    const win = page(1)
    const sent: string[][] = []
    queue.consume(win)

    // A navigation will-navigate cancels (a link to an outside site) and a subframe's error page keep the document.
    win.navigate(true)
    win.errorPage(false)
    queue.emit(["vector://open-project?directory=/a"], win, send(sent))
    expect(sent).toEqual([["vector://open-project?directory=/a"]])

    win.navigate()
    queue.emit(["vector://open-project?directory=/b"], win, send(sent))
    expect(sent).toHaveLength(1)
    expect(queue.consume(win)).toEqual(["vector://open-project?directory=/b"])

    win.errorPage(true)
    queue.emit(["vector://open-project?directory=/e"], win, send(sent))
    expect(sent).toHaveLength(1)
    expect(queue.consume(win)).toEqual(["vector://open-project?directory=/e"])

    win.crash()
    queue.emit(["vector://open-project?directory=/c"], win, send(sent))
    expect(sent).toHaveLength(1)
    expect(queue.consume(win)).toEqual(["vector://open-project?directory=/c"])

    win.destroy()
    queue.emit(["vector://open-project?directory=/d"], win, send(sent))
    expect(sent).toHaveLength(1)
    expect(queue.consume(page(2))).toEqual(["vector://open-project?directory=/d"])
  })

  test("a launch opens the links in its arguments, on macOS those of the Vector that quit before it", () => {
    const argv = ["C:\\Program Files\\Vector\\Vector.exe", "--", "vector://open-project?directory=C:%5Cwork"]
    expect(launchDeepLinks(argv)).toEqual(["vector://open-project?directory=C:%5Cwork"])
    const mac = ["/Applications/Vector.app/Contents/MacOS/Vector"]
    expect(launchDeepLinks(mac)).toEqual([])
    const links = ["vector://new-session?directory=/work", "vector://open-project?directory=/other"]
    expect(launchDeepLinks([...mac, ...links])).toEqual(links)
    // As index.ts starts Vector again: this launch's own link was for it alone.
    expect(relaunchOptions([...mac, "vector://old", ...links], links)).toEqual({ args: links })
  })

  test("a relaunch keeps the launch's arguments but not the links a page already handled", () => {
    const launched = ["/opt/Vector/vector-desktop", "--no-sandbox", "vector://new-session?directory=/work&prompt=hi"]
    expect(relaunchOptions(launched, [])).toEqual({ args: ["--no-sandbox"] })
    // An AppImage relaunches its file, with the same arguments and still without the link.
    expect(relaunchOptions(launched, [], "/home/me/Vector.AppImage")).toEqual({
      execPath: "/home/me/Vector.AppImage",
      args: ["--no-sandbox"],
    })
    expect(relaunchOptions(["C:\\Vector\\Vector.exe", "--", "vector://open-project?directory=C:%5Cwork"], [])).toEqual({
      args: ["--"],
    })
    // With no link to drop, Electron's default (the same command line) stays.
    expect(relaunchOptions(["/opt/Vector/vector-desktop", "--no-sandbox"], [])).toBeUndefined()
    expect(relaunchOptions(["/opt/Vector/vector-desktop"], [], "/home/me/Vector.AppImage")).toEqual({
      execPath: "/home/me/Vector.AppImage",
      args: [],
    })
  })

  test("a relaunch passes on a launch link that no page has handled", () => {
    const queue = createDeepLinkQueue()
    const link = "vector://new-session?directory=/work&prompt=hi"
    const launched = ["/opt/Vector/vector-desktop", "--no-sandbox", link]
    queue.emit(launchDeepLinks(launched), null, send([]))

    // The page takes the link when it loads, but startup fails before the app's layout opens it, and the person
    // presses Restart on the error page.
    expect(queue.consume(page(1))).toEqual([link])
    expect(relaunchOptions(launched, queue.unhandled())).toBeUndefined()
    expect(relaunchOptions(launched, queue.unhandled(), "/home/me/Vector.AppImage")).toEqual({
      execPath: "/home/me/Vector.AppImage",
      args: ["--no-sandbox", link],
    })

    // Once a page has handled it, a later restart no longer opens it again.
    queue.handled([link])
    expect(queue.unhandled()).toEqual([])
    expect(relaunchOptions(launched, queue.unhandled())).toEqual({ args: ["--no-sandbox"] })
  })

  test("a link sent live stays unhandled until a page says it handled it", () => {
    const queue = createDeepLinkQueue()
    const win = page(1)
    queue.consume(win)
    const sent: string[][] = []
    queue.emit(["vector://open-project?directory=/a", "vector://open-project?directory=/b"], win, send(sent))
    expect(sent).toEqual([["vector://open-project?directory=/a", "vector://open-project?directory=/b"]])
    expect(queue.unhandled()).toEqual(["vector://open-project?directory=/a", "vector://open-project?directory=/b"])

    // A link the main process never forwarded changes nothing.
    queue.handled(["vector://open-project?directory=/a", "vector://open-project?directory=/z"])
    expect(queue.unhandled()).toEqual(["vector://open-project?directory=/b"])
  })

  // Each of these lines is all that carries a page's report to the queue, or the queue's answer to a relaunch; without
  // one, a relaunch opens a handled link again, or drops one no page opened, and nothing else fails.
  test("a page's report of handled links reaches the queue, and a relaunch asks it which links to keep", async () => {
    const [main, ipc, preload, renderer] = await Promise.all(
      ["./index.ts", "./ipc.ts", "../preload/index.ts", "../renderer/index.tsx"].map((file) =>
        Bun.file(new URL(file, import.meta.url)).text(),
      ),
    )
    expect(renderer).toContain("deepLinksHandled: (urls) => window.api.deepLinksHandled(urls)")
    expect(preload).toContain('deepLinksHandled: (urls) => ipcRenderer.send("deep-links-handled", urls)')
    // Registered through the wrapper that checks the sender is the trusted renderer.
    expect(ipc).toMatch(/\n {2}on\("deep-links-handled",[^}]*deps\.deepLinksHandled\(/)
    expect(ipc).not.toMatch(/ipcMain\.on\(\s*"deep-links-handled"/)
    expect(main).toContain("deepLinksHandled: (urls) => deepLinks.handled(urls)")
    expect(main).toContain("app.relaunch(relaunchOptions(process.argv, deepLinks.unhandled(), appImage()))")
  })
})
