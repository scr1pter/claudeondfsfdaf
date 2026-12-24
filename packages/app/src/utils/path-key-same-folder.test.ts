import { describe, expect, test } from "bun:test"
import { sameFolder } from "./path-key"
import { parseReviewDiff } from "./unified-diff"

describe("sameFolder", () => {
  test("Windows spellings of one folder are the same, other folders are not", () => {
    expect(sameFolder("C:/Repo/web", "c:\\repo\\web\\")).toBe(true)
    expect(sameFolder("C:/repo", "C:/repo2")).toBe(false)
    expect(sameFolder("/work/app/", "/work/app")).toBe(true)
    expect(sameFolder("/work/App", "/work/app")).toBe(false)
  })
})

describe("the diff of an agent's work", () => {
  test("a file that is not shown keeps its whole name, spaces included", () => {
    const [file] = parseReviewDiff(
      "diff --git a/my b/logo one.png b/my b/logo one.png\nnew file mode 100644\nBinary files /dev/null and b/my b/logo one.png differ\nNot shown: 3 bytes, sha256 aa",
    )
    expect({ path: file!.path, binary: file!.binary }).toEqual({ path: "my b/logo one.png", binary: true })
  })

  test("a managed copy shows its hunks and is approved as a whole file", () => {
    const [file] = parseReviewDiff("diff --vector a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1,1 +1,1 @@\n-a\n+b")
    expect({ hunks: file!.hunks.length, parts: file!.supportsHunks }).toEqual({ hunks: 1, parts: false })
  })
})
