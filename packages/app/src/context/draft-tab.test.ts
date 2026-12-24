import { describe, expect, test } from "bun:test"
import { localCheckout, sameRepository, updatedDraft } from "./draft-tab"

const draft = { server: "local", directory: "/repo/a", worktree: "/worktrees/a-1" as string | undefined }

describe("a draft's worktree", () => {
  test("does not follow the draft to another repository or server", () => {
    expect(updatedDraft(draft, { directory: "/repo/b" }).worktree).toBeUndefined()
    expect(updatedDraft(draft, { server: "cloud", directory: "/repo/a" }).worktree).toBeUndefined()
    expect(updatedDraft(draft, { server: "local", directory: "/repo/a" }).worktree).toBe("/worktrees/a-1")
  })

  test("a new one is made wherever the draft goes, and a new choice wins", () => {
    expect(updatedDraft({ ...draft, worktree: "create" }, { directory: "/repo/b" }).worktree).toBe("create")
    expect(updatedDraft(draft, { directory: "/repo/b", worktree: "/worktrees/b-1" }).worktree).toBe("/worktrees/b-1")
    expect(updatedDraft(draft, { worktree: undefined }).worktree).toBeUndefined()
  })

  test("one that was made belongs to the draft only while it stays where it was sent from", () => {
    expect(sameRepository({ ...draft, worktree: "create" }, draft)).toBe(true)
    expect(sameRepository({ ...draft, directory: "/repo/b" }, draft)).toBe(false)
    expect(sameRepository({ ...draft, server: "cloud" }, draft)).toBe(false)
    expect(sameRepository(undefined, draft)).toBe(false)
  })
})

describe("Local checkout", () => {
  const root = "/repo"

  test("is the repository's own folder when that or one of its worktrees was opened", () => {
    expect(localCheckout({ opened: root, root, worktrees: [] })).toBe("main")
    expect(localCheckout({ opened: "/trees/one", root, worktrees: ["/trees/one"] })).toBe(root)
  })

  test("is the opened folder when that is inside the repository, or in none", () => {
    expect(localCheckout({ opened: "/repo/packages/app", root, worktrees: ["/trees/one"] })).toBeUndefined()
    expect(localCheckout({ opened: "/plain", root: undefined, worktrees: [] })).toBeUndefined()
  })
})
