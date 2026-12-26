import { describe, expect, test } from "bun:test"
import { formatPatch, structuredPatch } from "diff"
import { FileBlock } from "@vectordevai/core/util/file-block"

const patch = (before: string, after: string) =>
  formatPatch(structuredPatch("a", "a", before, after, "", "", { context: Number.MAX_SAFE_INTEGER }))

const lines = (value: string) => FileBlock.lines(FileBlock.bytes(value))

/** The blocks a viewer would draw for two texts. */
const drawn = (before: string, after: string): FileBlock.Block[] => {
  const base = lines(before)
  const current = lines(after)
  return (FileBlock.runs(base, current) ?? []).map((run) => ({
    line: run.before.start + 1,
    before: FileBlock.text(base.slice(run.before.start, run.before.start + run.before.count).join("")),
    after: FileBlock.text(current.slice(run.after.start, run.after.start + run.after.count).join("")),
  }))
}

const undo = (before: string, disk: string, block: FileBlock.Block, fold = false) => {
  const change = FileBlock.undo({ disk: lines(disk), base: lines(before), fold, block })
  return typeof change === "string" ? change : FileBlock.text(change.lines.join(""))
}

describe("FileBlock.sides", () => {
  test("reads both versions out of a full patch, with their line endings and final newlines", () => {
    const cases = [
      ["a\nb\nc\n", "a\nB\nc\n"],
      ["a\r\nb\r\n", "a\r\nB\r\n"],
      ["a\nb", "a\nb\n"],
      ["a\nb\n", "a\nb"],
      ["a\nb", "a\nc"],
      ["", "new\n"],
      ["gone", ""],
      ["\\ odd\n-x\n+y\n", "\\ odd\n+y\n"],
    ]
    for (const [before, after] of cases)
      expect(FileBlock.sides(patch(before, after))).toEqual({
        before: FileBlock.lines(before),
        after: FileBlock.lines(after),
      })
  })

  test("refuses a patch that leaves part of the file out", () => {
    const long = Array.from({ length: 40 }, (_, index) => `line ${index}\n`)
    const short = formatPatch(structuredPatch("a", "a", long.join(""), long.with(20, "x\n").join(""), "", ""))
    const two = formatPatch(
      structuredPatch("a", "a", long.join(""), long.with(2, "x\n").with(30, "y\n").join(""), "", ""),
    )
    expect(FileBlock.sides(short)).toBeUndefined()
    expect(FileBlock.sides(two)).toBeUndefined()
    expect(FileBlock.sides("")).toBeUndefined()
    expect(FileBlock.sides("diff --git a/x b/x\nBinary files a/x and b/x differ\n")).toBeUndefined()
  })
})

