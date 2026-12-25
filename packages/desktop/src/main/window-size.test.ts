import { describe, expect, test } from "bun:test"
import { openingBounds, openingSize } from "./window-size"

const laptop = { x: 0, y: 33, width: 1512, height: 889 }
const second = { x: 1512, y: 0, width: 2560, height: 1400 }
const areas = (saved: { x: number }) => (saved.x < second.x ? laptop : second)

describe("the size Vector opens with", () => {
  test("a window nobody has sized takes nine tenths of its screen, on small and large ones", () => {
    expect(openingSize(laptop)).toEqual({ width: 1361, height: 800 })
    expect(openingSize(second)).toEqual({ width: 2304, height: 1260 })
    // At the first start there is no place yet: the system puts the window in the middle.
    const first = openingBounds({ x: undefined, y: undefined, ...openingSize(laptop) }, areas)
    expect(first).toEqual({ x: undefined, y: undefined, width: 1361, height: 800 })
  })

  test("a window the person sized or moved comes back as they left it", () => {
    const left = { x: 40, y: 60, width: 900, height: 640 }
    expect(openingBounds(left, areas)).toEqual(left)
    const wide = { x: 0, y: 33, width: 1280, height: 889 }
    expect(openingBounds(wide, areas)).toEqual(wide)
  })

  test("a window whose place was lost with a screen opens in the middle, not in the corner", () => {
    expect(openingBounds({ x: 0, y: 0, ...openingSize(laptop) }, areas)).toEqual({
      x: 76,
      y: 78,
      width: 1361,
      height: 800,
    })
  })

  test("a window that still has the former size opens large, in the middle of the screen it was on", () => {
    expect(openingBounds({ x: 116, y: 78, width: 1280, height: 800 }, areas)).toEqual({
      x: 76,
      y: 78,
      width: 1361,
      height: 800,
    })
    // A scaled Windows screen gives the size back a pixel off.
    expect(openingBounds({ x: 2000, y: 200, width: 1281, height: 799 }, areas)).toEqual({
      x: 1640,
      y: 70,
      width: 2304,
      height: 1260,
    })
  })
})
