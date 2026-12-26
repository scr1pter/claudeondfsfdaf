import { describe, expect, test } from "bun:test"
import type { QuestionRequest, Session } from "@vectordevai/sdk/v2/client"
import { sessionQuestionRequest } from "@/pages/session/composer/session-request-tree"
import {
  archivedTreeIDs,
  sessionActivity,
  sessionAfterRemoval,
  sessionTreeIDs,
  transcriptView,
} from "./session-actions-model"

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

  test("archiving drops the session and its helpers, but not one that works or waits, nor those above it", () => {
    const sessions = [
      { id: "root" },
      { id: "idle", parentID: "root" },
      { id: "between", parentID: "root" },
      { id: "busy", parentID: "between" },
      { id: "busy-idle", parentID: "busy" },
      { id: "other" },
      { id: "other-busy", parentID: "other" },
    ]
    const dropped = (...busy: string[]) => [...archivedTreeIDs(sessions, "root", (id) => busy.includes(id))].sort()
    expect(dropped()).toEqual(["between", "busy", "busy-idle", "idle", "root"])
    expect(dropped("busy", "other-busy")).toEqual(["busy-idle", "idle", "root"])
    // The session itself always leaves, also while it works.
    expect(dropped("root")).toEqual(["between", "busy", "busy-idle", "idle", "root"])
  })

  test("a helper's open question is found again after Archive and Unarchive", () => {
    const root = { id: "root" } as Session
    const list = [root, { id: "helper", parentID: "root" }, { id: "asks", parentID: "helper" }] as Session[]
    const questions = { asks: [{ id: "question" } as QuestionRequest] }
    const dropped = archivedTreeIDs(list, "root", (id) => id in questions)
    const archived = list.filter((item) => !dropped.has(item.id))
    expect(archived.some((item) => item.id === "root")).toBe(false)
    // Unarchive puts back the session alone.
    expect(sessionQuestionRequest([root, ...archived], questions, "root")?.id).toBe("question")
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
  test("a question for the person wins over a running verification, and that over a working agent", () => {
    const activity = (waiting: boolean, testing: boolean, working: boolean) =>
      sessionActivity({ waiting, testing, working })
    expect(activity(true, true, true)).toEqual({ status: "waiting", label: "Waiting for you" })
    expect(activity(false, true, true)).toEqual({ status: "testing", label: "Testing" })
    expect(activity(false, false, true)).toEqual({ status: "working", label: "Agent working" })
    expect(activity(false, false, false)).toEqual({ status: "ready", label: "Ready" })
  })
})
