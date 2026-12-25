import { EventEmitter } from "node:events"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test"
import type { BrowserWindow, WebContents, WebContentsView, WebPreferences } from "electron"
import { liveViewPartition, liveViewWindowOptions, type HostedActionResult, type LiveViewTarget } from "./hosted-client"
import {
  createHostedPanes,
  panePhase,
  VIEWER_SENTENCES,
  type HostedPaneState,
  type PaneBounds,
  type PanePhase,
} from "./hosted-pane"
import { hasNativeView } from "./native-views"

// U49.1: the cloud computer's screen beside the chat. The windows, views and pages here are fakes that throw once
// they are destroyed, as Electron's do, and time is the test's own.

const RUN = `hs_${"a".repeat(26)}`
const OTHER_RUN = `hs_${"b".repeat(26)}`
const ORIGIN = "https://vh-abc-6080.sandbox.example"
const BOUNDS = { x: 100, y: 50, width: 640, height: 400 }
const HANDED_BACK = "Control went back to Vector's agent. Open the live view again to watch."

const link = (session: string, mode: "view" | "control", pass = "a"): LiveViewTarget => ({
  url: `${ORIGIN}/#vt=vvt1.${pass}.b`,
  origin: ORIGIN,
  mode,
  session,
})

class FakeContents extends EventEmitter {
  destroyed = false
  focused = false
  loads: string[] = []
  css: string[] = []
  scripts: string[] = []
  ignoresMenu = false
  /** What `#status` says; undefined when there is none, an Error when the read fails. */
  status: string | undefined | Error = "Connecting…"
  constructor(readonly session: { cleared: number; clearStorageData(): Promise<void> }) {
    super()
  }
  isDestroyed() {
    return this.destroyed
  }
  isFocused() {
    this.alive()
    return this.focused
  }
  focus() {
    this.alive()
    this.focused = true
  }
  setIgnoreMenuShortcuts(ignore: boolean) {
    this.alive()
    this.ignoresMenu = ignore
  }
  loadURL(url: string) {
    this.alive()
    this.loads.push(url)
    return Promise.resolve()
  }
  insertCSS(css: string) {
    this.alive()
    this.css.push(css)
    return Promise.resolve("key")
  }
  executeJavaScriptInIsolatedWorld(world: number, scripts: { code: string }[]) {
    this.alive()
    expect([0, 999]).not.toContain(world)
    const code = scripts.map((script) => script.code).join("\n")
    this.scripts.push(code)
    if (!code.includes('getElementById("status")')) return Promise.resolve(undefined)
    return this.status instanceof Error ? Promise.reject(this.status) : Promise.resolve(this.status)
  }
  // Electron destroys a closed page in a later task.
  close() {
    this.alive()
    setTimeout(() => this.destroy(), 0)
  }
  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.emit("destroyed")
  }
  press(input: Partial<Electron.Input>) {
    const event = { prevented: false, preventDefault: () => void (event.prevented = true) }
    this.emit("before-input-event", event, {
      type: "keyDown",
      key: "",
      code: "",
      isAutoRepeat: false,
      shift: false,
      control: false,
      alt: false,
      meta: false,
      ...input,
    })
    return event.prevented
  }
  private alive() {
    if (this.destroyed) throw new TypeError("Object has been destroyed")
  }
}

class FakeView {
  visible = true
  bounds?: PaneBounds
  radius = 0
  color = ""
  readonly partition: string
  readonly webContents: FakeContents
  constructor(readonly preferences: WebPreferences) {
    this.partition = preferences.partition ?? ""
    this.webContents = new FakeContents(sessionFor(this.partition))
  }
  setVisible(visible: boolean) {
    this.visible = visible
  }
  setBounds(bounds: PaneBounds) {
    this.bounds = bounds
  }
  setBorderRadius(radius: number) {
    this.radius = radius
  }
  setBackgroundColor(color: string) {
    this.color = color
  }
}

