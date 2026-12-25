import type { BrowserWindow, Input, WebContents, WebContentsView, WebPreferences } from "electron"
import {
  liveViewPartition,
  liveViewTarget,
  liveViewWindowOptions,
  NOT_OPENED,
  type HostedActionResult,
  type LiveViewTarget,
} from "./hosted-client"
import { setNativeView } from "./native-views"

// The Cloud computer pane (U49.1): the live view beside the chat instead of in its own window (hosted-window.ts). The
// app names a run and a rectangle; the main process asks for the link, places a native view over that rectangle and
// says which phase the screen is in. The app never gets the link, the computer's address or a word of its page.
//
// One view per window and run, each on an in-memory session of its own, so the separate window and a second app window
// on the same run never touch each other's. The view shows only while the app asked for it and the screen is live.
// Electron is reached through `deps` (hostedPanes in hosted-window.ts), so tests need no Electron process.

/** The app's own CSS pixels. */
export type PaneBounds = { x: number; y: number; width: number; height: number }
export type PanePhase = "connecting" | "live" | "handed-back" | "ended" | "expired" | "lost"
export type HostedPaneState = {
  id: string
  mode: "view" | "control"
  phase: PanePhase
  /** The side panel's shortcut was pressed on the screen, so the app has the keyboard again. Only in that one event. */
  returned?: boolean
}

/** Everything the viewer page says in `#status` (packages/hosted-computer/image/viewer.html and viewer.js). */
export const VIEWER_SENTENCES: ReadonlyMap<string, PanePhase> = new Map([
  ["Connecting…", "connecting"],
  ["", "live"],
  ["Control went back to Vector's agent. Open the live view again to watch.", "handed-back"],
  ["The session ended.", "ended"],
  ["This live view link has expired or was already used. Open the live view again from Vector.", "expired"],
  ["This live view link has no pass. Open the live view again from Vector.", "expired"],
  ["The live view closed.", "lost"],
])

/** Only the viewer page's own fixed sentences count; any other text is "lost". */
export function panePhase(status: string): PanePhase {
  return VIEWER_SENTENCES.get(status) ?? "lost"
}

const RUN = /^hs_[a-z2-7]{26}$/
const CONNECTING_MS = 500
const LIVE_MS = 2_000
const PATIENCE_MS = 20_000
// Any world but the page's own (0) and Electron's (999); the other browsers' worlds are 1291, 1292 and 1301.
const WORLD = 1_311
const READ_STATUS = `document.getElementById("status")?.textContent.slice(0, 200)`
const MODIFIERS = ["Control", "Shift", "Alt", "Meta"]
// The page hears no key-up once the keyboard has left it, and the computer would keep a held key pressed.
const releaseKeys = (
  held: Iterable<string>,
) => `for (const key of ${JSON.stringify([...new Set([...MODIFIERS, ...held])])})
  document.getElementById("screen")?.dispatchEvent(new KeyboardEvent("keyup", { key }))`
// The page takes keys on its canvas only.
const FOCUS_SCREEN = `document.getElementById("screen")?.focus()`
// The screen alone. The page works out the pointer from the canvas's box, so a canvas that fills the view stays exact.
const SCREEN_ONLY = `
  header { display: none !important; }
  #frame { padding: 0 !important; }
  canvas {
    width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important;
    border: 0 !important; border-radius: 0 !important;
  }
`

type Pane = {
  readonly owner: BrowserWindow
  readonly id: string
  readonly mode: LiveViewTarget["mode"]
  bounds: PaneBounds
  /** What the app last asked for; the view also waits for the phase to be live. */
  visible: boolean
  phase: PanePhase
  closed: boolean
  screen?: { readonly view: WebContentsView; readonly contents: WebContents; shown: boolean }
  poll?: ReturnType<typeof setTimeout>
  patience?: ReturnType<typeof setTimeout>
}

