import { beforeEach, describe, expect, mock, test } from "bun:test"

const shown: { title: string; handlers: Map<string, () => void> }[] = []
const electron = {
  app: { getPath: () => "", getVersion: () => "test", on: () => undefined },
  Menu: { buildFromTemplate: (items: unknown[]) => items },
  Notification: class {
    static isSupported = () => true
    handlers = new Map<string, () => void>()
    title: string
    constructor(options: { title: string }) {
      this.title = options.title
    }
    on(event: string, handler: () => void) {
      this.handlers.set(event, handler)
    }
    show() {
      shown.push(this)
    }
  },
  Tray: class {
    on() {}
    setToolTip() {}
    setContextMenu() {}
    setIgnoreDoubleClickEvents() {}
    destroy() {}
  },
  nativeImage: { createEmpty: () => ({ addRepresentation() {}, setTemplateImage() {} }) },
}
mock.module("electron", () => ({ default: electron, ...electron }))
mock.module("./logging", () => ({ write: () => undefined }))
mock.module("./store", () => ({ getStore: () => ({ get: () => undefined, set: () => undefined }) }))

const { createTray, destroyTray, forgetNotices, noticeShown, notifyScheduledRunFinished } = await import("./tray")

describe("a finished scheduled task's notification", () => {
  beforeEach(() => {
    forgetNotices()
    shown.length = 0
  })

  test("waits ten minutes for its click, which opens Vector", () => {
    const opened: string[] = []
    createTray({
      readState: () => ({ armedTasks: 0, inFlightRuns: 0, pausedTasks: 0 }),
      openVector: () => void opened.push("window"),
      runNext: () => {},
      setAllPaused: () => {},
      quit: () => {},
    })
    expect(noticeShown()).toBe(false)
    notifyScheduledRunFinished({ title: "Nightly tests" })
    expect(shown[0]!.title).toBe("Nightly tests finished")
    expect(noticeShown(Date.now() + 9 * 60_000)).toBe(true)
    shown[0]!.handlers.get("click")!()
    expect(opened).toEqual(["window"])
    expect(noticeShown()).toBe(false)

    // One nobody clicks holds Vector no longer than that.
    notifyScheduledRunFinished({ title: "Nightly tests" })
    expect(noticeShown(Date.now() + 10 * 60_000)).toBe(false)
    destroyTray()
  })

  test("one the system refused, or one shown before the person's last window closed, holds nothing", () => {
    notifyScheduledRunFinished({ title: "Nightly tests", error: "The model refused." })
    expect(shown[0]!.title).toBe("Nightly tests failed")
    shown[0]!.handlers.get("failed")!()
    expect(noticeShown()).toBe(false)

    notifyScheduledRunFinished({ title: "Nightly tests" })
    notifyScheduledRunFinished({ title: "Docs check" })
    expect(noticeShown()).toBe(true)
    forgetNotices()
    expect(noticeShown()).toBe(false)
  })
})
