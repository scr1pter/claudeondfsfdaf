// The handle on the sidebar's right edge (specs/1-concept.md 5.7). Drag for 228 to 460; on past it the sidebar snaps
// to the slim rail and then hides (frame/sidebar-store.ts, draggedSidebar). The drag only previews, one change per
// frame, and stores on release; Esc, a lost pointer or a window that loses focus puts it back. Double-click: 300.
import { batch, createEffect, createSignal, on, onCleanup } from "solid-js"
import { useLanguage } from "@/context/language"
import {
  draggedSidebar,
  SIDEBAR_EXPANDED,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  SIDEBAR_RAIL,
  SIDEBAR_STEP,
  sidebarCeiling,
} from "../frame/sidebar-store"
import { useShellSidebar } from "../frame/stores"

/** A press that moves less than this is a click: it changes nothing. */
const SLOP = 3
/** pages/session.tsx: what the open side panel keeps, alone and with Background tasks docked beside it. */
const PANEL_MIN = 240
const PANEL_MIN_DOCKED = 360

/** The stage's px that are not the chat's and will not give way to it (0 where there is no chat). */
function besideChat() {
  const width = (selector: string) => document.querySelector<HTMLElement>(selector)?.offsetWidth ?? 0
  const chat = width("[data-vector-session-conversation]")
  if (!chat) return 0
  // The stage is padded by the sidebar's own column.
  const stage = document.querySelector("[data-vxs-stage]")
  const rest = width("[data-vxs-stage]") - (stage ? parseFloat(getComputedStyle(stage).paddingLeft) : 0) - chat
  const panel = width('#review-panel[aria-hidden="false"]')
  // With only the file tree open the panel has a fixed width: all of it is taken.
  if (!panel || !document.querySelector('#review-panel > div > div:first-child[aria-hidden="false"]'))
    return Math.max(0, rest)
  const docked = Math.max(0, rest - panel)
  return docked + (docked ? PANEL_MIN_DOCKED : PANEL_MIN)
}

const ceiling = () => sidebarCeiling(window.innerWidth, besideChat())

