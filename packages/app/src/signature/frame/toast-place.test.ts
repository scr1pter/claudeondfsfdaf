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
