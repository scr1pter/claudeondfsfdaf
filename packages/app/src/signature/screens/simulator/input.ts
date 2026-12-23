// The person's hand on the picture: pointer and keys turned into the device's steps (simulator.md 4.5). Positions are
// the device's points. A drag is sent when it ends; keys gather for a moment so a word goes as one step.
import type { Step } from "@/features/simulator/types"

type Point = { x: number; y: number }

const PRESS_MS = 500
/** Less than this many points is a finger that shook, not a drag. */
const SLOP = 8
const GATHER_MS = 150

/** What a press that went from `from` to `to` in `ms` means. */
export function gesture(from: Point, to: Point, ms: number): Step {
  const start = { x: Math.round(from.x), y: Math.round(from.y) }
  if (Math.hypot(to.x - from.x, to.y - from.y) >= SLOP)
    return { kind: "swipe", ...start, toX: Math.round(to.x), toY: Math.round(to.y), ms: Math.round(ms) }
  return { kind: ms < PRESS_MS ? "tap" : "press", ...start }
}

/** Where a pointer is on the device, kept inside its screen. */
export function devicePoint(
  pointer: Point,
  box: { left: number; top: number; width: number; height: number },
  points: { width: number; height: number },
): Point {
  const at = (value: number, size: number) => Math.min(size - 1, Math.max(0, value * size))
  return {
    x: at((pointer.x - box.left) / box.width, points.width),
    y: at((pointer.y - box.top) / box.height, points.height),
  }
}

type Key = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "isComposing">

/** Gathers typed characters; `key` answers whether the key was the device's to take. */
export function createTyping(send: (step: Step) => void) {
  const state: { text: string; timer?: ReturnType<typeof setTimeout> } = { text: "" }
  const flush = () => {
    clearTimeout(state.timer)
    if (state.text) send({ kind: "type", text: state.text })
    state.text = ""
  }
  return {
    flush,
    key: (event: Key) => {
      // Option types characters on a Mac (é, €), so only Command and Control mean a shortcut.
      if (event.metaKey || event.ctrlKey || event.isComposing) return false
      if (event.key === "Enter" || event.key === "Backspace") {
        flush()
        send({ kind: "key", key: event.key === "Enter" ? "return" : "delete" })
        return true
      }
      if ([...event.key].length !== 1) return false
      state.text += event.key
      clearTimeout(state.timer)
      state.timer = setTimeout(flush, GATHER_MS)
      return true
    },
  }
}
