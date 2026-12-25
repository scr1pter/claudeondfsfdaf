import { expect, test } from "bun:test"
import { createOpenAgain } from "./open-again"

test("Vector opened while it quits starts once more, with the link it was opened with", () => {
  const starts: string[][] = []
  const again = createOpenAgain((links) => starts.push(links))
  // While it runs, its window comes forward instead.
  expect(again.asked(["vector://a"])).toBe(false)
  expect(starts).toEqual([])
  again.quits()
  expect(again.asked(["vector://b"])).toBe(true)
  // Someone who clicks twice gets one Vector.
  expect(again.asked()).toBe(true)
  expect(starts).toEqual([["vector://b"]])
})