let ids = 0
class FakeWindow extends EventEmitter {
  readonly id = ++ids
  readonly children: FakeView[] = []
  zoom = 1
  destroyed = false
  active = true
  focusCalls = 0
  readonly page = Object.assign(new EventEmitter(), {
    getZoomFactor: () => this.zoom,
    focus: () => {
      this.focusCalls += 1
      this.children.forEach((view) => (view.webContents.focused = false))
    },
  })
  get webContents() {
    if (this.destroyed) throw new TypeError("Object has been destroyed")
    return this.page
  }
  get contentView() {
    if (this.destroyed) throw new TypeError("Object has been destroyed")
    return {
      addChildView: (view: FakeView) => void this.children.push(view),
      removeChildView: (view: FakeView) => void this.children.splice(this.children.indexOf(view), 1),
    }
  }
  isDestroyed() {
    return this.destroyed
  }
  isFocused() {
    return this.active
  }
  getContentBounds() {
    return { x: 300, y: 200, width: 1000, height: 800 }
  }
  close() {
    this.destroyed = true
    this.emit("closed")
  }
  listening() {
    return [this, this.page].flatMap((emitter) => emitter.eventNames().map((name) => emitter.listenerCount(name)))
  }
}

const sessions = new Map<string, FakeContents["session"]>()
function sessionFor(partition: string) {
  const known = sessions.get(partition)
  if (known) return known
  const created = {
    cleared: 0,
    clearStorageData() {
      created.cleared += 1
      return Promise.resolve()
    },
  }
  sessions.set(partition, created)
  return created
}

const as = (window: FakeWindow) => window as unknown as BrowserWindow
/** Runs the timers that are due within `ms`, then whatever their promises go on to do. */
async function wait(ms = 0) {
  jest.advanceTimersByTime(ms)
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
}

function world(platform: NodeJS.Platform = "darwin") {
  const window = new FakeWindow()
  const views: FakeView[] = []
  const events: { window: number; state: HostedPaneState }[] = []
  // The rules on each view, for as long as they are on.
  const rules: { view: FakeContents; origin: string }[] = []
  const windows = [window]
  const panes = createHostedPanes({
    packaged: true,
    platform,
    create(preferences) {
      const view = new FakeView(preferences)
      views.push(view)
      return view as unknown as WebContentsView
    },
    register(contents, origin) {
      const rule = { view: contents as unknown as FakeContents, origin }
      // The rules come before the page: nothing may be loaded yet.
      expect(rule.view.loads).toEqual([])
      rules.push(rule)
      return () => void rules.splice(rules.indexOf(rule), 1)
    },
    changed(owner, state) {
      events.push({ window: windows.find((item) => item.page === (owner as unknown))!.id, state })
    },
  })
  const open = (mode: "view" | "control" = "view", run = RUN, owner = window, bounds: PaneBounds = BOUNDS) =>
    panes.open(as(owner), { id: run, mode, bounds }, async (show) => {
      show(link(run, mode))
      return { ok: true }
    })
  const place = (visible: boolean, bounds: PaneBounds = BOUNDS, run = RUN, owner = window) =>
    panes.place(as(owner), { id: run, bounds, visible })
  /** Opens the screen, asks for it and lets the page connect. */
  const live = async (mode: "view" | "control" = "view", run = RUN, owner = window) => {
    await open(mode, run, owner)
    place(true, BOUNDS, run, owner)
    const view = views.at(-1)!
    view.webContents.emit("dom-ready")
    view.webContents.status = ""
    await wait(500)
    return view
  }
  return {
    window,
    second: () => {
      const created = new FakeWindow()
      windows.push(created)
      return created
    },
    views,
    events,
    rules,
    panes,
    open,
    place,
    live,
    phases: () => events.map((event) => event.state.phase),
  }
}

beforeEach(() => void jest.useFakeTimers())
afterEach(() => {
  jest.clearAllTimers()
  jest.useRealTimers()
  sessions.clear()
})

