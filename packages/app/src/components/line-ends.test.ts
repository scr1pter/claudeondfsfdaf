import { describe, expect, test } from "bun:test"
import { keepLineEnds, lineEnd, lineFeeds, offsetOf } from "./line-ends"

describe("line ends", () => {
  test("the end most lines have, and none for one line", () => {
    expect(lineEnd("a")).toBeUndefined()
    expect(lineEnd("a\nb")).toBe("\n")
    expect(lineEnd("a\r\nb\r\nc\n")).toBe("\r\n")
    expect(lineEnd("a\r\nb\n")).toBe("\n")
  })

  test("nothing changed gives back the same text, whatever its ends", () => {
    for (const text of ["", "a", "a\nb\n", "a\r\nb\r\n", "a\nb\r\nc\rd", "\r\n\n\r\n", "\r\r\n"])
      expect(keepLineEnds(text, lineFeeds(text), lineEnd(text) ?? "\n")).toBe(text)
  })

  test("a changed, new or removed line leaves the others' ends", () => {
    const mixed = "a\nb\r\nc\nd\r\n"
    expect(keepLineEnds(mixed, "a\nbb\nc\nd\n", "\n")).toBe("a\nbb\r\nc\nd\r\n")
    expect(keepLineEnds(mixed, "a\nb\nnew\nc\nd\n", "\r\n")).toBe("a\nb\r\nnew\r\nc\nd\r\n")
    expect(keepLineEnds(mixed, "a\nc\nd\n", "\n")).toBe("a\nc\nd\r\n")
    expect(keepLineEnds(mixed, "a\nb\nc\nd", "\n")).toBe("a\nb\r\nc\nd")
    expect(keepLineEnds(mixed, "a\nb\nc\nd\ne\n", "\n")).toBe("a\nb\r\nc\nd\r\ne\n")
    expect(keepLineEnds("x\nx\r\nx", "x\nx\nx\nx", "\n")).toBe("x\nx\r\nx\nx")
  })

  test("a text that was emptied gets the file's end back", () => {
    expect(keepLineEnds("", "a\nb", "\r\n")).toBe("a\r\nb")
    expect(keepLineEnds("", "a\nb", "\n")).toBe("a\nb")
  })

  test("a place counts the file's own ends", () => {
    const text = "ab\r\nc\nde"
    expect(offsetOf(text, { lineNumber: 1, column: 2 })).toBe(1)
    expect(offsetOf(text, { lineNumber: 2, column: 1 })).toBe(4)
    expect(offsetOf(text, { lineNumber: 3, column: 3 })).toBe(8)
  })
})
