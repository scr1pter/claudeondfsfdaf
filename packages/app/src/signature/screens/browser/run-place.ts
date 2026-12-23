// Where the chat card of the full view stands: in one of the page's four corners. Pure, so it is tested without a page.
import type { CardCorner, RunCard } from "./control-store"

export const CARD = { width: 380, height: 540, inset: 16 }
export const PILL = { width: 220, height: 32 }

type Box = { x: number; y: number; width: number; height: number }

export function cardBounds(page: Box, card: RunCard, drag = { dx: 0, dy: 0 }): Box {
  const size = card.minimized ? PILL : CARD
  const width = Math.max(0, Math.min(size.width, page.width - CARD.inset * 2))
  const height = Math.max(0, Math.min(size.height, page.height - CARD.inset * 2))
  const left = card.corner.endsWith("l") ? page.x + CARD.inset : page.x + page.width - CARD.inset - width
  const top = card.corner.startsWith("t") ? page.y + CARD.inset : page.y + page.height - CARD.inset - height
  // It never leaves the page while it is dragged.
  const within = (value: number, from: number, room: number) => Math.min(Math.max(value, from), from + Math.max(0, room))
  return {
    x: within(left + drag.dx, page.x, page.width - width),
    y: within(top + drag.dy, page.y, page.height - height),
    width,
    height,
  }
}

/** The corner a dropped card goes to: far enough towards another one, and it snaps there. */
export function dropCorner(corner: CardCorner, dx: number, dy: number): CardCorner {
  const top = corner.startsWith("t")
  const left = corner.endsWith("l")
  return make(top ? dy <= 120 : dy < -120, left ? dx <= 160 : dx < -160)
}

export function keyCorner(corner: CardCorner, key: string): CardCorner | undefined {
  if (key === "ArrowUp") return make(true, corner.endsWith("l"))
  if (key === "ArrowDown") return make(false, corner.endsWith("l"))
  if (key === "ArrowLeft") return make(corner.startsWith("t"), true)
  if (key === "ArrowRight") return make(corner.startsWith("t"), false)
  return undefined
}

function make(top: boolean, left: boolean): CardCorner {
  if (top) return left ? "tl" : "tr"
  return left ? "bl" : "br"
}