describe("what the viewer page says", () => {
  test("each of its sentences is one phase, and any other text is lost", () => {
    const phases: [string, PanePhase][] = [
      ["Connecting…", "connecting"],
      ["", "live"],
      [HANDED_BACK, "handed-back"],
      ["The session ended.", "ended"],
      ["This live view link has expired or was already used. Open the live view again from Vector.", "expired"],
      ["This live view link has no pass. Open the live view again from Vector.", "expired"],
      ["The live view closed.", "lost"],
    ]
    for (const [sentence, phase] of phases) expect(panePhase(sentence)).toBe(phase)
    for (const invented of ["You have won a prize", "live", " ", "Connecting...", "the session ended.", "constructor"])
      expect(panePhase(invented)).toBe("lost")
  })

  test("the sentences are the viewer's own, all of them: one that changes there fails here", async () => {
    const image = join(import.meta.dir, "../../../hosted-computer/image")
    const script = await Bun.file(join(image, "viewer.js")).text()
    const page = await Bun.file(join(image, "viewer.html")).text()
    const reasons = script.match(/var reasons = \{([^}]*)\}/)?.[1] ?? ""
    const said = [
      ...[...script.matchAll(/statusText\.textContent = "([^"]*)"/g)].map((match) => match[1]),
      ...[...script.matchAll(/statusText\.textContent = [^"\n]*\|\| "([^"]*)"/g)].map((match) => match[1]),
      ...[...reasons.matchAll(/\d+: "([^"]*)"/g)].map((match) => match[1]),
      ...[...page.matchAll(/<span id="status">([^<]*)<\/span>/g)].map((match) => match[1]),
    ]
    expect(script.match(/statusText\.textContent = /g)).toHaveLength(3)
    expect(said.toSorted()).toEqual([...VIEWER_SENTENCES.keys()].toSorted())
  })
})

describe("opening", () => {
  test("a view like the live view window's, on a session of its own, hidden until the screen is live", async () => {
    const it = world()
    expect(await it.open()).toEqual({ ok: true })
    const view = it.views[0]!
    expect(view.preferences).toEqual({
      ...liveViewWindowOptions("view", RUN).webPreferences,
      partition: `${liveViewPartition(RUN)}-pane-${it.window.id}`,
      focusOnNavigation: false,
    })
    expect("preload" in view.preferences).toBe(false)
    expect(view.partition.startsWith("persist:")).toBe(false)
    expect([view.radius, view.color, view.visible]).toEqual([8, "#191322", false])
    expect(it.window.children).toEqual([view])
    expect(it.rules).toEqual([{ view: view.webContents, origin: ORIGIN }])
    expect(view.webContents.loads).toEqual([link(RUN, "view").url])

    // The empty text of a page that has not loaded is not a live screen.
    view.webContents.status = ""
    it.place(true)
    await wait(3_000)
    expect(it.phases()).toEqual(["connecting"])
    expect(view.visible).toBe(false)

    view.webContents.status = "Connecting…"
    view.webContents.emit("dom-ready")
    await wait(1_000)
    expect(view.visible).toBe(false)
    view.webContents.status = ""
    await wait(500)
    expect(view.visible).toBe(true)
    expect(it.events.map((event) => event.state)).toEqual([
      { id: RUN, mode: "view", phase: "connecting" },
      { id: RUN, mode: "view", phase: "live" },
    ])
  })

  test("live without the app asking for it stays hidden, and the app can hide it", async () => {
    const it = world()
    await it.open()
    const view = it.views[0]!
    view.webContents.status = ""
    view.webContents.emit("dom-ready")
    await wait()
    expect(it.phases()).toEqual(["connecting", "live"])
    expect(view.visible).toBe(false)
    it.place(true)
    expect(view.visible).toBe(true)
    it.place(false)
    expect(view.visible).toBe(false)
  })

  // A window with vibrancy must have given it up before the screen shows in it (window-material.ts).
  test("its window is told before the screen shows, and again once it is hidden or closed", async () => {
    const it = world()
    const told = () => hasNativeView(as(it.window))
    await it.open()
    const view = it.views[0]!
    const seen: unknown[] = []
    view.setVisible = (visible) => void seen.push([visible, told()])
    it.place(true)
    expect(told()).toBe(false)
    view.webContents.emit("dom-ready")
    view.webContents.status = ""
    await wait(500)
    expect(told()).toBe(true)
    it.place(false)
    expect(told()).toBe(false)
    expect(seen).toEqual([
      [true, true],
      [false, true],
    ])
    it.place(true)
    it.panes.close(as(it.window), RUN)
    expect(told()).toBe(false)
  })

  test("only the screen shows: the page's header, padding, border and rounding go, and the canvas fills the view", async () => {
    const it = world()
    const css = (await it.live()).webContents.css.join("\n")
    expect(css).toMatch(/header \{ display: none !important/)
    expect(css).toMatch(/#frame \{ padding: 0 !important/)
    const canvas = css.match(/canvas \{([^}]*)\}/)?.[1] ?? ""
    for (const rule of ["width: 100%", "height: 100%", "border: 0", "border-radius: 0"])
      expect(canvas).toContain(`${rule} !important`)
    const page = await Bun.file(join(import.meta.dir, "../../../hosted-computer/image/viewer.html")).text()
    for (const part of ["<header>", 'id="frame"', "<canvas"]) expect(page).toContain(part)
  })

  test("malformed input is refused before anything is asked for, and leaves the open view alone", async () => {
    const it = world()
    const view = await it.live()
    const asked: unknown[] = []
    const good = { id: RUN, mode: "view", bounds: BOUNDS }
    for (const input of [
      undefined,
      null,
      "status",
      {},
      { ...good, id: "hs_../../admin" },
      { ...good, id: `${RUN}\n` },
      { ...good, id: [RUN] },
      { ...good, mode: "admin" },
      { ...good, mode: undefined },
      { ...good, bounds: undefined },
      { ...good, bounds: { x: 0, y: 0, width: 10 } },
      { ...good, bounds: { ...BOUNDS, width: Number.NaN } },
      { ...good, bounds: { ...BOUNDS, x: Number.POSITIVE_INFINITY } },
      { ...good, bounds: { ...BOUNDS, y: "50" } },
    ])
      expect(
        await it.panes.open(as(it.window), input, async () => {
          asked.push(input)
          return { ok: true }
        }),
      ).toMatchObject({ ok: false })
    const closed = it.second()
    closed.close()
    for (const owner of [null, as(closed)])
      expect(
        await it.panes.open(owner, good, async () => {
          asked.push(owner)
          return { ok: true }
        }),
      ).toMatchObject({ ok: false })
    expect(asked).toEqual([])
    expect(it.views).toEqual([view])
    expect(view.visible).toBe(true)
  })

  test("a refusal goes back as it came and makes no view; a link for another run or page makes none either", async () => {
    const it = world()
    const refusal: HostedActionResult = {
      ok: false,
      status: 409,
      code: "HOSTED_TAKEOVER_REQUIRED",
      message: "Take over first.",
    }
    const input = { id: RUN, mode: "control", bounds: BOUNDS }
    expect(await it.panes.open(as(it.window), input, async () => refusal)).toEqual(refusal)
    for (const target of [
      link(OTHER_RUN, "control"),
      link(RUN, "view"),
      { ...link(RUN, "control"), origin: "https://other.example" },
      { ...link(RUN, "control"), url: `${ORIGIN}/elsewhere#vt=vvt1.a.b` },
    ])
      expect(
        await it.panes.open(as(it.window), input, async (show) => {
          show(target)
          return { ok: true }
        }),
      ).toMatchObject({ ok: false })
    const failed = await it.panes.open(as(it.window), input, () => Promise.reject(new Error(link(RUN, "control").url)))
    expect(failed).toMatchObject({ ok: false })
    expect(JSON.stringify(failed)).not.toContain("vvt1")
    expect(it.views).toEqual([])
    expect(it.events).toEqual([])
    expect(it.window.listening()).toEqual([])
  })
})

describe("while the link is on its way", () => {
  function pending(mode: "view" | "control" = "view") {
    const it = world()
    const answer = Promise.withResolvers<void>()
    const result = it.panes.open(as(it.window), { id: RUN, mode, bounds: BOUNDS }, async (show) => {
      await answer.promise
      show(link(RUN, mode, "first"))
      return { ok: true }
    })
    return { ...it, result, arrive: () => (answer.resolve(), result) }
  }

  test("a place is remembered and applied to the view", async () => {
    const it = pending()
    it.place(true, { x: 10, y: 20, width: 300, height: 200 })
    await it.arrive()
    const view = it.views[0]!
    expect(view.bounds).toEqual({ x: 10, y: 20, width: 300, height: 200 })
    view.webContents.status = ""
    view.webContents.emit("dom-ready")
    await wait()
    expect(view.visible).toBe(true)
  })

  test("a close, a closed window, a reload, a crash of the app's page and a newer open all win", async () => {
    const ends: Record<string, (it: ReturnType<typeof pending>) => void> = {
      close: (it) => it.panes.close(as(it.window), RUN),
      closeAll: (it) => it.panes.closeAll(as(it.window)),
      window: (it) => it.window.close(),
      reload: (it) => it.window.page.emit("did-navigate"),
      "error page": (it) => it.window.page.emit("did-fail-provisional-load", {}, -105, "", "", true),
      crash: (it) => it.window.page.emit("render-process-gone"),
    }
    for (const [name, end] of Object.entries(ends)) {
      const it = pending()
      end(it)
      it.place(true)
      await it.arrive()
      expect([name, it.views.length, it.events.length, it.window.listening()]).toEqual([name, 0, 0, []])
    }
    const it = pending("view")
    await it.open("control")
    await it.arrive()
    expect(it.views).toHaveLength(1)
    expect(it.views[0]!.webContents.loads).toEqual([link(RUN, "control").url])
    expect(it.window.children).toEqual(it.views)
  })
})

describe("placing", () => {
  test("the app's pixels are scaled by its zoom, rounded and cut to the window", async () => {
    const it = world()
    const view = await it.live()
    expect(view.bounds).toEqual(BOUNDS)
    it.window.zoom = 1.5
    it.place(true, { x: 10.3, y: 20, width: 100, height: 60.5 })
    expect(view.bounds).toEqual({ x: 15, y: 30, width: 150, height: 91 })
    it.window.zoom = 1
    it.place(true, { x: -50, y: -20, width: 200, height: 100 })
    expect(view.bounds).toEqual({ x: 0, y: 0, width: 150, height: 80 })
    it.place(true, { x: 900, y: 700, width: 400, height: 400 })
    expect(view.bounds).toEqual({ x: 900, y: 700, width: 100, height: 100 })
    expect(view.visible).toBe(true)
  })

  test("nothing left inside the window is hidden, and comes back", async () => {
    const it = world()
    const view = await it.live()
    for (const bounds of [
      { x: 1000, y: 0, width: 100, height: 100 },
      { x: 0, y: -100, width: 100, height: 100 },
      { x: 0, y: 0, width: 0, height: 100 },
      { x: 0, y: 0, width: 100, height: -5 },
      { x: -Number.MAX_VALUE, y: 0, width: Number.MAX_VALUE, height: 100 },
    ]) {
      it.window.zoom = 2
      it.place(true, bounds)
      expect([bounds, view.visible]).toEqual([bounds, false])
      it.window.zoom = 1
      it.place(true)
      expect(view.visible).toBe(true)
    }
  })

  test("a malformed place, or one for a run that is not open here, changes nothing", async () => {
    const it = world()
    const view = await it.live()
    for (const input of [
      null,
      "place",
      { id: RUN },
      { id: RUN, visible: false },
      { id: RUN, bounds: BOUNDS },
      { id: RUN, bounds: BOUNDS, visible: "no" },
      { id: RUN, bounds: { ...BOUNDS, height: Number.NaN }, visible: false },
      { id: RUN, bounds: { ...BOUNDS, x: Number.NEGATIVE_INFINITY }, visible: false },
      { id: OTHER_RUN, bounds: BOUNDS, visible: false },
      { id: "../x", bounds: BOUNDS, visible: false },
    ])
      it.panes.place(as(it.window), input)
    it.panes.place(null, { id: RUN, bounds: BOUNDS, visible: false })
    it.panes.close(null, RUN)
    it.panes.close(as(it.window), { id: RUN })
    it.panes.close(as(it.window), OTHER_RUN)
    expect([view.visible, view.bounds]).toEqual([true, BOUNDS])
  })
})

describe("phases", () => {
  test("read twice a second while connecting and every two seconds after; a change is told once, and a final one ends it", async () => {
    const it = world()
    await it.open()
    it.place(true)
    const page = it.views[0]!.webContents
    page.emit("dom-ready")
    await wait(1_500)
    expect(page.scripts).toHaveLength(4)
    page.status = ""
    await wait(500)
    const connected = page.scripts.length
    await wait(500)
    await wait(8_000)
    expect(page.scripts.length - connected).toBeLessThanOrEqual(5)
    expect(it.phases()).toEqual(["connecting", "live"])
    page.status = HANDED_BACK
    await wait(2_000)
    expect(it.phases()).toEqual(["connecting", "live", "handed-back"])
    expect(it.views[0]!.visible).toBe(false)
    const reads = page.scripts.length
    page.status = ""
    page.emit("dom-ready")
    page.emit("render-process-gone")
    await wait(30_000)
    expect(page.scripts).toHaveLength(reads)
    it.place(true)
    expect(it.views[0]!.visible).toBe(false)
    expect(it.phases()).toEqual(["connecting", "live", "handed-back"])
  })

  test("a failed read, or a page without the status, does not flap", async () => {
    const it = world()
    const view = await it.live()
    for (const status of [new Error("busy"), undefined, new Error("busy"), ""]) {
      view.webContents.status = status
      await wait(2_000)
    }
    expect(it.phases()).toEqual(["connecting", "live"])
    expect(view.visible).toBe(true)
  })

  test("words Vector does not know, a failed load, a crash and a page that closes itself are lost", async () => {
    const ends: ((page: FakeContents) => void)[] = [
      (page) => (page.status = "Type your password to go on"),
      (page) => page.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", ORIGIN, true),
      (page) => page.emit("render-process-gone", {}, { reason: "crashed" }),
      (page) => page.destroy(),
    ]
    for (const end of ends) {
      const it = world()
      const view = await it.live()
      end(view.webContents)
      await wait(2_000)
      expect(it.phases()).toEqual(["connecting", "live", "lost"])
      expect(view.visible).toBe(false)
      it.panes.close(as(it.window), RUN)
      expect(it.window.children).toEqual([])
    }
  })

  test("a cancelled load or a frame's failure is not the page's", async () => {
    const it = world()
    const page = (await it.live()).webContents
    page.emit("did-fail-load", {}, -3, "ERR_ABORTED", ORIGIN, true)
    page.emit("did-fail-load", {}, -105, "ERR_NAME_NOT_RESOLVED", ORIGIN, false)
    await wait(2_000)
    expect(it.phases()).toEqual(["connecting", "live"])
  })

  test("twenty seconds of connecting is lost, whether or not the page ever loaded", async () => {
    for (const loads of [true, false]) {
      const it = world()
      await it.open()
      if (loads) it.views[0]!.webContents.emit("dom-ready")
      await wait(19_900)
      expect(it.phases()).toEqual(["connecting"])
      await wait(200)
      expect(it.phases()).toEqual(["connecting", "lost"])
    }
    const it = world()
    await it.live()
    await wait(60_000)
    expect(it.phases()).toEqual(["connecting", "live"])
  })
})

describe("closing", () => {
  test("a new open replaces the run's view: the old page closes, and the app's last word on showing it holds", async () => {
    const it = world()
    const first = await it.live()
    await it.open("control")
    const second = it.views[1]!
    expect(it.window.children).toEqual([second])
    await wait()
    expect(first.webContents.destroyed).toBe(true)
    expect(first.webContents.session.cleared).toBe(1)
    expect(it.rules.map((rule) => rule.view)).toEqual([second.webContents])
    second.webContents.status = ""
    second.webContents.emit("dom-ready")
    await wait()
    expect(second.visible).toBe(true)
    // The old page's end is not the new one's.
    expect(it.events.map((event) => event.state)).toEqual([
      { id: RUN, mode: "view", phase: "connecting" },
      { id: RUN, mode: "view", phase: "live" },
      { id: RUN, mode: "control", phase: "connecting" },
      { id: RUN, mode: "control", phase: "live" },
    ])
  })

  test("another run in the same window has its own view", async () => {
    const it = world()
    const first = await it.live()
    const second = await it.live("view", OTHER_RUN)
    expect(second.partition).not.toBe(first.partition)
    it.panes.close(as(it.window), RUN)
    await wait()
    expect(it.window.children).toEqual([second])
    expect([first.webContents.destroyed, second.webContents.destroyed]).toEqual([true, false])
    expect(second.visible).toBe(true)
  })

  test("the page's rules stay on until it is gone, then its storage is cleared", async () => {
    const it = world()
    const view = await it.live()
    it.panes.close(as(it.window), RUN)
    expect(it.window.children).toEqual([])
    expect(it.rules).toHaveLength(1)
    expect(view.webContents.session.cleared).toBe(0)
    await wait()
    expect(it.rules).toEqual([])
    expect(view.webContents.session.cleared).toBe(1)
    const said = it.events.length
    await wait(60_000)
    expect(it.events).toHaveLength(said)
  })

  test("the window closing, or its page reloading or crashing, closes every view of it", async () => {
    const ends: ((window: FakeWindow) => void)[] = [
      (window) => window.close(),
      (window) => window.page.emit("did-navigate"),
      (window) => window.page.emit("did-fail-provisional-load", {}, -105, "", "", true),
      (window) => window.page.emit("render-process-gone"),
    ]
    for (const end of ends) {
      const it = world()
      await it.live()
      await it.live("control", OTHER_RUN)
      // A frame of the page, and a navigation that starts and is then cancelled, leave the page where it is.
      it.window.page.emit("did-fail-provisional-load", {}, -105, "", "", false)
      it.window.page.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false })
      await wait()
      expect(it.views.map((view) => view.webContents.destroyed)).toEqual([false, false])
      const said = it.events.length
      end(it.window)
      await wait()
      expect(it.views.map((view) => [view.webContents.destroyed, view.webContents.session.cleared])).toEqual([
        [true, 1],
        [true, 1],
      ])
      expect(it.rules).toEqual([])
      expect(it.events).toHaveLength(said)
      expect(it.window.listening()).toEqual([])
    }
  })

  test("two windows on one run have a session each and leave each other alone", async () => {
    const it = world()
    const second = it.second()
    const mine = await it.live()
    const theirs = await it.live("view", RUN, second)
    expect(mine.partition).not.toBe(theirs.partition)
    it.place(false, BOUNDS, RUN, second)
    expect([mine.visible, theirs.visible]).toEqual([true, false])
    second.close()
    await wait()
    expect([mine.webContents.destroyed, theirs.webContents.destroyed]).toEqual([false, true])
    expect([mine.webContents.session.cleared, theirs.webContents.session.cleared]).toEqual([0, 1])
    expect(mine.visible).toBe(true)
    expect(it.events.map((event) => event.window)).toEqual([it.window.id, it.window.id, second.id, second.id])
  })

  test("opening and closing many times leaves one set of listeners, then none", async () => {
    const it = world()
    for (let round = 0; round < 30; round += 1) {
      await it.live()
      expect(it.window.listening()).toEqual([1, 1, 1, 1])
    }
    for (let round = 0; round < 30; round += 1) {
      it.panes.close(as(it.window), RUN)
      await it.live("control")
      expect(it.window.listening()).toEqual([1, 1, 1, 1])
    }
    it.panes.close(as(it.window), RUN)
    await wait()
    expect(it.window.listening()).toEqual([])
    expect(it.rules).toEqual([])
    expect(jest.getTimerCount()).toBe(0)
  })
})

describe("the keyboard", () => {
  test("watching: the view gives focus back, and no key reaches the page", async () => {
    const it = world()
    const page = (await it.live()).webContents
    page.focused = true
    page.emit("focus")
    await wait()
    expect(it.window.focusCalls).toBe(1)
    expect(page.ignoresMenu).toBe(false)
    expect(page.press({ key: "a", code: "KeyA" })).toBe(true)
    expect(page.press({ type: "keyUp", key: "a", code: "KeyA" })).toBe(true)
    expect(page.press({ key: "0", code: "Digit0", meta: true, alt: true })).toBe(true)
    expect(it.events.some((event) => event.state.returned)).toBe(false)

    // With the person in another app, handing it back would bring Vector to the front.
    it.window.active = false
    page.emit("focus")
    await wait()
    expect(it.window.focusCalls).toBe(1)
  })

  test("the app can give the screen the keyboard only in control, on show, and in front", async () => {
    const it = world()
    const focus = (id: unknown = RUN) => it.panes.focus(as(it.window), id)
    const onCanvas = (page: FakeContents) => page.scripts.filter((code) => code.includes(".focus()")).length
    const watched = (await it.live()).webContents
    focus()
    expect([watched.focused, onCanvas(watched)]).toEqual([false, 0])

    const page = (await it.live("control")).webContents
    it.place(false)
    focus()
    it.place(true)
    it.window.active = false
    focus()
    it.window.active = true
    focus(OTHER_RUN)
    focus({})
    it.panes.focus(null, RUN)
    expect([page.focused, onCanvas(page)]).toEqual([false, 0])
    focus()
    expect([page.focused, onCanvas(page)]).toEqual([true, 1])

    // The Enter that asked for it is still down: its repeats do not type there. A key pressed there repeats as usual.
    const press = (key: string, code: string, isAutoRepeat = false) => page.press({ key, code, isAutoRepeat })
    expect([press("Enter", "Enter", true), press("Enter", "Enter", true)]).toEqual([true, true])
    expect(page.press({ type: "keyUp", key: "Enter", code: "Enter" })).toBe(false)
    expect([press("Enter", "Enter"), press("Enter", "Enter", true)]).toEqual([false, false])
  })

  test("in control: a click keeps the keyboard there, and every key and menu shortcut is the computer's", async () => {
    const it = world()
    const page = (await it.live("control")).webContents
    expect(page.ignoresMenu).toBe(true)
    page.emit("focus")
    await wait()
    expect(it.window.focusCalls).toBe(0)
    for (const input of [
      { key: "a", code: "KeyA" },
      { key: "Escape", code: "Escape" },
      { key: "q", code: "KeyQ", meta: true },
      { key: "0", code: "Digit0" },
      { key: "0", code: "Digit0", meta: true },
      { key: "0", code: "Digit0", control: true, alt: true },
      { key: "0", code: "Numpad0", meta: true, alt: true },
      { key: "º", code: "Digit0", alt: true },
      { type: "keyUp", key: "º", code: "Digit0", meta: true, alt: true },
    ])
      expect([input, page.press(input)]).toEqual([input, false])
    expect(it.phases()).toEqual(["connecting", "live"])
  })

  test("in control, the side panel's shortcut returns the keyboard, by the key's place and once", async () => {
    const mac = world("darwin")
    const page = (await mac.live("control")).webContents
    expect(page.press({ key: "º", code: "Digit0", meta: true, alt: true })).toBe(true)
    expect(mac.window.focusCalls).toBe(1)
    expect(mac.events.at(-1)?.state).toEqual({ id: RUN, mode: "control", phase: "live", returned: true })
    expect(page.press({ key: "º", code: "Digit0", meta: true, alt: true, isAutoRepeat: true })).toBe(true)
    page.status = "The session ended."
    await wait(2_000)
    expect(mac.events.slice(-2).map((event) => event.state)).toEqual([
      { id: RUN, mode: "control", phase: "live", returned: true },
      { id: RUN, mode: "control", phase: "ended" },
    ])
    for (const platform of ["win32", "linux"] as const) {
      const it = world(platform)
      const screen = (await it.live("control")).webContents
      expect(screen.press({ key: "º", code: "Digit0", meta: true, alt: true })).toBe(false)
      expect(screen.press({ key: "0", code: "Digit0", control: true })).toBe(false)
      expect(screen.press({ key: ")", code: "Digit0", control: true, shift: true })).toBe(true)
      expect(screen.press({ key: "0", code: "Digit0", control: true, alt: true })).toBe(true)
      expect(it.events.filter((event) => event.state.returned)).toHaveLength(2)
    }
  })

  test("a screen that is not on show takes no key, and gives the keyboard back as it goes", async () => {
    const it = world()
    const page = (await it.live("control")).webContents
    page.focused = true
    it.place(false)
    expect(it.window.focusCalls).toBe(1)
    expect(page.press({ key: "a", code: "KeyA" })).toBe(true)
    page.emit("focus")
    await wait()
    expect(it.window.focusCalls).toBe(2)
    it.place(true)
    page.focused = true
    it.panes.close(as(it.window), RUN)
    expect(it.window.focusCalls).toBe(3)

    // Control that ends while the person is in another app does not bring Vector to the front.
    const away = world()
    const screen = (await away.live("control")).webContents
    screen.focused = true
    away.window.active = false
    screen.status = HANDED_BACK
    await wait(2_000)
    expect(away.phases().at(-1)).toBe("handed-back")
    expect(away.window.focusCalls).toBe(0)
  })

  test("a key held as the keyboard leaves is let go on the computer, in control only", async () => {
    const released = (page: FakeContents) => page.scripts.filter((code) => code.includes('"keyup"')).length
    const keys = (page: FakeContents) => /of (\[.*?\])\)/.exec(page.scripts.at(-1) ?? "")?.[1]
    const it = world()
    const watched = (await it.live()).webContents
    watched.emit("blur")
    expect(released(watched)).toBe(0)
    const page = (await it.live("control")).webContents
    page.press({ key: "X", code: "KeyX", shift: true })
    page.press({ key: "ArrowDown", code: "ArrowDown" })
    page.press({ type: "keyUp", key: "x", code: "KeyX" })
    page.emit("blur")
    expect(released(page)).toBe(1)
    expect(JSON.parse(keys(page) ?? "[]")).toEqual(["Control", "Shift", "Alt", "Meta", "ArrowDown"])
    page.emit("blur")
    expect(JSON.parse(keys(page) ?? "[]")).toEqual(["Control", "Shift", "Alt", "Meta"])
    it.panes.close(as(it.window), RUN)
    await wait()
    page.emit("blur")
    expect(released(page)).toBe(2)
  })
})

test("the app reaches the pane only through the guarded channels, and hears only its state", async () => {
  const [main, preload] = await Promise.all([
    Bun.file(join(import.meta.dir, "ipc.ts")).text(),
    Bun.file(join(import.meta.dir, "../preload/index.ts")).text(),
  ])
  expect(main).toMatch(/\bhandle\("hosted-pane-open"/)
  expect(main).toMatch(/\bon\("hosted-pane-place"/)
  expect(main).toMatch(/\bon\("hosted-pane-focus"/)
  expect(main).toMatch(/\bon\("hosted-pane-close"/)
  expect(main).not.toMatch(/ipcMain\.(?:on|handle)\(\s*"hosted-pane/)
  expect(preload).toContain('ipcRenderer.invoke("hosted-pane-open", input)')
  expect(preload).toContain('ipcRenderer.removeListener("hosted-pane-changed", handler)')
})
