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

test("each of many matches in one line is found in its own piece of text", () => {
  const root = page("<pre><span>ab</span><span>cab</span><span>c a</span><span>b</span><span>c</span></pre>")
  const ranges = findRanges(root, "abc")
  expect(ranges.map(String)).toEqual(["abc", "abc", "abc"])
  expect(ranges.map((range) => [range.startOffset, range.endOffset])).toEqual([
    [0, 1],
    [1, 1],
    [2, 1],
  ])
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

test("a long code block is gone through once, however many matches it has", () => {
  const line = "<span>const </span><span>evidence</span><span> = </span><span>1</span><span>\n</span>"
  const root = page(`<pre><code>${line.repeat(200)}</code></pre>`)
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const reads = { nodes: 0, count: 0 }
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    const text = node.data
    const counted = <T>(value: T) => ({ get: () => (reads.count++, value) })
    Object.defineProperties(node, { data: counted(text), length: counted(text.length) })
    reads.nodes++
  }
  const found = findRanges(root, "t e")
  expect(found.length).toBe(200)
  expect(reads.count).toBeLessThan(10 * reads.nodes)
  // The last one still starts and ends in the right two nodes.
  const last = found.at(-1)!
  expect([last.startContainer.textContent, last.startOffset]).toEqual(["const ", 4])
  expect([last.endContainer.textContent, last.endOffset]).toEqual(["evidence", 1])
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
