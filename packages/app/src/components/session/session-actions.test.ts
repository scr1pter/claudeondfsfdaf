import { describe, expect, test } from "bun:test"
import { sessionActivity, sessionAfterRemoval, sessionTreeIDs, transcriptView } from "./session-actions-model"

describe("session actions", () => {
  test("a session leaves the list with every session under it", () => {
    const sessions = [
      { id: "root" },
      { id: "child", parentID: "root" },
      { id: "grandchild", parentID: "child" },
      { id: "other" },
      { id: "other-child", parentID: "other" },
    ]
    expect([...sessionTreeIDs(sessions, "root")].sort()).toEqual(["child", "grandchild", "root"])
    expect([...sessionTreeIDs(sessions, "grandchild")]).toEqual(["grandchild"])
  })

  test("the next session shows after a removal, else the one before", () => {
    const sessions = [{ id: "a" }, { id: "b" }, { id: "c" }]
    expect(sessionAfterRemoval(sessions, "b")?.id).toBe("c")
    expect(sessionAfterRemoval(sessions, "c")?.id).toBe("b")
    expect(sessionAfterRemoval([{ id: "a" }], "a")).toBeUndefined()
    expect(sessionAfterRemoval(sessions, "missing")).toBeUndefined()
  })

  test("Transcript view reads Verbose only when all three settings are on", () => {
    expect(transcriptView({ reasoning: true, shell: true, edits: true })).toBe("verbose")
    expect(transcriptView({ reasoning: true, shell: false, edits: true })).toBe("normal")
    expect(transcriptView({ reasoning: false, shell: false, edits: false })).toBe("normal")
  })
})

describe("session header state", () => {
  test("a running verification wins over a working agent", () => {
    expect(sessionActivity({ testing: true, working: true })).toEqual({ status: "testing", label: "Testing" })
    expect(sessionActivity({ testing: false, working: true })).toEqual({ status: "working", label: "Agent working" })
    expect(sessionActivity({ testing: false, working: false })).toEqual({ status: "ready", label: "Ready" })
  })
})
