import { describe, expect, test } from "bun:test"
import { textMoves, type TextPlace } from "./text-moves"

/** Applies the edits as the editor does: from the last to the first, by lines. */
function apply(before: string, after: string) {
  return textMoves(before, after)
    .edits.toReversed()
    .reduce((lines, edit) => lines.toSpliced(edit.from, edit.to - edit.from, ...edit.lines), before.split("\n"))
    .join("\n")
}

/** The new text with a letter typed at the caret that stood at `|` in the old one. */
function type(marked: string, after: string) {
  const before = marked.replace("|", "")
  const upTo = marked.slice(0, marked.indexOf("|")).split("\n")
  const place = textMoves(before, after).place({ line: upTo.length, column: upTo.at(-1)!.length + 1 })
  expect(apply(before, after)).toBe(after)
  return put(after, place)
}

function put(text: string, place: TextPlace) {
  const lines = text.split("\n")
  const line = lines[place.line - 1]!
  lines[place.line - 1] = `${line.slice(0, place.column - 1)}@${line.slice(place.column - 1)}`
  return lines.join("\n")
}

describe("textMoves", () => {
  test("a caret stays with its line when lines come in above, below and right under it", () => {
    expect(type("a\nb|\nc", "new\na\nb\nunder\nc\nlast")).toBe("new\na\nb@\nunder\nc\nlast")
    expect(type("a\n|b", "a\nnew\nb")).toBe("a\nnew\n@b")
  })

  test("text put after the last line does not take the caret along", () => {
    expect(type("a\nfoo|", "a\nfoo\nbar")).toBe("a\nfoo@\nbar")
    expect(type("foo|", "foo\n")).toBe("foo@\n")
  })

  test("a block that is wrapped and indented keeps the caret in its line and word", () => {
    expect(type("one()\ntwo()\nthree()|", "try {\n  one()\n  two()\n  three()\n} catch {}")).toBe(
      "try {\n  one()\n  two()\n  three()@\n} catch {}",
    )
    expect(type("one()\ntw|o()", "  one()\n  two()")).toBe("  one()\n  tw@o()")
    expect(type("  |two()", "    two()")).toBe("    @two()")
  })

  test("a line that changes is found by its words, else by its turn", () => {
    expect(type("const a = 1|", "const a = 2\nconst b = 1")).toBe("const a = 2@\nconst b = 1")
    expect(type("x\nconst a = 1|\ny", "x\n// a note\nconst a = 12\ny")).toBe("x\n// a note\nconst a = 1@2\ny")
    expect(type("call(|a)", "call(a, b)")).toBe("call(@a, b)")
    expect(type("call(a)|", "call(a, b)")).toBe("call(a, b)@")
  })

  test("a line that is gone leaves the caret before what followed it", () => {
    expect(type("a\nb|\nc", "a\nc")).toBe("a\n@c")
    expect(type("a\nb|", "a")).toBe("a@")
    expect(type("a|", "")).toBe("@")
  })

  test("a selection of whole lines does not grow over a line put under it", () => {
    expect(textMoves("a\nb\nc", "a\nb\nnew\nc").end({ line: 3, column: 1 })).toEqual({ line: 3, column: 1 })
    expect(textMoves("a\nb\nc", "new\na\nb\nc").end({ line: 3, column: 1 })).toEqual({ line: 4, column: 1 })
    expect(textMoves("a\nb\nc", "a\nbb\nc").end({ line: 2, column: 2 })).toEqual({ line: 2, column: 2 })
  })

  test("a selected line that is taken out does not leave the next one selected", () => {
    const one = textMoves("a\nb\nc\nd", "a\nc\nd")
    expect([one.place({ line: 2, column: 1 }), one.end({ line: 3, column: 1 })]).toEqual([
      { line: 2, column: 1 },
      { line: 2, column: 1 },
    ])
    const two = textMoves("a\nb\nc\nd", "a\nb\nd")
    expect([two.place({ line: 2, column: 1 }), two.end({ line: 4, column: 1 })]).toEqual([
      { line: 2, column: 1 },
      { line: 3, column: 1 },
    ])
  })

  test("a file that is new nearly throughout is still quick, and what is left keeps the caret", () => {
    const old = Array.from({ length: 20_000 }, (_, index) => `row ${index}`)
    const now = old.map((line, index) => (index === 19_000 ? line : `${line} ${index * 7}`))
    const start = performance.now()
    const moves = textMoves([...old, "keep me", "end"].join("\n"), ["first", ...now, "keep me", "END"].join("\n"))
    expect(performance.now() - start).toBeLessThan(1_000)
    expect(moves.place({ line: 20_001, column: 8 })).toEqual({ line: 20_002, column: 8 })
  })

  test("a formatter's new indent for a whole file moves no caret to another line", () => {
    const old = Array.from({ length: 1_200 }, (_, index) => `row ${index}`)
    const before = [...old, "keep me|", "last"].join("\n")
    const after = [...old.map((line) => `  ${line}`), "keep me", "LAST"].join("\n")
    expect(type(before, after)).toBe(after.replace("keep me", "keep me@"))
  })

  test("the edits make the new text", () => {
    const lines = Array.from({ length: 60 }, (_, index) => `line ${index % 7}`)
    for (let step = 1; step < 20; step += 1) {
      const next = lines.flatMap((line, index) =>
        index % step === 1 ? [] : index % (step + 2) ? [line] : [` ${line}`, "x😀"],
      )
      expect(apply(lines.join("\n"), next.join("\n"))).toBe(next.join("\n"))
      expect(apply(next.join("\n"), lines.join("\n"))).toBe(lines.join("\n"))
    }
    expect(textMoves("same\n", "same\n").edits).toEqual([])
    expect(apply("", "one\ntwo")).toBe("one\ntwo")
    expect(apply("one\ntwo", "")).toBe("")
  })
})
