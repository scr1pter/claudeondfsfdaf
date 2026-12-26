import { beforeEach, describe, expect, mock, test } from "bun:test"

type Handler = (event: { reason?: string }) => void
const shown: { title: string; handlers: Map<string, Handler> }[] = []
const drawn: { tooltip: string; labels: string[] } = { tooltip: "", labels: [] }
const electron = {
  app: { getPath: () => "", getVersion: () => "test", on: () => undefined },
  Menu: { buildFromTemplate: (items: { label?: string }[]) => items },
  Notification: class {
    static isSupported = () => true
    handlers = new Map<string, Handler>()
    title: string
    constructor(options: { title: string }) {
      this.title = options.title
    }
    on(event: string, handler: Handler) {
      this.handlers.set(event, handler)
    }
    show() {
      shown.push(this)
    }
  },
  Tray: class {
    on() {}
    setToolTip(text: string) {
      drawn.tooltip = text
    }
    setContextMenu(items: { label?: string }[]) {
      drawn.labels = items.flatMap((item) => item.label ?? [])
    }
    setIgnoreDoubleClickEvents() {}
    destroy() {}
  },
  nativeImage: { createEmpty: () => ({ addRepresentation() {}, setTemplateImage() {} }) },
}
mock.module("electron", () => ({ default: electron, ...electron }))
mock.module("./logging", () => ({ write: () => undefined }))
mock.module("./store", () => ({ getStore: () => ({ get: () => undefined, set: () => undefined }) }))

const {
  createTray,
  destroyTray,
  forgetNotices,
  noticeShown,
  notifyScheduledRunFinished,
  notifyStillWorking,
  updateTray,
} = await import("./tray")
const { APP_NAMES } = await import("../shared/app-names")
const { CHANNEL } = await import("./constants")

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
    shown[0]!.handlers.get("click")!({})
    expect(opened).toEqual(["window"])
    expect(noticeShown()).toBe(false)

    // One nobody clicks holds Vector no longer than that.
    notifyScheduledRunFinished({ title: "Nightly tests" })
    expect(noticeShown(Date.now() + 10 * 60_000)).toBe(false)
    destroyTray()
  })

  test("one the person dismissed holds nothing, and one Windows moved to the Action Center still waits", () => {
    notifyScheduledRunFinished({ title: "Nightly tests" })
    shown[0]!.handlers.get("close")!({ reason: "timedOut" })
    expect(noticeShown()).toBe(true)
    shown[0]!.handlers.get("close")!({ reason: "userCanceled" })
    expect(noticeShown()).toBe(false)

    // The reason is optional.
    notifyScheduledRunFinished({ title: "Nightly tests" })
    shown[1]!.handlers.get("close")!({})
    expect(noticeShown()).toBe(false)
  })

  test("one the system refused, or one shown before the person's last window closed, holds nothing", () => {
    notifyScheduledRunFinished({ title: "Nightly tests", error: "The model refused." })
    expect(shown[0]!.title).toBe("Nightly tests failed")
    shown[0]!.handlers.get("failed")!({})
    expect(noticeShown()).toBe(false)

    notifyScheduledRunFinished({ title: "Nightly tests" })
    notifyScheduledRunFinished({ title: "Docs check" })
    expect(noticeShown()).toBe(true)
    forgetNotices()
    expect(noticeShown()).toBe(false)
  })
})

test("the tray says which Vector it is, for Vector Beta stands beside the published app", async () => {
  // Tests run as the dev build, whose name is no more "Vector" than Beta's is.
  const name = APP_NAMES[CHANNEL]!
  expect(name).toStartWith("Vector ")
  const computer = { state: undefined as { phase: "working"; mode: "foreground" } | undefined }
  createTray({
    readState: () => ({ armedTasks: 0, inFlightRuns: 0, pausedTasks: 0 }),
    openVector: () => {},
    runNext: () => {},
    setAllPaused: () => {},
    quit: () => {},
    computer: () => computer.state,
  })
  await updateTray()
  expect(drawn.tooltip).toStartWith(`${name} — `)
  expect(drawn.labels).toContain(`Open ${name}`)
  expect(drawn.labels).toContain(`Quit ${name} completely`)
  computer.state = { phase: "working", mode: "foreground" }
  await updateTray()
  expect(drawn.tooltip).toStartWith(`${name} — `)
  destroyTray()

  shown.length = 0
  notifyStillWorking("1 agent is working")
  expect(shown[0]!.title).toBe(`${name} is still open`)
})
