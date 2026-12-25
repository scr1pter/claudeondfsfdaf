import type { ComputerOverlayLayout } from "@vectordevai/app/computer/overlay-layout"

type Rect = ComputerOverlayLayout.Rect

/** Vector's place beside an app it works in: 40 px in from the work area's left edge, never wider than 1180 px. */
export const DOCK = Object.freeze({ left: 40, width: 1180, minWorkArea: 1480 })

/**
 * Where Vector's window goes while computer use works in an app behind it, or nothing when it should stay: a small
 * screen, a window that is full screen, maximized or minimized, on another display, or not in the app's way, and any
 * move that would not show more of the app. Every rect is in screen points. The app's own window never moves.
 */
export function alongsideBounds(input: { window: Rect; target: Rect; workArea: Rect; normal: boolean }) {
  if (!input.normal || input.workArea.width < DOCK.minWorkArea) return undefined
  const middle = { x: input.window.x + input.window.width / 2, y: input.window.y + input.window.height / 2 }
  if (
    middle.x < input.workArea.x ||
    middle.x >= input.workArea.x + input.workArea.width ||
    middle.y < input.workArea.y ||
    middle.y >= input.workArea.y + input.workArea.height
  )
    return undefined
  const docked = {
    x: input.workArea.x + DOCK.left,
    y: input.window.y,
    width: Math.min(input.window.width, DOCK.width),
    height: input.window.height,
  }
  return covered(docked, input.target) < covered(input.window, input.target) ? docked : undefined
}

export function sameBounds(a: Rect, b: Rect) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function covered(a: Rect, b: Rect) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}
