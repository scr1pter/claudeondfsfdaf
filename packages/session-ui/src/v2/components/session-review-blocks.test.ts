import { describe, expect, test } from "bun:test"
import { FileBlock } from "@vectordevai/core/util/file-block"
import { formatPatch, structuredPatch } from "diff"
import { resolveFileDiff } from "../../components/session-diff"
import { reviewBlockAnchor, reviewBlockAt, reviewBlockPart, reviewBlocks } from "./session-review-blocks"

const patch = (before: string, after: string) =>
  formatPatch(structuredPatch("a.ts", "a.ts", before, after, "", "", { context: Number.MAX_SAFE_INTEGER }))
const blocks = (before: string, after: string) =>
  reviewBlocks(resolveFileDiff({ file: "a.ts", patch: patch(before, after) }))

/** What the engine finds in the same two texts, which it must for an undo to go through. */
const engine = (before: string, after: string) => {
  const base = FileBlock.lines(FileBlock.bytes(before))
  const current = FileBlock.lines(FileBlock.bytes(after))
  return (FileBlock.runs(base, current) ?? []).map((run) => ({
    line: run.before.start + 1,
    before: FileBlock.text(base.slice(run.before.start, run.before.start + run.before.count).join("")),
    after: FileBlock.text(current.slice(run.after.start, run.after.start + run.after.count).join("")),
  }))
}
const asked = (before: string, after: string) =>
  blocks(before, after).map((block) => ({ line: block.line, before: block.before, after: block.after }))

describe("reviewBlocks", () => {
  test("are the blocks the engine finds, line endings and final newline included", () => {
    const cases = [
      ["one\ntwo\nthree\nfour\n", "one\nTWO\nthree\nfour\nfive\n"],
      ["one\r\ntwo\r\nthree\r\n", "one\r\nthree\r\nfour\r\n"],
      ["one\r\ntwo\r\nthree\r\n", "one\r\ntwo\nthree\r\n"],
      ["one\ntwo", "one\ntwo\n"],
      ["one\ntwo\n", "one\ntwo"],
      ["one\ntwo", "ONE\ntwo\nthree"],
      ["", "new\nfile\n"],
      ["old\nfile", ""],
      ["a {\n}\nmid\na {\n}\n", "a {\n  x\n}\nmid\na {\n  x\n}\n"],
      ["\ufeffone\ntwo\n", "\ufeffone\nTWO\n"],
      ["--- a\n+++ b\n", "--- a\n@@ x\n+++ b\n"],
    ]
    for (const [before, after] of cases) {
      expect(asked(before, after)).toEqual(engine(before, after))
      expect(asked(before, after).length).toBeGreaterThan(0)
    }
  })

  test("are the engine's for random changes", () => {
    const next = (seed: number) => (seed * 1103515245 + 12345) & 0x7fffffff
    const walk = (seed: number, count: number) =>
      Array.from({ length: count }).reduce<number[]>((list) => [...list, next(list.at(-1) ?? seed)], [])
    const words = ["a", "b", "{", "}", "", "  x", "é"]
    for (let seed = 1; seed <= 150; seed++) {
      const roll = walk(seed, 100).map((value) => value >> 8)
      const eol = roll[0] % 3 === 0 ? "\r\n" : "\n"
      const base = roll.slice(1, 31).map((value) => words[value % words.length] + eol)
      const changed = base.flatMap((line, index) => {
        const value = roll[31 + index] % 8
        if (value === 0) return []
        if (value === 1) return [line, words[roll[61 + index] % words.length] + eol]
        if (value === 2) return [words[roll[61 + index] % words.length] + eol]
        return [line]
      })
      expect(asked(base.join(""), changed.join(""))).toEqual(engine(base.join(""), changed.join("")))
    }
  })

  test("a diff that leaves parts of the file out has none", () => {
    const long = Array.from({ length: 60 }, (_, index) => `line ${index}\n`)
    const short = formatPatch(structuredPatch("a.ts", "a.ts", long.join(""), long.with(30, "x\n").join(""), "", ""))
    expect(reviewBlocks(resolveFileDiff({ file: "a.ts", patch: short }))).toEqual([])
    expect(reviewBlocks(resolveFileDiff({ file: "a.ts", patch: "" }))).toEqual([])
  })
})

describe("reviewBlockPart", () => {
  const [changed, added, removed] = blocks("1\n2\n3\n4\n5\n6\n7\n8\n", "1\ntwo\nTWO\n3\n4\nnew\n5\n6\n8\n")

  test("the whole block, with where it is in the file now", () => {
    expect(reviewBlockPart(changed, 9)).toEqual({
      diff: "@@ -2,1 +2,2 @@\n-2\n+two\n+TWO",
      lines: { start: 2, end: 3 },
    })
    expect(reviewBlockPart(added, 9)).toEqual({ diff: "@@ -4,0 +6,1 @@\n+new", lines: { start: 6, end: 6 } })
    // Nothing is left of a removed line, so the lines around its place stand in for it.
    expect(reviewBlockPart(removed, 9)).toEqual({ diff: "@@ -7,1 +8,0 @@\n-7", lines: { start: 8, end: 9 } })
    const [gone] = blocks("a\nb\n", "")
    expect(reviewBlockPart(gone, 0)).toEqual({ diff: "@@ -1,2 +0,0 @@\n-a\n-b", lines: { start: 1, end: 1 } })
  })

  test("only the lines a selection covers, in either direction and over both sides", () => {
    expect(reviewBlockPart(changed, 9, { start: 3, end: 3, side: "additions" })).toEqual({
      diff: "@@ -1,0 +3,1 @@\n+TWO",
      lines: { start: 3, end: 3 },
    })
    const both = "@@ -2,1 +2,1 @@\n-2\n+two"
    expect(reviewBlockPart(changed, 9, { start: 2, side: "deletions", end: 2, endSide: "additions" })?.diff).toBe(both)
    expect(reviewBlockPart(changed, 9, { start: 2, side: "additions", end: 2, endSide: "deletions" })?.diff).toBe(both)
  })

  test("nothing when the selection reaches out of the block", () => {
    expect(reviewBlockPart(changed, 9, { start: 2, end: 4, side: "additions" })).toBeUndefined()
    expect(reviewBlockPart(changed, 9, { start: 1, end: 2, side: "additions" })).toBeUndefined()
    expect(reviewBlockPart(changed, 9, { start: 3, end: 3, side: "deletions" })).toBeUndefined()
  })

  test("a line leads to its block, and a block to its first row", () => {
    const list = [changed, added, removed]
    expect(reviewBlockAt(list, "additions", 3)).toBe(0)
    expect(reviewBlockAt(list, "additions", 6)).toBe(1)
    expect(reviewBlockAt(list, "deletions", 7)).toBe(2)
    expect(reviewBlockAt(list, "additions", 4)).toBe(-1)
    expect(reviewBlockAnchor(changed, false)).toEqual({ side: "deletions", lineNumber: 2 })
    expect(reviewBlockAnchor(changed, true)).toEqual({ side: "additions", lineNumber: 2 })
    expect(reviewBlockAnchor(added, false)).toEqual({ side: "additions", lineNumber: 6 })
    expect(reviewBlockAnchor(removed, true)).toEqual({ side: "deletions", lineNumber: 7 })
  })
})
