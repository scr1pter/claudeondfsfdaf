import { describe, expect, test } from "bun:test"
import { fitFrame } from "./native-frame"

describe("the screen's frame", () => {
  test("keeps the computer's 16:10 in a wide and in a tall space", () => {
    // In steps of 4 px, so a panel being dragged does not ask for a new size at every pixel.
    expect(fitFrame(607, 720)).toEqual({ width: 604, height: 377 })
    expect(fitFrame(604, 720)).toEqual({ width: 604, height: 377 })
    expect(fitFrame(1200, 400)).toEqual({ width: 640, height: 400 })
  })

  test("is never larger than its space, and never negative", () => {
    for (const [width, height] of [
      [601, 333],
      [228, 900],
      [999, 1],
      [0, 0],
      [-20, 300],
      [300, -20],
    ] as const) {
      const frame = fitFrame(width, height)
      expect(frame.width).toBeLessThanOrEqual(Math.max(0, width))
      expect(frame.height).toBeLessThanOrEqual(Math.max(0, height))
      expect(frame.width).toBeGreaterThanOrEqual(0)
      expect(frame.height).toBeGreaterThanOrEqual(0)
      expect(Number.isInteger(frame.width) && Number.isInteger(frame.height)).toBe(true)
    }
  })
})
