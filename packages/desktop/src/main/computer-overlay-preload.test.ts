import { afterAll, expect, mock, test } from "bun:test"
import { EventEmitter } from "node:events"
import { GlobalRegistrator } from "@happy-dom/global-registrator"
import type { BrowserWindow, BrowserWindowConstructorOptions, Display } from "electron"
import { Computer } from "@vectordevai/schema/computer"
import type { BannerMessage, OverlayApi, OverlayMessage } from "@vectordevai/app/computer/overlay-page"
import { createComputerOverlay } from "./computer-overlay"

// The banner page's script runs here against happy-dom, a DOM for tests without layout.
GlobalRegistrator.register()

const listeners = new Set<(event: unknown, message: unknown) => void>()
const invokes: unknown[][] = []
const sends: unknown[][] = []
const state: { api?: OverlayApi; name?: string; result: unknown; rejects: boolean } = { result: true, rejects: false }
mock.module("electron", () => ({
  contextBridge: {
    exposeInMainWorld(name: string, api: OverlayApi) {
      state.name = name
      state.api = api
    },
  },
  ipcRenderer: {
    on(name: string, callback: (event: unknown, message: unknown) => void) {
      expect(name).toBe("computer-overlay-state")
      listeners.add(callback)
    },
    removeListener(name: string, callback: (event: unknown, message: unknown) => void) {
      expect(name).toBe("computer-overlay-state")
      listeners.delete(callback)
    },
    async invoke(...args: unknown[]) {
      invokes.push(args)
      if (state.rejects) throw new Error("closed")
      return state.result
    },
    send(...args: unknown[]) {
      sends.push(args)
    },
  },
}))
await import("../preload/computer-overlay")
afterAll(() => mock.restore())

test("the isolated overlay receives only projected view data and can unsubscribe", () => {
  expect(state.name).toBe("computerOverlay")
  expect(Object.keys(state.api!).sort()).toEqual(["act", "hover", "onState"])
  const received: OverlayMessage[] = []
  const unsubscribe = state.api!.onState((value) => received.push(value))
  const view = {
    type: "banner",
    tone: "ask",
    line: "Allow Writer?",
    key: "Esc",
    waiting: "",
    reduceMotion: false,
    buttons: [{ action: "allow", label: "Allow", requestID: "per_one", arm: true, directory: "/private" }],
    holder: { directory: "/private" },
    token: "private-fixture-value",
  }
  for (const listener of listeners) listener({ sender: "must never escape" }, view)
  expect(received).toEqual([
    {
      type: "banner",
      tone: "ask",
      line: "Allow Writer?",
      key: "Esc",
      waiting: "",
      reduceMotion: false,
      buttons: [{ action: "allow", label: "Allow", requestID: "per_one", arm: true }],
    },
  ])
  expect(received[0]).not.toBe(view)
  for (const listener of listeners) {
    listener({}, { phase: "working", holder: { directory: "/private" } })
    listener({}, { ...view, buttons: [{ action: "always", label: "Always" }] })
    listener({}, { ...view, line: "x".repeat(4097) })
  }
  expect(received).toHaveLength(1)
  if (typeof unsubscribe === "function") unsubscribe()
  expect(listeners.size).toBe(0)
})

test("only valid bounded actions and literal successful replies cross the preload", async () => {
  const before = invokes.length
  expect(await state.api!.act("always" as never)).toBe(false)
  expect(await state.api!.act("allow", "x".repeat(129))).toBe(false)
  expect(invokes).toHaveLength(before)
  expect(await state.api!.act("allow", "per_one")).toBe(true)
  expect(invokes.at(-1)).toEqual(["computer-overlay-act", "allow", "per_one"])
  state.result = "true"
  expect(await state.api!.act("stop")).toBe(false)
  state.rejects = true
  expect(await state.api!.act("stop")).toBe(false)
  state.rejects = false
  state.api!.hover(true)
  state.api!.hover("true" as never)
  expect(sends).toEqual([["computer-overlay-hover", true]])
})

test("the hint and the bottom row's flag cross the preload, the hint only as bounded text and the flag only when true", () => {
  const received: OverlayMessage[] = []
  const unsubscribe = state.api!.onState((value) => received.push(value))
  const view = { type: "banner", tone: "ask", line: "", key: "", waiting: "", reduceMotion: false, buttons: [] }
  for (const listener of listeners) {
    listener({}, { ...view, hint: "Resume when you’re done", up: true })
    listener({}, { ...view, up: false })
    listener({}, { ...view, up: "true" })
    listener({}, { ...view, hint: "x".repeat(257) })
    listener({}, { ...view, hint: { text: "Resume" } })
  }
  if (typeof unsubscribe === "function") unsubscribe()
  expect(received as unknown[]).toEqual([{ ...view, hint: "Resume when you’re done", up: true }, view, view])
  expect(received.map((message) => "up" in message)).toEqual([true, false, false])
})