describe("FileBlock.undo", () => {
  test("puts back one block and leaves the others", () => {
    const before = "one\ntwo\nthree\nfour\nfive\n"
    const after = "one\nTWO\nthree\nfour\nadded\nfive\n"
    const [first, second] = drawn(before, after)
    expect(first).toEqual({ line: 2, before: "two\n", after: "TWO\n" })
    expect(second).toEqual({ line: 5, before: "", after: "added\n" })
    expect(undo(before, after, first)).toBe("one\ntwo\nthree\nfour\nadded\nfive\n")
    expect(undo(before, after, second)).toBe("one\nTWO\nthree\nfour\nfive\n")
  })

  test("keeps CRLF, and a file with mixed endings, as they are", () => {
    const before = "one\r\ntwo\r\nthree\nfour\r\n"
    const after = "one\r\nTWO\r\nextra\r\nthree\nfour\r\n"
    expect(undo(before, after, drawn(before, after)[0])).toBe(before)
  })

  test("a block may be only a line ending", () => {
    const before = "one\r\ntwo\r\nthree\r\n"
    const after = "one\r\ntwo\nthree\r\n"
    const [block] = drawn(before, after)
    expect(block).toEqual({ line: 2, before: "two\r\n", after: "two\n" })
    expect(undo(before, after, block)).toBe(before)
  })

  test("a file git compared with LF endings gets back lines with the ending it has on disk", () => {
    const before = "one\ntwo\nthree\n"
    const block = { line: 2, before: "two\n", after: "TWO\n" }
    expect(undo(before, "one\r\nTWO\r\nthree\r\n", block, true)).toBe("one\r\ntwo\r\nthree\r\n")
    expect(undo(before, "one\r\nthree\r\n", { line: 2, before: "two\n", after: "" }, true)).toBe(
      "one\r\ntwo\r\nthree\r\n",
    )
  })

  test("the final newline comes back, or goes, with its own block only", () => {
    const before = "one\ntwo\nthree"
    const after = "ONE\ntwo\nthree\n"
    const [first, last] = drawn(before, after)
    expect(undo(before, after, first)).toBe("one\ntwo\nthree\n")
    expect(undo(before, after, last)).toBe("ONE\ntwo\nthree")
  })

  test("two identical blocks are told apart", () => {
    const before = "start\nx {\n}\nmiddle\nx {\n}\nend\n"
    const after = "start\nx {\n  log()\n}\nmiddle\nx {\n  log()\n}\nend\n"
    const [first, second] = drawn(before, after)
    expect(first.after).toBe(second.after)
    expect(undo(before, after, first)).toBe("start\nx {\n}\nmiddle\nx {\n  log()\n}\nend\n")
    expect(undo(before, after, second)).toBe("start\nx {\n  log()\n}\nmiddle\nx {\n}\nend\n")
    // The first was taken out by hand since: the second must not go in its place.
    expect(undo(before, "start\nx {\n}\nmiddle\nx {\n  log()\n}\nend\n", first)).toBe("changed")
  })

  test("an edit elsewhere since the diff is kept, an edit in or against the block refuses", () => {
    const before = "1\n2\n3\n4\n5\n6\n"
    const after = "1\n2\nTHREE\n4\n5\n6\n"
    const [block] = drawn(before, after)
    expect(undo(before, "0\n1\n2\nTHREE\n4\n5\nsix\n", block)).toBe("0\n1\n2\n3\n4\n5\nsix\n")
    expect(undo(before, "1\n2\nTHREE!\n4\n5\n6\n", block)).toBe("changed")
    expect(undo(before, "1\n2\nTHREE\nmore\n4\n5\n6\n", block)).toBe("changed")
    expect(undo(before, "1\ntwo\nTHREE\n4\n5\n6\n", block)).toBe("changed")
    expect(undo(before, before, block)).toBe("changed")
    expect(undo(before, "", block)).toBe("changed")
  })

  test("bytes that are not UTF-8 stay as they are", () => {
    const base = FileBlock.lines("caf\xe9\ntwo\n\xff\xfe\n")
    const disk = FileBlock.lines("caf\xe9\nTWO\n\xff\xfe\n")
    const change = FileBlock.undo({ disk, base, fold: false, block: { line: 2, before: "two\n", after: "TWO\n" } })
    expect(typeof change === "string" ? change : change.lines).toEqual(base)
  })
})

describe("FileBlock.folded", () => {
  test("knows the same file under other line endings from another file", () => {
    expect(FileBlock.folded(["a\r\n", "b"], ["a\r\n", "b"])).toBe(false)
    expect(FileBlock.folded(["a\r\n", "b\n"], ["a\n", "b\n"])).toBe(true)
    expect(FileBlock.folded(["a\r\n"], ["b\n"])).toBeUndefined()
    expect(FileBlock.folded(["a\n"], ["a\r\n"])).toBeUndefined()
  })
})

