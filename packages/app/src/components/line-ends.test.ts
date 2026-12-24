import { describe, expect, test } from "bun:test"
import { changeEnds, keepLineEnds, lineEnds, lineFeeds, offsetOf, withLineEnds } from "./line-ends"

const mixed = "a\nb\r\nc\r\nd\ne\n"

describe("line ends", () => {
  test("the kind a new line gets: what most lines have, or what the file had, and never the computer's", () => {
    expect(lineEnds("a")).toEqual({ each: undefined, most: "\n" })
    expect(lineEnds("", "\r\n")).toEqual({ each: undefined, most: "\r\n" })
    expect(lineEnds("a\nb", "\r\n")).toEqual({ each: undefined, most: "\n" })
    expect(lineEnds("a\r\nb\r\n")).toEqual({ each: undefined, most: "\r\n" })
    expect(lineEnds("a\rb\r")).toEqual({ each: undefined, most: "\r" })
    expect(lineEnds("a\r\nb\r\nc\n")).toEqual({ each: ["\r\n", "\r\n", "\n"], most: "\r\n" })
  })

  test("nothing changed gives back the same text, whatever its ends", () => {
    for (const text of ["", "a", "a\nb\n", "a\r\nb\r\n", "a\nb\r\nc\rd", "\r\n\n\r\n", "\r\r\n", "\r\r", mixed]) {
      expect(withLineEnds(lineFeeds(text), lineEnds(text))).toBe(text)
      expect(keepLineEnds(text, lineFeeds(text))).toBe(text)
    }
  })

  test("a line put in or taken out leaves the others' ends, also at two places at once", () => {
    const ends = lineEnds(mixed)
    expect(withLineEnds("a\nd\ne\n", changeEnds(ends, [{ at: 1, removed: 2, added: 0 }]))).toBe("a\nd\ne\n")
    expect(
      withLineEnds(
        "x\na\nb\nc\nd\ny\ne\n",
        changeEnds(ends, [
          { at: 4, removed: 0, added: 1 },
          { at: 0, removed: 0, added: 1 },
        ]),
      ),
    ).toBe("x\na\nb\r\nc\r\nd\ny\ne\n")
    // Backspace takes the end of the line above, Enter gives the new one to the first half.
    expect(withLineEnds("ab\nc\nd\ne\n", changeEnds(ends, [{ at: 0, removed: 1, added: 0 }]))).toBe("ab\r\nc\r\nd\ne\n")
    expect(withLineEnds("a\nb\n\nc\nd\ne\n", changeEnds(ends, [{ at: 1, removed: 0, added: 1 }]))).toBe(
      "a\nb\n\r\nc\r\nd\ne\n",
    )
  })

  test("a moved line takes its end along", () => {
    expect(
      withLineEnds(
        "a\nc\nb\nd\ne\n",
        changeEnds(lineEnds("a\nb\r\nc\r\nd\ne\n"), [
          { at: 1, removed: 0, added: 1 },
          { at: 2, removed: 1, added: 0 },
        ]),
      ),
    ).toBe("a\nc\r\nb\r\nd\ne\n")
  })

  test("a rewritten file keeps the ends of the lines that are still there", () => {
    expect(keepLineEnds(mixed, "new\na\nb\nc\nd\nnew\ne\n")).toBe("new\na\nb\r\nc\r\nd\nnew\ne\n")
    expect(keepLineEnds(mixed, "a\nB changed\nc\nd\ne\n")).toBe("a\nB changed\r\nc\r\nd\ne\n")
    expect(keepLineEnds(mixed, "a\nc\nd\ne\n")).toBe("a\nc\r\nd\ne\n")
    expect(keepLineEnds("a\nb\r\nc", "a\nb\nc\nd")).toBe("a\nb\r\nc\nd")
    expect(keepLineEnds("a\r\nb\r\n", "a\nx\nb\n")).toBe("a\r\nx\r\nb\r\n")
    // A piece of one line has no end of its own: the file says which.
    expect(keepLineEnds("a", "a\nb", "\r\n")).toBe("a\r\nb")
  })

  test("a place counts the file's own ends", () => {
    const text = "ab\r\nc\nde"
    expect(offsetOf(text, { lineNumber: 1, column: 2 })).toBe(1)
    expect(offsetOf(text, { lineNumber: 2, column: 1 })).toBe(4)
    expect(offsetOf(text, { lineNumber: 3, column: 3 })).toBe(8)
  })
})