export function createHostedPanes(deps: {
  /** Whether this is the packaged app, which has no developer tools for the page. */
  readonly packaged: boolean
  readonly platform?: NodeJS.Platform
  create(preferences: WebPreferences): WebContentsView
  /** Puts the live view window's rules on the page (hardenLiveView); the result runs once the page is gone. */
  register(contents: WebContents, origin: string): () => void
  changed(owner: WebContents, state: HostedPaneState): void
}) {
  const owners = new Map<BrowserWindow, { readonly panes: Map<string, Pane>; unwatch(): void }>()

  // A window's panes, with one set of listeners on the window for as long as it has any.
  const panesOf = (owner: BrowserWindow) => {
    const known = owners.get(owner)
    if (known) return known.panes
    const contents = owner.webContents
    const panes = new Map<string, Pane>()
    const stop = () => panes.forEach(close)
    // The app's page is replaced only by a navigation that commits, or by an error page (as in deep-link-queue.ts).
    // did-start-navigation also comes for one that is then cancelled, and the page would keep an empty frame.
    const failed = (_event: unknown, _code: number, _description: string, _url: string, main: boolean) => {
      if (main) stop()
    }
    owner.on("closed", stop)
    contents.on("did-navigate", stop)
    contents.on("did-fail-provisional-load", failed)
    contents.on("render-process-gone", stop)
    owners.set(owner, {
      panes,
      unwatch() {
        owner.removeListener("closed", stop)
        contents.removeListener("did-navigate", stop)
        contents.removeListener("did-fail-provisional-load", failed)
        contents.removeListener("render-process-gone", stop)
      },
    })
    return panes
  }

  const report = (pane: Pane, extra: { returned?: true } = {}) =>
    deps.changed(pane.owner.webContents, { id: pane.id, mode: pane.mode, phase: pane.phase, ...extra })

  const settle = (pane: Pane, phase: PanePhase) => {
    // The page never connects twice, so "connecting" is only where it starts, and every phase after "live" is final.
    if (pane.closed || phase === pane.phase || phase === "connecting" || final(pane.phase)) return
    pane.phase = phase
    clearTimeout(pane.patience)
    if (final(phase)) clearTimeout(pane.poll)
    arrange(pane)
    report(pane)
  }

  const show = (pane: Pane, input: LiveViewTarget) => {
    const target = liveViewTarget(input)
    if (pane.closed || !target || target.session !== pane.id || target.mode !== pane.mode) return
    const view = deps.create({
      ...liveViewWindowOptions(pane.mode, pane.id, deps.packaged).webPreferences,
      partition: `${liveViewPartition(pane.id)}-pane-${pane.owner.id}`,
      // It opens, and opens again by itself, while the person types in the chat.
      focusOnNavigation: false,
    })
    const contents = view.webContents
    const session = contents.session
    const screen = { view, contents, shown: false }
    pane.screen = screen
    const unregister = deps.register(contents, target.origin)
    contents.once("destroyed", () => {
      unregister()
      void session.clearStorageData().catch(() => undefined)
      settle(pane, "lost")
    })
    contents.on("render-process-gone", () => settle(pane, "lost"))
    contents.on("did-fail-load", (_event, code, _description, _url, main) => {
      if (main && code !== -3) settle(pane, "lost")
    })
    const read = () => {
      clearTimeout(pane.poll)
      if (pane.closed || final(pane.phase)) return
      pane.poll = setTimeout(read, pane.phase === "connecting" ? CONNECTING_MS : LIVE_MS)
      // A read that fails, or finds no status, says nothing: a page that is really gone has its own events above.
      void contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: READ_STATUS }]).then(
        (status: unknown) => {
          if (typeof status === "string") settle(pane, panePhase(status))
        },
        () => undefined,
      )
    }
    contents.on("dom-ready", () => {
      void contents.insertCSS(SCREEN_ONLY).catch(() => undefined)
      read()
    })
    const held = new Map<string, string>()
    contents.setIgnoreMenuShortcuts(pane.mode === "control")
    contents.on("focus", () => {
      if (pane.mode === "control" && screen.shown) return
      // After this event: Chromium ignores a change of focus asked for while it is still making one.
      setTimeout(() => {
        // Focusing the app also brings its window forward, so only when it is there.
        if (!pane.closed && pane.owner.isFocused()) pane.owner.webContents.focus()
      }, 0)
    })
    contents.on("blur", () => {
      if (pane.closed || pane.mode === "view" || contents.isDestroyed()) return
      void contents
        .executeJavaScriptInIsolatedWorld(WORLD, [{ code: releaseKeys(held.values()) }])
        .catch(() => undefined)
      held.clear()
    })
    contents.on("before-input-event", (event, input) => {
      if (pane.mode === "view" || !screen.shown) return event.preventDefault()
      if (!togglesSidePanel(input, deps.platform ?? process.platform)) {
        // The key that gave the screen the keyboard (Enter) may still be down: its repeats are no presses of their own.
        if (input.type === "keyDown" && input.isAutoRepeat && !held.has(input.code)) return event.preventDefault()
        // By the key's place: with Shift let go first, the character is another one by the time the key comes up.
        if (input.type === "keyDown") held.set(input.code, input.key)
        if (input.type === "keyUp") held.delete(input.code)
        return
      }
      event.preventDefault()
      if (input.isAutoRepeat || pane.closed) return
      pane.owner.webContents.focus()
      report(pane, { returned: true })
    })
    view.setBackgroundColor("#1f182d")
    view.setBorderRadius(8)
    view.setVisible(false)
    pane.owner.contentView.addChildView(view)
    arrange(pane)
    pane.patience = setTimeout(() => settle(pane, "lost"), PATIENCE_MS)
    report(pane)
    void contents.loadURL(target.url).catch(() => undefined)
  }

  const close = (pane: Pane) => {
    if (pane.closed) return
    pane.closed = true
    clearTimeout(pane.poll)
    clearTimeout(pane.patience)
    const entry = owners.get(pane.owner)
    // The pane that replaced this one keeps its place.
    if (entry?.panes.get(pane.id) === pane) entry.panes.delete(pane.id)
    if (entry?.panes.size === 0) {
      entry.unwatch()
      owners.delete(pane.owner)
    }
    if (!pane.screen) return
    if (!pane.owner.isDestroyed()) {
      returnKeyboard(pane)
      pane.owner.contentView.removeChildView(pane.screen.view)
    }
    setNativeView(pane.screen.view, undefined)
    // Its rules stay on until the page is gone ("destroyed"), so nothing it sends as it closes goes around them.
    if (!pane.screen.contents.isDestroyed()) pane.screen.contents.close()
  }

  const find = (owner: BrowserWindow | null, id: unknown) =>
    owner && typeof id === "string" ? owners.get(owner)?.panes.get(id) : undefined

  return {
    /**
     * Shows a run's screen in a window. `link` asks for the viewer link and hands it to its argument (paneView in
     * hosted-client.ts). The run's previous view closes at once, since a link works once. Until the link arrives,
     * `place` and `close` apply to the view to come: one that is closed, replaced or whose window is gone or reloaded
     * by then is never made. The answer is `link`'s, or a refusal; malformed input is refused without calling `link`.
     */
    async open(
      owner: BrowserWindow | null,
      input: unknown,
      link: (open: (target: LiveViewTarget) => void) => Promise<HostedActionResult>,
    ): Promise<HostedActionResult> {
      const refused = { ok: false, message: NOT_OPENED } as const
      const asked = readInput(input)
      if (!owner || owner.isDestroyed() || !asked) return refused
      if (asked.mode !== "view" && asked.mode !== "control") return refused
      const panes = panesOf(owner)
      const previous = panes.get(asked.id)
      const pane: Pane = {
        owner,
        id: asked.id,
        mode: asked.mode,
        bounds: asked.bounds,
        // The app says "visible" once, not again for every new link.
        visible: previous?.visible ?? false,
        phase: "connecting",
        closed: false,
      }
      panes.set(pane.id, pane)
      if (previous) close(previous)
      const result = await link((target) => show(pane, target)).catch(() => {
        close(pane)
        return refused
      })
      if (pane.closed || pane.screen) return result
      close(pane)
      return result.ok ? refused : result
    },
    /** Moves, shows or hides a run's view. Ignored when malformed, or when the run is not open in this window. */
    place(owner: BrowserWindow | null, input: unknown) {
      const asked = readInput(input)
      const pane = asked && find(owner, asked.id)
      if (!pane || typeof asked.visible !== "boolean") return
      pane.bounds = asked.bounds
      pane.visible = asked.visible
      arrange(pane)
    },
    /** Gives a run's screen the keyboard, for a person without a mouse: only in control, and only while it shows. */
    focus(owner: BrowserWindow | null, id: unknown) {
      const pane = find(owner, id)
      if (!pane?.screen?.shown || pane.mode !== "control" || !pane.owner.isFocused()) return
      pane.screen.contents.focus()
      void pane.screen.contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: FOCUS_SCREEN }]).catch(() => undefined)
    },
    close(owner: BrowserWindow | null, id: unknown) {
      const pane = find(owner, id)
      if (pane) close(pane)
    },
    closeAll(owner: BrowserWindow) {
      owners.get(owner)?.panes.forEach(close)
    },
  }
}

