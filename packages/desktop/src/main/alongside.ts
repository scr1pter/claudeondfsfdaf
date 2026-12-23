import type { ComputerOverlayLayout } from "@vectordevai/app/computer/overlay-layout"
import { Computer } from "@vectordevai/schema/computer"
import { alongsideBounds, sameBounds } from "./alongside-layout"

type Rect = ComputerOverlayLayout.Rect

export type AlongsideWindow = {
  /** The main window's own id, which outlives a restart. */
  id: string
  isDestroyed(): boolean
  /** Not full screen, maximized or minimized. */
  isNormal(): boolean
  getBounds(): Rect
  setBounds(bounds: Rect): void
  /** Calls back once, when the window next leaves full screen, or is unmaximized or brought back. */
  whenNormal(callback: () => void): void
}

/** Written before the window moves, so a crash, a quit or a closed window can still give the old size back. */
export type AlongsideSaved = { before: Rect; docked: Rect }

/** One record per main window: a minimized window may still wait for its old size while another one docks. */
export type AlongsideStore = {
  read(windowID: string): AlongsideSaved | undefined
  write(windowID: string, value: AlongsideSaved | undefined): void
}

/**
 * The phases a docked window stays docked in. Anything else ends the run. A handoff keeps it too: the person is about
 * to act in the other app, and Vector's window must neither move under the pointer nor cover that app again.
 */
const STAYS = new Set<Computer.ComputerPhase>(["working", "asking", "handoff", "paused", "waiting"])

/**
 * Sets Vector's window beside the app that computer use works in, once per run, and puts it back when the run ends. It
 * only ever moves Vector's own window, and it leaves a window alone that the person moved in the meantime.
 */
export function createAlongside(deps: {
  window(): AlongsideWindow | undefined
  /** The window of the app in use, in screen points. */
  target(state: Computer.ComputerState): Promise<Rect | undefined>
  workArea(target: Rect): Rect
  /** The look the run with this lease has. */
  skin(lease: number): Computer.Appearance
  saved: AlongsideStore
}) {
  const run: {
    lease?: number
    state?: Computer.ComputerState
    asked?: string
    measured: boolean
    docked?: AlongsideWindow
    closed: boolean
  } = {
    measured: false,
    closed: false,
  }

  function restore() {
    const window = run.docked
    run.docked = undefined
    if (window) putBack(window)
  }

  function putBack(window: AlongsideWindow) {
    // A closed window keeps its record: createMainWindow gives the size back when it opens again.
    if (window.isDestroyed()) return
    const saved = deps.saved.read(window.id)
    if (!saved) return
    // Minimized, maximized or full screen, it still has the docked size underneath: put it back once that shows.
    if (!window.isNormal()) return window.whenNormal(() => run.docked?.id === window.id || putBack(window))
    if (sameBounds(window.getBounds(), saved.docked)) window.setBounds(saved.before)
    deps.saved.write(window.id, undefined)
  }

  async function dock(state: Computer.ComputerState) {
    const target = await deps.target(state).catch(() => undefined)
    if (run.closed || run.measured || run.lease !== state.lease) return
    // The person may have taken over, or been asked something, while the app was looked up: nothing moves under their
    // pointer. The next background step looks again.
    if (!run.state || !docks(run.state)) {
      run.asked = undefined
      return
    }
    if (!target) return
    run.measured = true
    const window = deps.window()
    if (!window || window.isDestroyed()) return
    const before = window.getBounds()
    const docked = alongsideBounds({
      window: before,
      target,
      workArea: deps.workArea(target),
      normal: window.isNormal(),
    })
    if (!docked) return
    deps.saved.write(window.id, { before, docked })
    window.setBounds(docked)
    run.docked = window
    // The system may round or limit a size; what it settled on is what "not moved since" compares with.
    deps.saved.write(window.id, { before, docked: window.getBounds() })
  }

  function docks(state: Computer.ComputerState) {
    return state.phase === "working" && state.mode === "background" && deps.skin(state.lease) === "signature"
  }

  return {
    state(state: Computer.ComputerState) {
      if (run.closed) return
      run.state = state
      if (run.lease !== state.lease || !STAYS.has(state.phase)) restore()
      if (run.lease !== state.lease) Object.assign(run, { lease: state.lease, asked: undefined, measured: false })
      // A run that ended does not dock again.
      if (!STAYS.has(state.phase)) run.measured = true
      const app = state.apps.at(-1)?.key
      if (run.measured || !docks(state) || !app || run.asked === app) return
      run.asked = app
      void dock(state)
    },
    restore,
    dispose() {
      restore()
      run.closed = true
    },
  }
}

/** A saved record as the store gives it back, or nothing when any part of it is not what was written. */
export function readAlongside(value: unknown): AlongsideSaved | undefined {
  if (!value || typeof value !== "object" || !("before" in value) || !("docked" in value)) return undefined
  if (!isRect(value.before) || !isRect(value.docked)) return undefined
  return { before: value.before, docked: value.docked }
}

/**
 * The size a main window had before a run, when it last closed still docked; nothing when its own is right. The record
 * stays until the caller has the old size on disk (see createMainWindow).
 */
export function reopenedBounds(id: string, bounds: Rect, saved: AlongsideStore) {
  const record = saved.read(id)
  if (!record) return undefined
  if (sameBounds(bounds, record.docked)) return record.before
  saved.write(id, undefined)
  return undefined
}

function isRect(value: unknown): value is Rect {
  return (
    !!value &&
    typeof value === "object" &&
    "x" in value &&
    "y" in value &&
    "width" in value &&
    "height" in value &&
    [value.x, value.y, value.width, value.height].every(Number.isFinite) &&
    Number(value.width) > 0 &&
    Number(value.height) > 0
  )
}
