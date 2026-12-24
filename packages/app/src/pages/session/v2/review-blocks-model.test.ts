import { describe, expect, test } from "bun:test"
import { blockReferenceDiff, blockRefusal, blockUnanswered, fileFromFolder } from "./review-blocks-model"

describe("blockRefusal", () => {
  test("words the refusals a user can act on and leaves the rest to the engine", () => {
    const refusal = (reason: string) => ({ name: "FileUndoError", data: { message: "Nothing was changed.", reason } })
    expect(blockRefusal(refusal("busy"))).toBe("session.review.block.refused.busy")
    expect(blockRefusal(refusal("changed"))).toBe("session.review.block.refused.changed")
    // As the client throws it: the engine's answer is the cause of an Error.
    const thrown = new Error("Nothing was changed.", { cause: { body: refusal("changed") } })
    expect(blockRefusal(thrown)).toBe("session.review.block.refused.changed")
    expect(blockRefusal(refusal("expired"))).toBe("session.review.block.refused.expired")
    expect(blockRefusal(refusal("read-only"))).toBeUndefined()
    expect(blockRefusal(new Error("offline"))).toBeUndefined()
    expect(blockRefusal(undefined)).toBeUndefined()
  })

  test("a turn's changes have no newer version to look at", () => {
    const changed = { name: "FileUndoError", data: { message: "Nothing was changed.", reason: "changed" } }
    expect(blockRefusal(changed, "turn")).toBe("session.review.block.refused.changedTurn")
    expect(blockRefusal(changed, "git")).toBe("session.review.block.refused.changed")
  })
})

describe("blockUnanswered", () => {
  test("only a request that got no answer leaves open whether the file changed", () => {
    expect(blockUnanswered(new TypeError("Failed to fetch"))).toBe(true)
    expect(blockUnanswered(new Error("Not found", { cause: { body: {}, status: 404 } }))).toBe(false)
    expect(blockUnanswered({ name: "FileUndoError", data: { message: "busy", reason: "busy" } })).toBe(false)
  })
})

describe("blockReferenceDiff", () => {
  test("keeps an ordinary block whole and ends a very long one on a line, saying how much is missing", () => {
    expect(blockReferenceDiff("@@ -1,1 +1,1 @@\n-a\n+b")).toBe("@@ -1,1 +1,1 @@\n-a\n+b")
    const long = ["@@ -0,0 +1,2000 @@", ...Array.from({ length: 2000 }, (_, index) => `+line ${index}`)]
    const cut = blockReferenceDiff(long.join("\n")).split("\n")
    expect(cut.length).toBeLessThan(1700)
    expect(cut.slice(0, -1)).toEqual(long.slice(0, cut.length - 1))
    expect(cut.at(-1)).toBe(`[${long.length - cut.length + 1} more lines]`)
  })

  test("a single line longer than the limit is cut inside the line", () => {
    const cut = blockReferenceDiff(`@@ -0,0 +1,1 @@\n+${"x".repeat(50_000)}`)
    expect(cut.length).toBeLessThan(16_200)
    expect(cut).toContain("+xxx")
  })
})

describe("fileFromFolder", () => {
  test("names a file from the folder that is open, and one outside it by its whole path", () => {
    const place = { worktree: "/repo", directory: "/repo/packages/app" }
    expect(fileFromFolder("packages/app/src/a.ts", place)).toBe("src/a.ts")
    expect(fileFromFolder("packages/application/a.ts", place)).toBe("/repo/packages/application/a.ts")
    expect(fileFromFolder("src/a.ts", { worktree: "/repo", directory: "/repo/" })).toBe("src/a.ts")
    expect(fileFromFolder("app/a.ts", { worktree: "C:\\repo", directory: "C:\\repo\\app" })).toBe("a.ts")
    // Before the engine has said where the repository is.
    expect(fileFromFolder("src/a.ts", { worktree: "", directory: "" })).toBe("src/a.ts")
  })
})
