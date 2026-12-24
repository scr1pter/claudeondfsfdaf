import { expect, test } from "bun:test"
import { findPattern, findRanges, sameRange } from "./find-model"

const page = (html: string) => {
  const root = document.createElement("div")
  root.innerHTML = html
  document.body.replaceChildren(root)
  return root
}
const words = (root: Element, query: string) => findRanges(root, query).map((range) => range.toString())

test("finds every match in any case, top to bottom", () => {
  const root = page("<p>Evidence is missing.</p><ul><li>stale evidence</li><li>EVIDENCE</li></ul>")
  expect(words(root, "evidence")).toEqual(["Evidence", "evidence", "EVIDENCE"])
})

test("a match runs across inline elements", () => {
  const root = page("<p>built in <code>ai-review</code><span>.ts</span> now</p>")
  expect(words(root, "ai-review.ts now")).toEqual(["ai-review.ts now"])
})

test("a match never joins two blocks", () => {
  expect(words(page("<p>one</p><p>two</p>"), "onetwo")).toEqual([])
  expect(words(page("<div>one<p>two</p>three</div>"), "onethree")).toEqual([])
})

test("one space matches any white space", () => {
  expect(words(page("<p>stale\n      evidence</p>"), "stale evidence")).toEqual(["stale\n      evidence"])
})

test("what the reader types is text, not a pattern", () => {
  expect(words(page("<p>run (a|b) a.b axb</p>"), "a.b")).toEqual(["a.b"])
  expect(words(page("<p>run (a|b)</p>"), "(a|b)")).toEqual(["(a|b)"])
  expect(words(page("<p>packages/app-core</p>"), "/app-core")).toEqual(["/app-core"])
})

test("nothing typed finds nothing", () => {
  expect(findPattern("   ")).toBeUndefined()
  expect(words(page("<p>one</p>"), " ")).toEqual([])
})

test("the current match is found again after the transcript grows", () => {
  const root = page("<p>evidence one</p><p>evidence two</p>")
  const current = findRanges(root, "evidence")[1]
  root.insertAdjacentHTML("afterbegin", "<p>older evidence</p>")
  const next = findRanges(root, "evidence")
  expect(next.length).toBe(3)
  expect(sameRange(next, current)).toBe(2)
  expect(sameRange(next, undefined)).toBe(-1)
})
