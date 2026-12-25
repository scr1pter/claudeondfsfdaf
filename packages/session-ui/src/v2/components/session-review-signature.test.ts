import { expect, test } from "bun:test"
import { steps } from "./session-review-signature"

test("a bar opens in whole steps, as far as the line it must show", () => {
  // One click.
  expect(steps(1, 141, false)).toBe(20)
  expect(steps(1, 141, true)).toBe(40)
  // A comment's line, counted from the nearer end.
  expect(steps(20, 141, false)).toBe(20)
  expect(steps(21, 141, false)).toBe(40)
  expect(steps(41, 500, true)).toBe(80)
})

test("one or two lines are never left behind a bar", () => {
  expect(steps(1, 42, false)).toBe(42)
  expect(steps(1, 43, false)).toBe(20)
  expect(steps(1, 42, true)).toBe(42)
  expect(steps(1, 43, true)).toBe(40)
  expect(steps(60, 122, false)).toBe(122)
})