test("every field main sends goes through the preload to the page", async () => {
  const text = (name: string) => document.querySelector(`.${name}`)!.textContent
  // What the page shows of each field. A new field of BannerMessage does not compile here until it is read as well.
  const read = {
    type: () => document.documentElement.dataset.page,
    tone: () => document.documentElement.dataset.tone,
    line: () => text("line"),
    key: () => text("key"),
    waiting: () => text("waiting"),
    hint: () => text("hint") || undefined,
    up: () => document.documentElement.hasAttribute("data-up") || undefined,
    buttons: () =>
      [...document.querySelectorAll<HTMLElement>(".buttons button")].map((node) => ({
        action: node.dataset.action,
        label: node.textContent,
      })),
    reduceMotion: () => document.documentElement.dataset.reduceMotion !== undefined,
  } satisfies Record<keyof BannerMessage, () => unknown>
  const received: OverlayMessage[] = []
  state.api!.onState((value) => received.push(value))
  const steps: { sent: BannerMessage; received?: OverlayMessage; shown: Record<string, unknown> }[] = []
  const overlay = windows((sent) => {
    for (const listener of listeners) listener({}, structuredClone(sent))
    const shown = Object.fromEntries(Object.entries(read).map(([name, value]) => [name, value()]))
    steps.push({ sent, received: received.at(-1), shown })
  })
  const working: Computer.ComputerState = {
    phase: "working",
    backend: "local-macos",
    mode: "foreground",
    apps: [],
    step: "Clicking “Save” in Notes",
    queue: [{ sessionID: "ses_next", title: "Next" }],
    escStops: true,
    stopChord: "Command+Shift+Escape",
    lease: 1,
    reduceMotion: true,
  }
  const ask = { requestID: "per_1", directory: "/r", title: "Why? ".repeat(40), canAlways: false, shownAt: 1 }
  await overlay.show(working)
  await overlay.update({ ...working, phase: "paused", pause: "input" })
  await overlay.update({ ...working, phase: "paused", pause: "button", problem: "input_check" })
  // A step under the banner sends it to the bottom, where a tall one keeps its buttons in the last row.
  overlay.step({ x: 600, y: 20 })
  for (const kind of Computer.AskKind.literals)
    await overlay.update({ ...working, phase: "asking", ask: { ...ask, kind } })
  await overlay.update({ ...working, phase: "done" })
  overlay.close()
  listeners.clear()
  for (const step of steps) {
    expect(step.received).toEqual(step.sent)
    const buttons = step.sent.buttons.map((button) => ({ action: button.action, label: button.label }))
    expect(step.shown).toEqual({ ...step.sent, buttons })
  }
  // Main sent each field at least once, the buttons' own among them.
  const fields = (values: object[]) => [...new Set(values.flatMap(Object.keys))].sort()
  expect(fields(steps.map((step) => step.sent))).toEqual(Object.keys(read).sort())
  expect(fields(steps.flatMap((step) => step.sent.buttons))).toEqual(
    ["action", "label", "requestID", "arm", "clickOnly", "primary"].sort(),
  )
  // The preload keeps its own list of actions and drops a whole view for one it does not know.
  expect([...new Set(steps.flatMap((step) => step.sent.buttons.map((button) => button.action)))].sort()).toEqual(
    [...Computer.OverlayAction.literals].sort(),
  )
})

/** The real window controller on one fake display. Its banner loads the page it is given beside the real preload. */
function windows(send: (view: BannerMessage) => void) {
  const nothing = () => {}
  const area = { x: 0, y: 0, width: 1200, height: 800 }
  const display = { id: 1, bounds: area, workArea: area, scaleFactor: 1 } as Display
  const ids = { last: 0 }
  const createWindow = (options: BrowserWindowConstructorOptions) => {
    const id = ++ids.last
    const window = Object.assign(new EventEmitter(), {
      webContents: Object.assign(new EventEmitter(), {
        setWindowOpenHandler: nothing,
        executeJavaScript: async () => {},
        send: (_channel: string, view: BannerMessage) => send(view),
      }),
      async loadURL(url: string) {
        if (options.webPreferences?.preload) load(Buffer.from(url.split(",")[1]!, "base64").toString())
        window.emit("ready-to-show")
      },
      getMediaSourceId: () => `window:${id}:0`,
      isVisible: () => true,
      isDestroyed: () => false,
      showInactive: nothing,
      destroy: nothing,
      setBounds: nothing,
      setAlwaysOnTop: nothing,
      setVisibleOnAllWorkspaces: nothing,
      setIgnoreMouseEvents: nothing,
    })
    return window as unknown as BrowserWindow
  }
  return createComputerOverlay({
    platform: "darwin",
    preloadPath: "/preload.js",
    skin: () => "signature",
    electron: {
      createWindow,
      screen: {
        getAllDisplays: () => [display],
        getPrimaryDisplay: () => display,
        on: nothing,
        removeListener: nothing,
      },
      partition: () => ({ setPermissionRequestHandler: nothing, setPermissionCheckHandler: nothing }),
    },
  })
}

function load(html: string) {
  const page = new DOMParser().parseFromString(html, "text/html")
  const script = page.querySelector("script")!
  script.remove()
  const root = document.importNode(page.documentElement, true)
  document.documentElement.remove()
  document.appendChild(root)
  Object.assign(window, { computerOverlay: state.api })
  new Function(script.textContent)()
}
