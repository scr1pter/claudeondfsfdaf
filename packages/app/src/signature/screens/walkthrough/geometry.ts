// Where the quick tour's hole and card go (Walkthrough board; specs/4-places.md section 4). Pure numbers in window
// pixels, so it is tested without a browser.
import { padRect, type SpotRect } from "@/features/onboarding/spotlight-geometry"
import type { Stop } from "./stops"

export type Size = { width: number; height: number }
export type Target = { rect: SpotRect; radius: number }
export type Placement = {
  card: { left: number; top: number }
  /** The card's edge the arrow stands on, and how far along that edge it starts. */
  arrow?: { side: "top" | "bottom" | "left"; offset: number }
}

/** Room between the lit place and the ring, and how much rounder the ring is. */
const PAD = 6
const ROUNDER = 4
/** The ring stays this far inside the window. */
const INSET = 2
/** Between the hole and the card. */
const GAP = 12
/** The least room between a card and the window's sides, and its top and bottom. */
const MARGIN = { x: 6, y: 18 }
const ARROW = 10
/** The arrow keeps this far from the card's corners. */
const CORNER = 20
/** The board draws a card with no hole this much under the middle. */
const DROP = 3

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max))

export function holeFor(target: Target, viewport: Size): Target {
  const rect = padRect(target.rect, PAD)
  const left = Math.max(INSET, rect.left)
  const top = Math.max(INSET, rect.top)
  return {
    rect: {
      left,
      top,
      width: Math.max(0, Math.min(viewport.width - INSET, rect.left + rect.width) - left),
      height: Math.max(0, Math.min(viewport.height - INSET, rect.top + rect.height) - top),
    },
    radius: target.radius + ROUNDER,
  }
}

export function placeCoach(input: {
  /** Missing: the place is not on screen, so the card is centred on the stage. */
  hole?: SpotRect
  card: Size
  stage: SpotRect
  viewport: Size
  side: Stop["side"]
  align: Stop["align"]
}): Placement {
  const { hole, card, stage, viewport } = input
  const inside = (left: number, top: number) => ({
    left: clamp(left, MARGIN.x, viewport.width - card.width - MARGIN.x),
    top: clamp(top, MARGIN.y, viewport.height - card.height - MARGIN.y),
  })
  if (!hole)
    return {
      card: inside(
        stage.left + (stage.width - card.width) / 2,
        stage.top + (stage.height - card.height) / 2 + DROP,
      ),
    }

  const right = hole.left + hole.width
  const bottom = hole.top + hole.height
  const along = (start: number, length: number, center: number) =>
    clamp(Math.floor(center - start - ARROW / 2), CORNER, length - CORNER - ARROW)

  if (input.side === "right" && right + GAP + card.width <= viewport.width - MARGIN.x) {
    const at = inside(right + GAP, hole.top + (hole.height - card.height) / 2)
    return { card: at, arrow: { side: "left", offset: along(at.top, card.height, hole.top + hole.height / 2) } }
  }
  const top = input.side === "above" ? hole.top - GAP - card.height : bottom + GAP
  if (input.side !== "right" && top >= MARGIN.x && top + card.height <= viewport.height - MARGIN.x) {
    const left = inside(input.align === "end" ? right - card.width : hole.left + (hole.width - card.width) / 2, 0).left
    return {
      card: { left, top },
      arrow: {
        side: input.side === "above" ? "bottom" : "top",
        offset: along(left, card.width, hole.left + hole.width / 2),
      },
    }
  }
  // No room beside the hole (a small window): the bottom of the window, with no arrow.
  return { card: inside((viewport.width - card.width) / 2, viewport.height) }
}