const final = (phase: PanePhase) => phase !== "connecting" && phase !== "live"

function arrange(pane: Pane) {
  if (!pane.screen) return
  const area = windowArea(pane.owner, pane.bounds)
  const shown = pane.visible && pane.phase === "live" && area !== undefined
  if (area) pane.screen.view.setBounds(area)
  if (shown === pane.screen.shown) return
  pane.screen.shown = shown
  if (!shown) returnKeyboard(pane)
  if (shown) setNativeView(pane.screen.view, pane.owner)
  pane.screen.view.setVisible(shown)
  if (!shown) setNativeView(pane.screen.view, undefined)
}

// A view that goes takes the keyboard with it. Focusing the app also brings its window forward, so only when it is there.
function returnKeyboard(pane: Pane) {
  if (!pane.screen || pane.screen.contents.isDestroyed()) return
  if (pane.screen.contents.isFocused() && pane.owner.isFocused()) pane.owner.webContents.focus()
}

/** The app's CSS pixels as the window's, cut to the window; undefined when nothing is left to show. */
function windowArea(owner: BrowserWindow, bounds: PaneBounds) {
  const zoom = owner.webContents.getZoomFactor()
  const window = owner.getContentBounds()
  const left = Math.round(bounds.x * zoom)
  const top = Math.round(bounds.y * zoom)
  const x = Math.max(0, left)
  const y = Math.max(0, top)
  const width = Math.min(window.width, left + Math.round(bounds.width * zoom)) - x
  const height = Math.min(window.height, top + Math.round(bounds.height * zoom)) - y
  return width > 0 && height > 0 ? { x, y, width, height } : undefined
}

/**
 * The side panel's shortcut, digit 0, by the key's place: Option changes its character. Everything else a person in
 * control types is the cloud computer's.
 */
function togglesSidePanel(input: Input, platform: NodeJS.Platform) {
  if (input.type !== "keyDown" || input.code !== "Digit0") return false
  if (platform === "darwin") return input.meta && input.alt && !input.control && !input.shift
  return input.control && !input.meta && input.alt !== input.shift
}

function readInput(input: unknown) {
  const value = input && typeof input === "object" ? (input as Record<string, unknown>) : {}
  const bounds = readBounds(value.bounds)
  if (typeof value.id !== "string" || !RUN.test(value.id) || !bounds) return undefined
  return { id: value.id, bounds, mode: value.mode, visible: value.visible }
}

function readBounds(input: unknown): PaneBounds | undefined {
  const value = input && typeof input === "object" ? (input as Record<string, unknown>) : {}
  if (!finite(value.x) || !finite(value.y) || !finite(value.width) || !finite(value.height)) return undefined
  return { x: value.x, y: value.y, width: value.width, height: value.height }
}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)
