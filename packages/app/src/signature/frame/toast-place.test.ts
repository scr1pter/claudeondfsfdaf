import { expect, test } from "bun:test"
import { toastSpot } from "./toast-place"

const base = { window: { width: 1600, height: 1000 }, left: 383, toast: { width: 360, height: 60 }, keep: [] }
const dock = { left: 383, right: 1063, top: 880, bottom: 1000 }

test("a toast stands 20 px from the bottom of the stage", () => {
  expect(toastSpot(base)).toEqual({ x: 383, x2: 0, y2: 20, align: "center" })
})

test("over the message box when the chat shows one, in the chat's own column", () => {
  expect(toastSpot({ ...base, dock })).toEqual({ x: 383, x2: 537, y2: 128, align: "center" })
})

test("a dialog in the way sends it to the top, or beside the dialog", () => {
  const low = { left: 700, right: 1300, top: 500, bottom: 990 }
  expect(toastSpot({ ...base, keep: [low] })).toMatchObject({ y: 56, align: "center" })
  const tall = { left: 780, right: 1210, top: 20, bottom: 980 }
  expect(toastSpot({ ...base, keep: [tall] })).toMatchObject({ y2: 20, align: "flex-start" })
})

test("the message box is not covered either when a dialog takes its place", () => {
  expect(toastSpot({ ...base, dock, keep: [{ left: 383, right: 1600, top: 700, bottom: 870 }] })).toMatchObject({
    y: 56,
  })
})

test("a dialog that fills the window keeps its foot free", () => {
  expect(toastSpot({ ...base, keep: [{ left: 0, right: 1600, top: 0, bottom: 1000 }] })).toMatchObject({ y: 56 })
})

test("over a question that fills a low window it does not leave the window or cover the header", () => {
  const low = { window: { width: 1600, height: 560 }, left: 383, toast: { width: 360, height: 120 }, keep: [] }
  // Over the question it would end at 92 and so start above the window.
  expect(toastSpot({ ...low, dock: { left: 383, right: 1063, top: 100, bottom: 560 } })).toMatchObject({
    y2: 20,
    align: "flex-end",
  })
})

test("a narrow window beside an open sidebar gives it the whole width", () => {
  const narrow = { window: { width: 480, height: 640 }, left: 383, toast: { width: 448, height: 60 }, keep: [] }
  expect(toastSpot(narrow)).toMatchObject({ x: 0, x2: 0, y2: 20 })
  expect(toastSpot({ ...narrow, dock: { left: 383, right: 480, top: 500, bottom: 640 } })).toMatchObject({
    x: 0,
    x2: 0,
    y2: 148,
  })
})

test("at the top it also leaves the strip of the window's own buttons free", () => {
  const full = { left: 0, right: 1600, top: 40, bottom: 1000 }
  expect(toastSpot({ ...base, strip: 40, keep: [full] })).toMatchObject({ y: 96 })
})
