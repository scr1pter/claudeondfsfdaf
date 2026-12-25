import { describe, expect, test } from "bun:test"
import { alongsideBounds } from "./alongside-layout"

const workArea = { x: 0, y: 25, width: 1600, height: 975 }
const window = { x: 100, y: 60, width: 1400, height: 900 }
const target = { x: 1010, y: 170, width: 520, height: 600 }
const at = (patch: Partial<Parameters<typeof alongsideBounds>[0]> = {}) =>
  alongsideBounds({ window, target, workArea, normal: true, ...patch })

describe("alongsideBounds", () => {
  test("moves to 40 px from the left, at most 1180 wide, with the same top and height", () => {
    expect(at()).toEqual({ x: 40, y: 60, width: 1180, height: 900 })
    expect(at({ window: { ...window, x: 500, width: 900 } })).toEqual({ x: 40, y: 60, width: 900, height: 900 })
  })

  test("counts from the display's own work area, left of the main display too", () => {
    expect(
      at({
        workArea: { x: -1920, y: 0, width: 1920, height: 1080 },
        window: { x: -1900, y: 20, width: 1800, height: 1000 },
        target: { x: -700, y: 100, width: 600, height: 700 },
      }),
    ).toEqual({ x: -1880, y: 20, width: 1180, height: 1000 })
  })

  test("stays on a small screen, when full screen, maximized or minimized, and on another display", () => {
    expect(at({ workArea: { ...workArea, width: 1480 } })).toBeDefined()
    expect(at({ workArea: { ...workArea, width: 1479 } })).toBeUndefined()
    expect(at({ normal: false })).toBeUndefined()
    expect(at({ window: { ...window, x: 1700 } })).toBeUndefined()
    expect(at({ window: { ...window, y: -1200 } })).toBeUndefined()
  })

  test("stays when it does not cover the app, or when moving would not show more of it", () => {
    expect(at({ target: { x: 1500, y: 170, width: 90, height: 600 } })).toBeUndefined()
    expect(at({ target: { x: 200, y: 170, width: 300, height: 600 } })).toBeUndefined()
    expect(at({ window: { x: 40, y: 60, width: 1180, height: 900 } })).toBeUndefined()
  })
})
