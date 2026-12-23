import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { liveMark, provideLiveMarks } from "./live-marks"

test("marks merge by session, the later caller wins, and leave with their caller", () => {
  const first = createRoot((dispose) => {
    provideLiveMarks(() => ({ a: { kind: "hands", line2: "Using Calendar" }, b: { line2: "Plan ready for you" } }))
    return dispose
  })
  const second = createRoot((dispose) => {
    provideLiveMarks(() => ({ a: { line2: "Waiting for you" } }))
    return dispose
  })
  expect(liveMark("a")).toEqual({ kind: "hands", line2: "Waiting for you" })
  expect(liveMark("b")).toEqual({ kind: undefined, line2: "Plan ready for you" })
  expect(liveMark("c")).toBeUndefined()
  second()
  expect(liveMark("a")).toEqual({ kind: "hands", line2: "Using Calendar" })
  first()
  expect(liveMark("a")).toBeUndefined()
})
