// Where the full view's chat card stands (U21). Run: bun test src/signature/screens/browser/run-place.test.ts
import { describe, expect, test } from "bun:test"
import { cardBounds, dropCorner, keyCorner } from "./run-place"

const page = { x: 384, y: 127, width: 1136, height: 752 }
const card = (corner: "br" | "bl" | "tr" | "tl", minimized = false) => ({ corner, minimized, tab: "chat" as const })

describe("the chat card's place", () => {
  test("16 from the corner it is in, at the board's size", () => {
    expect(cardBounds(page, card("br"))).toEqual({ x: 1124, y: 323, width: 380, height: 540 })
    expect(cardBounds(page, card("tl"))).toEqual({ x: 400, y: 143, width: 380, height: 540 })
    expect(cardBounds(page, card("br", true))).toEqual({ x: 1284, y: 831, width: 220, height: 32 })
  })

  test("it shrinks with a small page and never leaves it", () => {
    expect(cardBounds({ x: 0, y: 0, width: 300, height: 400 }, card("br"))).toEqual({ x: 16, y: 16, width: 268, height: 368 })
    expect(cardBounds({ x: 0, y: 0, width: 10, height: 10 }, card("tl"))).toMatchObject({ width: 0, height: 0 })
    expect(cardBounds(page, card("br"), { dx: 900, dy: 900 })).toMatchObject({ x: 1140, y: 339 })
    expect(cardBounds(page, card("br"), { dx: -5000, dy: -5000 })).toMatchObject({ x: 384, y: 127 })
  })

  test("a drop far enough goes to the next corner, a short one goes back", () => {
    expect(dropCorner("br", -100, -100)).toBe("br")
    expect(dropCorner("br", -161, 0)).toBe("bl")
    expect(dropCorner("br", 0, -121)).toBe("tr")
    expect(dropCorner("tl", 200, 200)).toBe("br")
    expect(dropCorner("tl", -500, -500)).toBe("tl")
  })

  test("arrow keys pick the side", () => {
    expect(keyCorner("br", "ArrowUp")).toBe("tr")
    expect(keyCorner("br", "ArrowLeft")).toBe("bl")
    expect(keyCorner("tl", "ArrowDown")).toBe("bl")
    expect(keyCorner("tl", "ArrowRight")).toBe("tr")
    expect(keyCorner("br", "Enter")).toBeUndefined()
  })
})
