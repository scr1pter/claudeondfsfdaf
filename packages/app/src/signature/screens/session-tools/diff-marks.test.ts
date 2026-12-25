import { describe, expect, test } from "bun:test"
import { diffMarks } from "./diff-marks"

describe("diffMarks", () => {
  test("numbers the added lines by the new file and marks the changed word", () => {
    const marks = diffMarks(
      [
        "--- a/a.ts",
        "+++ b/a.ts",
        "@@ -10,3 +10,4 @@ export function a() {",
        " const verified = finding.modelEvidence",
        "-if (!verified) return 'missing'",
        "+if (!verified?.at) return 'missing'",
        "+return verified.ok",
        " }",
      ].join("\n"),
    )
    expect(marks.added).toEqual([11, 12])
    expect(marks.removedAbove).toEqual([11])
    expect(marks.words).toEqual([{ line: 11, start: 14, end: 18 }])
  })

  test("marks where lines were only removed, in the middle and at the end of the file", () => {
    expect(diffMarks("@@ -4,3 +4,1 @@\n a\n-b\n-c").removedAbove).toEqual([5])
    expect(diffMarks("@@ -1,2 +0,0 @@\n-a\n-b").removedAbove).toEqual([1])
    expect(diffMarks("@@ -5 +4,0 @@\n-a").removedAbove).toEqual([5])
  })

  test("a rewritten line gets no word highlight", () => {
    expect(diffMarks("@@ -1 +1 @@\n-const a = 1\n+return props.items.map(row)").words).toEqual([])
  })

  test("pairs lines inside one block only", () => {
    const marks = diffMarks("@@ -1,3 +1,3 @@\n-first line here\n same\n+first line, here\n same")
    expect(marks.words).toEqual([])
    expect(marks.added).toEqual([2])
  })

  test("restarts at each hunk, and ignores the no-newline note and another file's header", () => {
    const marks = diffMarks(
      "@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n@@ -20,0 +21,2 @@\n+c\n+d\ndiff --git a/x b/x\n+++ b/x",
    )
    expect(marks.added).toEqual([1, 21, 22])
  })

  test("no patch, no marks", () => {
    expect(diffMarks(undefined)).toEqual({ added: [], removedAbove: [], words: [] })
    expect(diffMarks("")).toEqual({ added: [], removedAbove: [], words: [] })
  })
})