export function SidebarResizeHandle() {
  const sidebar = useShellSidebar()
  const language = useLanguage()
  const [widest, setWidest] = createSignal(SIDEBAR_MAX)
  let stop: (() => void) | undefined
  /** The last press dragged: the double-click that press may also be is not a reset. */
  let dragged = false

  function press(event: PointerEvent & { currentTarget: HTMLElement }) {
    if (event.button !== 0 || stop) return
    // No text selection, and focus stays where it was.
    event.preventDefault()
    const handle = event.currentTarget
    const pointer = event.pointerId
    const column = sidebar.column()
    const grab = event.clientX - column
    // A sidebar already wider than the window leaves room for keeps its width until it is dragged narrower.
    let limit = sidebar.mode() === "expanded" ? Math.max(ceiling(), column) : ceiling()
    let x = event.clientX
    let moved = false
    let frame = 0
    dragged = false

    const show = () => {
      frame = 0
      if (moved) sidebar.preview(draggedSidebar(x - grab, sidebar.mode(), limit))
    }
    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointer) return
      // The release was never delivered: what shows is what was chosen.
      if (next.buttons === 0) return finish()
      x = next.clientX
      moved ||= Math.abs(x - event.clientX) >= SLOP
      frame ||= requestAnimationFrame(show)
    }
    const finish = () => {
      if (frame) cancelAnimationFrame(frame)
      show()
      const next = { mode: sidebar.mode(), width: sidebar.width() }
      dragged = moved
      // One step: the sidebar never shows what was stored before, so it is not built twice.
      batch(() => {
        end()
        if (moved) sidebar.settle(next)
      })
    }
    // The window changed size under the drag: so did the room beside the chat.
    const room = () => {
      limit = ceiling()
      frame ||= requestAnimationFrame(show)
    }
    const up = (next: PointerEvent) => {
      if (next.pointerId !== pointer) return
      x = next.clientX
      moved ||= Math.abs(x - event.clientX) >= SLOP
      finish()
    }
    const abort = (next?: Event) => {
      if (next instanceof PointerEvent && next.pointerId !== pointer) return
      end()
    }
    const key = (next: KeyboardEvent) => {
      if (next.key !== "Escape") return
      // Only the drag ends: a panel or a dialog open beside it stays.
      next.preventDefault()
      next.stopImmediatePropagation()
      end()
    }
    const end = () => {
      stop = undefined
      if (frame) cancelAnimationFrame(frame)
      handle.removeEventListener("pointermove", move)
      handle.removeEventListener("pointerup", up)
      handle.removeEventListener("pointercancel", abort)
      handle.removeEventListener("lostpointercapture", abort)
      window.removeEventListener("keydown", key, true)
      window.removeEventListener("blur", abort)
      window.removeEventListener("resize", room)
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer)
      sidebar.cancel()
    }

    stop = end
    sidebar.preview({ mode: sidebar.mode(), width: sidebar.width() })
    handle.setPointerCapture(pointer)
    handle.addEventListener("pointermove", move)
    handle.addEventListener("pointerup", up)
    handle.addEventListener("pointercancel", abort)
    handle.addEventListener("lostpointercapture", abort)
    window.addEventListener("keydown", key, true)
    window.addEventListener("blur", abort)
    window.addEventListener("resize", room)
  }

  // ⌘B, the toggle or Settings took over mid-drag (useShellSidebar ends the preview).
  createEffect(
    on(
      () => sidebar.dragging(),
      (dragging) => {
        if (!dragging) stop?.()
      },
      { defer: true },
    ),
  )
  onCleanup(() => stop?.())

  function resize(width: number) {
    sidebar.settle({ mode: "expanded", width: Math.min(width, Math.max(SIDEBAR_MIN, ceiling())) })
  }

  function keys(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || stop) return
    const rail = sidebar.mode() === "rail"
    const run = {
      // A step never jumps: wider stops at the ceiling, or stays where a sidebar already past it is.
      ArrowLeft: () => !rail && sidebar.settle({ mode: "expanded", width: sidebar.width() - SIDEBAR_STEP }),
      ArrowRight: () => {
        if (rail) return ceiling() >= SIDEBAR_MIN && resize(SIDEBAR_MIN)
        const width = Math.min(sidebar.width() + SIDEBAR_STEP, Math.max(sidebar.width(), ceiling()))
        sidebar.settle({ mode: "expanded", width })
      },
      Home: () => (!rail || ceiling() >= SIDEBAR_MIN) && resize(SIDEBAR_MIN),
      End: () => (!rail || ceiling() >= SIDEBAR_MIN) && resize(SIDEBAR_MAX),
      Enter: () => sidebar.setMode(rail ? "expanded" : "rail"),
    }[event.key]
    if (!run) return
    event.preventDefault()
    event.stopPropagation()
    run()
  }

  // Read when the handle takes focus or the pointer: the room beside the chat is measured, not watched.
  const measure = () => setWidest(Math.max(SIDEBAR_MIN, ceiling()))

  return (
    <div
      data-vxs-part="sidebar-resize"
      data-mode={sidebar.mode()}
      data-dragging={sidebar.dragging() ? "" : undefined}
      role="separator"
      tabindex="0"
      aria-orientation="vertical"
      aria-label={language.t("vxs.sidebar.resize")}
      aria-valuemin={SIDEBAR_RAIL}
      aria-valuemax={Math.max(widest(), sidebar.column())}
      aria-valuenow={sidebar.column()}
      aria-valuetext={
        sidebar.mode() === "rail"
          ? language.t("vxs.sidebar.resize.rail")
          : language.t("vxs.sidebar.resize.width", { width: sidebar.column() })
      }
      title={language.t("vxs.sidebar.resize.tip")}
      style={{ left: `${sidebar.column()}px` }}
      onPointerDown={press}
      onPointerEnter={measure}
      onFocus={measure}
      onDblClick={() => !dragged && resize(SIDEBAR_EXPANDED)}
      onKeyDown={keys}
    />
  )
}
