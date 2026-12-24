// Puts a repository at another place in its host's list ("Sort repositories", Manual): by dragging its row, or with
// Shift and Ctrl (a Mac's Command) and an arrow on it (specs/1-concept.md 4.6 and 7; the Sidebar board's "Dragging").
// The row is lifted by a transform, so its place stays open and no other row moves before it is dropped.
import { createSignal, onCleanup } from "solid-js"

/** How far a press moves before it is a drag, and how near the list's edge the list scrolls along, and how fast. */
const THRESHOLD = 5
const EDGE = 32
const SPEED = 600

export type ProjectDrag = ReturnType<typeof createProjectDrag>

/** The place an item takes, counted without it, when it is dropped at line `slot` (0 is above the first). */
export function placeAt(from: number, slot: number) {
  return slot > from ? slot - 1 : slot
}

/** The line nearest to `y`. */
export function nearestLine(lines: readonly number[], y: number) {
  return lines.reduce((best, line, index) => (Math.abs(line - y) < Math.abs(lines[best]! - y) ? index : best), 0)
}

export function createProjectDrag(input: {
  host: () => HTMLElement | undefined
  /** The repositories in the order they are drawn. */
  keys: () => string[]
  enabled: () => boolean
  move: (key: string, to: number) => void
}) {
  const [lifted, setLifted] = createSignal<{ key: string; y: number; line: number; slot: number }>()
  let stop: (() => void) | undefined
  let dropped = false
  onCleanup(() => stop?.())

  const start = (key: string, event: PointerEvent & { currentTarget: HTMLElement }) => {
    dropped = false
    const host = input.host()
    const scroller = host?.closest<HTMLElement>('[data-vxs-part="sidebar-scroller"]')
    // A finger scrolls the list.
    if (!input.enabled() || event.button !== 0 || event.pointerType === "touch" || !host || !scroller) return
    if (input.keys().length < 2) return
    stop?.()
    const top = scroller.scrollTop
    const y = event.clientY
    let at = event.clientY
    let frame = 0
    let last = 0

    const draw = () => {
      const from = input.keys().indexOf(key)
      // Its repository was closed, or the order is no longer the person's own.
      if (from === -1 || !input.enabled()) return stop?.()
      const rows = [...host.querySelectorAll<HTMLElement>('[data-vxs-part="tree-project"]')]
      const lines = [...rows.map((row) => row.offsetTop + 2), host.offsetHeight]
      const slot = nearestLine(lines, at - host.getBoundingClientRect().top)
      setLifted({ key, y: at - y + scroller.scrollTop - top, line: lines[slot]!, slot })
    }
    const scroll = (time: number) => {
      const box = scroller.getBoundingClientRect()
      const near = at < box.top + EDGE ? at - box.top - EDGE : Math.max(0, at - box.bottom + EDGE)
      const step = (Math.max(-1, Math.min(1, near / EDGE)) * SPEED * Math.min(50, time - (last || time))) / 1000
      last = time
      if (step) {
        scroller.scrollTop += step
        draw()
      }
      if (stop) frame = requestAnimationFrame(scroll)
    }
    const move = (next: PointerEvent) => {
      at = next.clientY
      if (!lifted() && Math.abs(at - y) < THRESHOLD) return
      if (!lifted()) frame = requestAnimationFrame(scroll)
      draw()
    }
    const up = () => {
      const drop = lifted()
      stop?.()
      if (!drop) return
      dropped = true
      const from = input.keys().indexOf(key)
      const to = placeAt(from, drop.slot)
      if (from !== -1 && to !== from) input.move(key, to)
    }
    const escape = (next: KeyboardEvent) => {
      if (next.key !== "Escape" || !lifted()) return
      next.preventDefault()
      next.stopImmediatePropagation()
      dropped = true
      stop?.()
    }
    const cancel = () => stop?.()
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    window.addEventListener("pointercancel", cancel)
    window.addEventListener("blur", cancel)
    window.addEventListener("keydown", escape, true)
    stop = () => {
      stop = undefined
      cancelAnimationFrame(frame)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      window.removeEventListener("pointercancel", cancel)
      window.removeEventListener("blur", cancel)
      window.removeEventListener("keydown", escape, true)
      setLifted(undefined)
    }
  }

  return {
    lifted,
    start,
    enabled: input.enabled,
    /** Whether the click that ends a press belongs to a drag: it does not open the row. */
    click: () => {
      const ended = dropped
      dropped = false
      return ended
    },
    key: (key: string, event: KeyboardEvent) => {
      if (!input.enabled() || !event.shiftKey || !(event.ctrlKey || event.metaKey) || event.altKey) return
      const by = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0
      if (!by) return
      event.preventDefault()
      event.stopPropagation()
      const to = input.keys().indexOf(key) + by
      if (to >= 0 && to < input.keys().length) input.move(key, to)
    },
  }
}
