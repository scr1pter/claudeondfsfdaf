// The boxes are the Walkthrough board's own (canvas/Walkthrough.dc.html, STOPS), at its 1520 x 900 window.
import { describe, expect, test } from "bun:test"
import { holeFor, placeCoach, type Target } from "./geometry"
import { STOPS } from "./stops"

const viewport = { width: 1520, height: 900 }
/** Three lines of text, as the board's stops 1, 2 and 4 have; and stop 3 too. */
const card = { width: 280, height: 150 }
const stageAt = (left: number) => ({ left, top: 0, width: viewport.width - left, height: viewport.height })
const box = (left: number, top: number, width: number, height: number, radius: number): Target => ({
  rect: { left, top, width, height },
  radius,
})
const place = (id: number, hole: Target | undefined, input: Partial<Parameters<typeof placeCoach>[0]> = {}) => {
  const stop = STOPS.find((item) => item.id === id)!
  return placeCoach({
    hole: hole?.rect,
    card,
    stage: stageAt(383),
    viewport,
    side: stop.side,
    align: stop.align,
    ...input,
  })
}

describe("the hole", () => {
  test("is 6 px wider than the place on every side and 4 px rounder", () => {
    expect(holeFor(box(591.5, 802, 720, 82, 14), viewport)).toEqual(box(585.5, 796, 732, 94, 18))
    expect(holeFor(box(1207, 10, 301, 24, 6), viewport)).toEqual(box(1201, 4, 313, 36, 10))
  })

  test("stays 2 px inside the window", () => {
    expect(holeFor(box(0, -20, 1520, 1000, 10), viewport)).toEqual(box(2, 2, 1516, 896, 14))
  })
})

describe("the card at the board's stops, sidebar 383", () => {
  const rows = [
    { id: 1, hole: box(585.5, 796, 732, 94, 18), left: 811.5, top: 900 - 116 - 150, side: "bottom", offset: 135 },
    { id: 2, hole: box(2, 232, 379, 624, 14), left: 393, top: 469, side: "left", offset: 69 },
    { id: 3, hole: box(1201, 4, 313, 36, 10), left: 1520 - 6 - 280, top: 52, side: "top", offset: 118 },
    { id: 4, hole: box(2, 72, 379, 40, 11), left: 393, top: 18, side: "left", offset: 69 },
  ] as const
  for (const row of rows)
    test(`stop ${row.id}`, () => {
      const placed = place(row.id, row.hole)
      expect(placed.card).toEqual({ left: row.left, top: row.top })
      expect(placed.arrow?.side).toBe(row.side)
      // The board's arrows are a pixel off the middle here and there.
      expect(Math.abs(placed.arrow!.offset - row.offset)).toBeLessThanOrEqual(1)
    })
})

describe("the card elsewhere", () => {
  test("follows a sidebar of 228, 300 and 460 px", () => {
    const at = (column: number) => place(2, box(2, 232, column - 4, 624, 14), { stage: stageAt(column) }).card.left
    expect([228, 300, 460].map(at)).toEqual([238, 310, 470])
  })

  test("is centred on the stage, with no arrow, when its place is not on screen", () => {
    expect(place(3, undefined)).toEqual({ card: { left: 811.5, top: 378 } })
    // The welcome card, as the board draws it.
    expect(place(1, undefined, { card: { width: 360, height: 194 } })).toEqual({ card: { left: 771.5, top: 356 } })
  })

  test("goes to the bottom of a window too small to hold it beside the hole", () => {
    const small = { width: 640, height: 460 }
    const stage = { left: 383, top: 0, width: 257, height: 460 }
    expect(place(2, box(2, 232, 379, 200, 14), { viewport: small, stage })).toEqual({ card: { left: 180, top: 292 } })
    expect(place(1, box(389, 120, 245, 94, 18), { viewport: small, stage })).toEqual({ card: { left: 180, top: 292 } })
  })

  test("keeps inside the window, and its arrow off its corners", () => {
    const low = place(4, box(2, 880, 379, 18, 11))
    expect(low.card.top).toBe(900 - 150 - 18)
    expect(low.arrow).toEqual({ side: "left", offset: 150 - 20 - 10 })
    const narrow = place(3, box(6, 4, 60, 36, 10))
    expect(narrow.card.left).toBe(6)
    expect(narrow.arrow?.offset).toBe(25)
  })
})
