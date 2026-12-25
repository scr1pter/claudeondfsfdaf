import { describe, expect, test } from "bun:test"
import { homeDraft, missing, recentProjects, setupSteps, showsSetup } from "./new-session-model"

const project = (worktree: string, server?: string) => ({ worktree, server: server ? { key: server } : undefined })

describe("recentProjects", () => {
  const all = ["/a", "/b", "/c", "/d", "/e", "/f"].map((path) => project(path))

  test("keeps the app's order and stops at four", () => {
    expect(recentProjects(all).map((item) => item.worktree)).toEqual(["/a", "/b", "/c", "/d"])
  })

  test("a chosen project that already shows does not move", () => {
    expect(recentProjects(all, all[2]).map((item) => item.worktree)).toEqual(["/a", "/b", "/c", "/d"])
  })

  test("a chosen project further down takes the last place", () => {
    expect(recentProjects(all, all[5]).map((item) => item.worktree)).toEqual(["/a", "/b", "/c", "/f"])
  })

  test("the same folder on two servers is two projects", () => {
    const list = [project("/a", "one"), project("/a", "two")]
    expect(recentProjects(list, list[1], 1).map((item) => item.server?.key)).toEqual(["two"])
  })

  test("no projects, no pills", () => {
    expect(recentProjects([])).toEqual([])
  })
})

describe("homeDraft", () => {
  const tabs = [
    { type: "draft", draftID: "old", server: "local", directory: "/work/app" },
    { type: "session", server: "local", sessionId: "ses_1" },
    { type: "draft", draftID: "new", server: "local", directory: "/work/app" },
    { type: "draft", draftID: "other", server: "local", directory: "/work/site" },
    { type: "draft", draftID: "remote", server: "remote", directory: "/work/app" },
  ]

  test("goes back to the newest draft in the last project", () => {
    expect(homeDraft({ tabs, server: "local", project: "/work/app", folder: "/home" })).toEqual({ draftID: "new" })
  })

  test("a draft on another server is not this one", () => {
    expect(homeDraft({ tabs, server: "third", project: "/work/app" })).toEqual({
      server: "third",
      directory: "/work/app",
    })
  })

  test("without a project it uses the server's own folder", () => {
    expect(homeDraft({ tabs, server: "local", folder: "/home" })).toEqual({ server: "local", directory: "/home" })
  })

  test("waits while neither is known", () => {
    expect(homeDraft({ tabs, server: "local" })).toBeUndefined()
    expect(homeDraft({ tabs, server: "local", folder: "" })).toBeUndefined()
  })
})

describe("showsSetup", () => {
  test("shows on a first run and goes for good after a task or when put away", () => {
    expect(showsSetup({})).toBe(true)
    expect(showsSetup({ providerVerified: true, tour: true })).toBe(true)
    expect(showsSetup({ taskCompleted: true })).toBe(false)
    expect(showsSetup({ dismissed: true })).toBe(false)
  })
})

describe("setupSteps", () => {
  test("starts with the model, and the project can be opened too", () => {
    expect(setupSteps({ model: false, project: false })).toEqual({
      model: "now",
      project: "later",
      task: "locked",
      done: 0,
    })
  })

  test("the task opens once both are done, in either order", () => {
    expect(setupSteps({ model: true, project: false })).toMatchObject({ project: "now", task: "locked", done: 1 })
    expect(setupSteps({ model: false, project: true })).toMatchObject({ model: "now", task: "locked", done: 1 })
    expect(setupSteps({ model: true, project: true })).toEqual({ model: "done", project: "done", task: "now", done: 2 })
  })
})

describe("missing", () => {
  test("asks for the project first, then the server, then a model", () => {
    expect(missing({ project: false, online: false, model: false })).toBe("project")
    expect(missing({ project: true, online: false, model: false })).toBe("server")
    expect(missing({ project: true, online: true, model: false })).toBe("model")
    expect(missing({ project: true, online: true, model: true })).toBeUndefined()
  })
})