describe("FileBlock.redo", () => {
  const before = "1\n2\n3\n4\n5\n6\n7\n"
  const after = "1\ntwo\nmore\n3\n4\n5\n7\n"
  const [first, second] = drawn(before, after)
  const taken = (disk: string, block: FileBlock.Block) => {
    const change = FileBlock.undo({ disk: lines(disk), base: lines(before), fold: false, block })
    if (typeof change === "string") throw new Error(change)
    return change
  }
  const redo = (change: FileBlock.Change, now: readonly string[]) =>
    FileBlock.redo({ was: change.lines, now, change })?.lines.join("")

  test("puts the block back exactly", () => {
    for (const block of [first, second]) {
      const change = taken(after, block)
      expect(redo(change, change.lines)).toBe(after)
    }
  })

  test("in any order, when several blocks were undone", () => {
    const one = taken(after, first)
    const two = taken(one.lines.join(""), second)
    expect(two.lines.join("")).toBe(before)
    const back = FileBlock.redo({ was: one.lines, now: two.lines, change: one })
    expect(back?.lines.join("")).toBe("1\ntwo\nmore\n3\n4\n5\n6\n7\n")
    expect(redo(two, back?.lines ?? [])).toBe(after)
  })

  test("refuses when the block's place changed since", () => {
    const change = taken(after, first)
    expect(redo(change, lines("1\n2!\n3\n4\n5\n7\n"))).toBeUndefined()
    expect(redo(change, lines("1\nnew\n2\n3\n4\n5\n7\n"))).toBeUndefined()
    expect(redo(change, lines("other\n"))).toBeUndefined()
    // Nothing is left of an undone addition, so a line added in its place leaves two orders to choose from.
    const added = FileBlock.undo({
      disk: lines("a\nx\nb\n"),
      base: lines("a\nb\n"),
      fold: false,
      block: { line: 2, before: "", after: "x\n" },
    })
    if (typeof added === "string") throw new Error(added)
    expect(redo(added, lines("a\ny\nb\n"))).toBeUndefined()
    expect(redo(added, lines("0\na\nb\n"))).toBe("0\na\nx\nb\n")
  })
})

test("any block of a random change can be undone and put back to the byte", () => {
  // A fixed generator, so a failure names the same case every time.
  const next = (seed: number) => (seed * 1103515245 + 12345) & 0x7fffffff
  const walk = (seed: number, count: number): number[] =>
    Array.from({ length: count }).reduce<number[]>((list) => [...list, next(list.at(-1) ?? seed)], [])
  const words = ["a", "b", "{", "}", "", "  x", "é", "日本"]
  for (let seed = 1; seed <= 300; seed++) {
    const roll = walk(seed, 60).map((value) => value >> 8)
    const eol = roll[0] % 3 === 0 ? "\r\n" : "\n"
    const base = roll.slice(1, 16).map((value) => words[value % words.length] + eol)
    const changed = base.flatMap((line, index) => {
      const value = roll[16 + index] % 7
      if (value === 0) return []
      if (value === 1) return [line, words[roll[32 + index] % words.length] + eol]
      if (value === 2) return [words[roll[32 + index] % words.length] + eol]
      return [line]
    })
    const trim = (list: string[], cut: boolean) => (cut ? list.join("").replace(/\r?\n$/, "") : list.join(""))
    const before = trim(base, roll[50] % 3 === 0)
    const after = trim(changed, roll[51] % 3 === 0)
    if (before === after) continue
    const sides = FileBlock.sides(FileBlock.bytes(patch(before, after)))
    if (before && after) expect(sides?.after.join("")).toBe(FileBlock.bytes(after))
    for (const block of drawn(before, after)) {
      const change = FileBlock.undo({ disk: lines(after), base: lines(before), fold: false, block })
      if (typeof change === "string") throw new Error(`seed ${seed}: ${change}`)
      expect(drawn(before, FileBlock.text(change.lines.join(""))).length).toBeLessThan(drawn(before, after).length)
      expect(FileBlock.redo({ was: change.lines, now: change.lines, change })?.lines.join("")).toBe(
        FileBlock.bytes(after),
      )
    }
  }
})
