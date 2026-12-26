import { afterEach, beforeEach, expect, jest, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import { signatureZoom } from "@/signature/default.js"
import { keepWindowScale, windowScale } from "@/signature/ui-scale"

beforeEach(() => jest.useFakeTimers())
afterEach(() => jest.useRealTimers())

/** The desktop's own zoom, which answers a moment later. */
function open(start: { on: boolean; scale: number; saves?: boolean }) {
  const [on, setOn] = createSignal(start.on)
  const [scale, setScale] = createSignal(start.scale)
  const [zoom, setZoom] = createSignal(1)
  const asked: (number | undefined)[] = []
  const dispose = createRoot((dispose) => {
    keepWindowScale({
      on,
      scale,
      setScale,
      zoom,
      saves: () => start.saves ?? true,
      setZoom(value) {
        asked.push(value)
        setTimeout(() => setZoom(value ?? 1), 5)
      },
    })
    return dispose
  })
  return { setOn, scale, setScale, zoom, pinch: setZoom, asked, dispose }
}

test("the kept scale is the window's zoom from the start, and the slider moves it", () => {
  const app = open({ on: true, scale: 1.25 })
  jest.advanceTimersByTime(1000)
  expect(app.zoom()).toBe(1.25)
  app.setScale(0.85)
  jest.advanceTimersByTime(1000)
  expect([app.zoom(), app.scale()]).toEqual([0.85, 0.85])
  expect(app.asked).toEqual([1.25, 0.85])
  app.dispose()
})

test("a pinch is kept once it rests, and nothing is sent back to the window", () => {
  const app = open({ on: true, scale: 1 })
  jest.advanceTimersByTime(1000)
  ;[1.1, 1.2, 1.3, 1.4342].forEach((value) => {
    app.pinch(value)
    jest.advanceTimersByTime(50)
    expect(app.scale()).toBe(1)
  })
  jest.advanceTimersByTime(1000)
  expect(app.scale()).toBe(1.43)
  expect(app.zoom()).toBe(1.4342)
  expect(app.asked).toEqual([1])
  // The slider can go back to where it was before the pinch.
  app.setScale(1)
  jest.advanceTimersByTime(1000)
  expect([app.zoom(), app.scale()]).toEqual([1, 1])
  app.dispose()
})

test("today's design keeps no zoom, and gets its own back when the new design is left", () => {
  const app = open({ on: false, scale: 1.25 })
  app.pinch(1.6)
  jest.advanceTimersByTime(1000)
  expect(app.asked).toEqual([])
  expect(app.scale()).toBe(1.25)
  app.setOn(true)
  jest.advanceTimersByTime(1000)
  expect(app.zoom()).toBe(1.25)
  app.setOn(false)
  jest.advanceTimersByTime(1000)
  expect(app.asked).toEqual([1.25, undefined])
  expect([app.zoom(), app.scale()]).toEqual([1, 1.25])
  app.dispose()
})

test("a window that only follows another one's zoom saves nothing and sends nothing back", () => {
  const app = open({ on: true, scale: 1, saves: false })
  jest.advanceTimersByTime(1000)
  app.pinch(1.25)
  jest.advanceTimersByTime(1000)
  expect([app.zoom(), app.scale()]).toEqual([1.25, 1])
  expect(app.asked).toEqual([1])
  app.dispose()
})

test("at 100 % the window has the design's normal size, and a reset is 100 %", () => {
  const [zoom, set] = createSignal(1)
  const asked: (number | undefined)[] = []
  const scale = windowScale({
    webviewZoom: zoom,
    setWebviewZoom(value) {
      asked.push(value)
      set(value ?? 1)
    },
  })!
  scale.setZoom(1)
  expect([asked, scale.scale()]).toEqual([[signatureZoom], 1])
  scale.setZoom(1.25)
  expect(scale.scale()).toBeCloseTo(1.25)
  expect(asked.at(-1)).toBeCloseTo(1.25 * signatureZoom)
  // Leaving the new design leaves its size with it.
  scale.setZoom(undefined)
  expect(asked.at(-1)).toBeUndefined()
  expect(windowScale({})).toBeUndefined()
})
