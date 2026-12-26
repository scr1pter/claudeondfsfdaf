// The Signature sidebar's state: expanded (300), rail (52) or hidden (0), plus the expanded width. One persisted store,
// Persist.global("shell.sidebar"), created once by <SignatureStores/> (frame/stores.tsx). Pure helpers are exported for
// tests. Web keeps it in localStorage["vector.global.dat:shell.sidebar"]; desktop in vector.global.dat.
import type { FrameSidebarMode } from "../registry/context"

export type SidebarMode = FrameSidebarMode
export type SidebarState = {
  mode: SidebarMode
  /** Expanded width. SIDEBAR_EXPANDED until a resize; clamped to [SIDEBAR_MIN, SIDEBAR_MAX]. `drawnSidebarWidth` draws it. */
  width: number
  /** What collapsing goes back to: the board's toggle returns to the last collapsed mode. */
  collapsed: "rail" | "hidden"
  /** True once the old frame's width was looked at (`migratedWidth`). */
  carried: boolean
  /** The width the sidebar started at when `startedWidth` last looked: without it an earlier start may stand in `width`. */
  start?: number
}

export const SIDEBAR_KEY = "shell.sidebar"
/** The localStorage name the web build uses (tools and specs seed it). */
export const SIDEBAR_STORAGE_KEY = `vector.global.dat:${SIDEBAR_KEY}`
export const SIDEBAR_EXPANDED = 300
export const SIDEBAR_RAIL = 52
export const SIDEBAR_MIN = 228
export const SIDEBAR_MAX = 460
/** What a resize leaves the chat area at least (specs/1-concept.md 5.7). */
export const SIDEBAR_CHAT_MIN = 420
/** Below this window width the full sidebar shows as the rail, until it is opened there by hand (7.3). */
export const SIDEBAR_NARROW = 640
/** ← and → on the resize handle. */
export const SIDEBAR_STEP = 16
/**
 * Where a dragged edge changes mode, in px from the window's left. Each pair is 12 px apart, so a pointer resting on
 * a boundary does not flicker: below `railIn` a full sidebar snaps to the rail and only from `railOut` is it full
 * again; below `hideIn` the rail hides and only from `hideOut` is it back.
 */
export const SIDEBAR_SNAP = { railIn: 168, railOut: 180, hideIn: 20, hideOut: 32 }
/** The old frame's width key and default (layout-new.tsx). */
export const LEGACY_WIDTH_KEY = "vector.navigation-width.v1"
export const LEGACY_DEFAULT_WIDTH = 320

export const defaultSidebarState = (): SidebarState => ({
  mode: "expanded",
  width: SIDEBAR_EXPANDED,
  collapsed: "hidden",
  carried: false,
})

export const clampSidebarWidth = (width: number) =>
  Number.isFinite(width) ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(width))) : SIDEBAR_EXPANDED

/** The width the full sidebar is drawn with in a window this wide. What is stored stays: a wider window has it again. */
export const drawnSidebarWidth = (width: number, viewport: number) =>
  Math.min(clampSidebarWidth(width), Math.max(SIDEBAR_MIN, viewport - SIDEBAR_CHAT_MIN))

/** The column the sidebar takes and the stage's left edge, in px. */
export function sidebarColumnWidth(state: Pick<SidebarState, "mode" | "width">) {
  if (state.mode === "rail") return SIDEBAR_RAIL
  if (state.mode === "hidden") return 0
  return clampSidebarWidth(state.width)
}

/**
 * Header row 1 left padding: 20 beside the sidebar; the Mac's own buttons reach over the rail's edge, and with the
 * sidebar hidden they stand before the three buttons in its place, which take 96 with their gap (12 before them where
 * the window draws none).
 */
export function headerPaddingLeft(mode: SidebarMode) {
  if (mode === "hidden") return "calc(max(12px, var(--vxs-window-left, 0px)) + 96px)"
  return mode === "rail" ? `max(20px, calc(var(--vxs-window-left, 0px) - ${SIDEBAR_RAIL}px))` : "20px"
}

/** ⌘B: expanded goes to the last collapsed mode, rail and hidden go back to expanded. */
export function toggledSidebar(
  state: Pick<SidebarState, "mode" | "collapsed">,
): Pick<SidebarState, "mode" | "collapsed"> {
  if (state.mode === "expanded") return { mode: state.collapsed, collapsed: state.collapsed }
  return { mode: "expanded", collapsed: state.mode }
}

/**
 * The width to carry over from the old frame. Its default (320) is not a choice the user made, so it maps to
 * the new default; a width the user dragged to is kept (clamped).
 */
export function migratedWidth(raw: string | null | undefined): number | undefined {
  if (!raw) return
  const value = Number(raw)
  if (!Number.isFinite(value) || value === LEGACY_DEFAULT_WIDTH) return
  return clampSidebarWidth(value)
}

/** Widths the new design started at before this one. The store of an earlier build holds them although nobody chose them. */
const EARLIER_STARTS = [264, 383]

/** The width a store without `start` begins with, given what the old frame's store says. */
export function startedWidth(state: Pick<SidebarState, "width" | "carried">, legacy: string | null | undefined) {
  const own = migratedWidth(legacy)
  if (!state.carried) return own ?? (state.width === 264 ? SIDEBAR_EXPANDED : state.width)
  return EARLIER_STARTS.includes(state.width) && own !== state.width ? SIDEBAR_EXPANDED : state.width
}

export const isSidebarMode = (value: unknown): value is SidebarMode =>
  value === "expanded" || value === "rail" || value === "hidden"

/** The widest a resize goes, with `reserved` px of the stage taken by what stands beside the chat. */
export function sidebarCeiling(viewport: number, reserved: number) {
  return Math.min(SIDEBAR_MAX, Math.floor(viewport - SIDEBAR_CHAT_MIN - reserved))
}

/**
 * What a drag shows with the sidebar's edge at `edge` px, coming from `from` (the mode on screen). A full width stays
 * between SIDEBAR_MIN and `ceiling`; when not even SIDEBAR_MIN fits, a rail or hidden sidebar is not dragged open.
 */
export function draggedSidebar(
  edge: number,
  from: SidebarMode,
  ceiling: number,
): { mode: "expanded"; width: number } | { mode: "rail" | "hidden" } {
  if (edge < (from === "hidden" ? SIDEBAR_SNAP.hideOut : SIDEBAR_SNAP.hideIn)) return { mode: "hidden" }
  if (from === "expanded" && edge < SIDEBAR_SNAP.railIn) return { mode: "rail" }
  if (from !== "expanded" && (edge < SIDEBAR_SNAP.railOut || ceiling < SIDEBAR_MIN)) return { mode: "rail" }
  return { mode: "expanded", width: clampSidebarWidth(Math.min(edge, ceiling)) }
}
