import { expect, test } from "bun:test"
import { ServerConnection } from "@/context/server"
import { sessionHref } from "@/utils/session-route"
import {
  editorWorkspacePreparation,
  holdLaunch,
  mainTreeDiff,
  materializeParallelWorkspaceParent,
  mergeCandidate,
  parallelWorkspaceComposerAvailable,
  parallelWorkspaceHref,
  parallelWorkspaceIDFromPath,
  parallelWorkspaceNavigation,
  parallelWorkspacePresentation,
  parallelWorkspaceToolDirectory,
  parallelWorkspaceView,
  resolveTeamSharedPath,
} from "./layout-workspace-launch"

test("the Editor switch materializes project drafts and waits for mounted sessions", () => {
  expect(editorWorkspacePreparation({ commandReady: true, draftID: "draft-1", sourcePath: "/repo" })).toBe("open")
  expect(editorWorkspacePreparation({ commandReady: false, draftID: "draft-1", sourcePath: "/repo" })).toBe(
    "materialize",
  )
  expect(editorWorkspacePreparation({ commandReady: false, sourcePath: "/repo" })).toBe("wait")
  expect(editorWorkspacePreparation({ commandReady: false, draftID: "draft-1", sourcePath: "" })).toBe(
    "missing-project",
  )
})

test("a project-backed Start building draft can open the workspace launcher", () => {
  expect(
    parallelWorkspaceComposerAvailable({
      projectPath: "/repo",
      taskOpen: false,
      draftOpen: true,
      returnTaskOpen: false,
    }),
  ).toBe(true)
})

test("a remembered project alone does not unlock workspaces from Overview", () => {
  expect(
    parallelWorkspaceComposerAvailable({
      projectPath: "/repo",
      taskOpen: false,
      draftOpen: false,
      returnTaskOpen: false,
    }),
  ).toBe(false)
})

test("a draft becomes the parent task shared by single-agent and coordinated launchers", async () => {
  const calls: string[] = []
  const scope = await materializeParallelWorkspaceParent({
    scope: { sourcePath: "/repo", parentSessionId: undefined },
    draftID: "draft-1",
    createSession: async (sourcePath) => {
      calls.push(`create:${sourcePath}`)
      return { id: "session-1" }
    },
    rememberSession: (session) => calls.push(`remember:${session.id}`),
    promoteDraft: (draftID, sessionID) => calls.push(`promote:${draftID}:${sessionID}`),
  })

  expect(scope).toEqual({ sourcePath: "/repo", parentSessionId: "session-1" })
  expect(calls).toEqual(["create:/repo", "remember:session-1", "promote:draft-1:session-1"])
})

test("an existing task is reused without creating another parent", async () => {
  let created = false
  const scope = await materializeParallelWorkspaceParent({
    scope: { sourcePath: "/repo", parentSessionId: "session-existing" },
    draftID: "draft-1",
    createSession: async () => {
      created = true
      return { id: "session-new" }
    },
    rememberSession: () => undefined,
    promoteDraft: () => undefined,
  })

  expect(scope).toEqual({ sourcePath: "/repo", parentSessionId: "session-existing" })
  expect(created).toBe(false)
})

const externalRuntimes = ["claude-code", "codex", "cursor"] as const

test.each([...externalRuntimes])("%s opens as a dedicated workspace", (runtime) => {
  expect(
    parallelWorkspaceNavigation({
      workspaceID: "workspace-1",
      runtime,
      server: ServerConnection.Key.make("sidecar"),
      scope: { projectPath: "/Users/me/Vector App", taskId: "session-parent" },
    }),
  ).toEqual({
    mode: "external-workspace",
    href: "/parallel-workspaces/workspace-1?project=%2FUsers%2Fme%2FVector+App&parentSession=session-parent",
  })
})

test("external presentation never waits for a Vector session", () => {
  expect(parallelWorkspacePresentation("claude-code")).toBe("external-workspace")
  expect(parallelWorkspacePresentation("codex")).toBe("external-workspace")
  expect(parallelWorkspacePresentation("cursor")).toBe("external-workspace")
  expect(
    parallelWorkspaceNavigation({
      workspaceID: "workspace-1",
      runtime: "codex",
      agentSessionID: "an-irrelevant-vector-session",
      server: ServerConnection.Key.make("sidecar"),
      scope: { projectPath: "/repo", taskId: "session-parent" },
    }).mode,
  ).toBe("external-workspace")
})

test("Vector keeps its full session destination", () => {
  const server = ServerConnection.Key.make("sidecar")
  expect(
    parallelWorkspaceNavigation({
      workspaceID: "workspace-1",
      runtime: "vector",
      agentSessionID: "session-agent",
      server,
      scope: { projectPath: "/repo", taskId: "session-parent" },
    }),
  ).toEqual({
    mode: "session",
    href: `${sessionHref(server, "session-agent")}?project=%2Frepo&parentSession=session-parent`,
  })
})

test("only Vector without a session remains pending", () => {
  expect(
    parallelWorkspaceNavigation({
      workspaceID: "workspace-1",
      runtime: "vector",
      server: ServerConnection.Key.make("sidecar"),
      scope: { projectPath: "/repo", taskId: "session-parent" },
    }),
  ).toEqual({ mode: "pending" })
})

test("workspace routes preserve scope, view, and encoded ids", () => {
  const href = parallelWorkspaceHref({
    workspaceID: "agent/claude",
    scopeSearch: "?project=%2Frepo&parentSession=session-parent",
    view: "changes",
  })
  expect(href).toBe("/parallel-workspaces/agent%2Fclaude?project=%2Frepo&parentSession=session-parent&view=changes")
  expect(parallelWorkspaceIDFromPath(href.split("?")[0]!)).toBe("agent/claude")
  expect(parallelWorkspaceIDFromPath("/parallel-workspaces/swarm/run-1")).toBeUndefined()
  expect(parallelWorkspaceView("changes")).toBe("changes")
  expect(parallelWorkspaceView("files")).toBe("files")
  expect(parallelWorkspaceView("terminal")).toBe("terminal")
  expect(parallelWorkspaceView("browser")).toBe("browser")
  expect(parallelWorkspaceView("unknown")).toBe("chat")
})

test("external workspace tools are scoped to the isolated checkout", () => {
  expect(
    parallelWorkspaceToolDirectory({
      sourcePath: "/repo/main",
      isolatedPath: "/repo/.vector/workspaces/claude-1",
    }),
  ).toBe("/repo/.vector/workspaces/claude-1")
})

test("joining a collaborative team reuses its original checkout across tasks and launch batches", async () => {
  const scopes: { sourcePath: string }[] = []
  const path = await resolveTeamSharedPath({
    team: { topology: "collaborative", sourcePath: "/repo", memberIds: ["first", "second"] },
    list: async (scope) => {
      scopes.push(scope)
      return [
        { id: "unrelated", isolatedPath: "/repo/other-team" },
        { id: "second", isolatedPath: "/repo/accidentally-split" },
        { id: "first", isolatedPath: "/repo/shared" },
      ]
    },
  })
  expect(scopes).toEqual([{ sourcePath: "/repo" }])
  expect(path).toBe("/repo/shared")
})

test("known shared paths and fresh teams do not load workspace records", async () => {
  const list = async () => {
    throw new Error("Unexpected workspace lookup")
  }
  expect(await resolveTeamSharedPath({ list })).toBeUndefined()
  expect(
    await resolveTeamSharedPath({
      team: { topology: "isolated", sourcePath: "/repo", sharedPath: "/unused", memberIds: ["first"] },
      list,
    }),
  ).toBeUndefined()
  expect(
    await resolveTeamSharedPath({
      team: { topology: "collaborative", sourcePath: "/repo", sharedPath: "/repo/shared", memberIds: ["first"] },
      list,
    }),
  ).toBe("/repo/shared")
  expect(
    await resolveTeamSharedPath({
      team: { topology: "shared-main", sourcePath: "/repo", memberIds: ["first"] },
      list,
    }),
  ).toBe("/repo")
  expect(
    await resolveTeamSharedPath({ team: { topology: "collaborative", sourcePath: "/repo", memberIds: [] }, list }),
  ).toBeUndefined()
})

test("a missing team checkout or failed lookup stops the join instead of silently splitting the team", async () => {
  const team = { topology: "collaborative" as const, sourcePath: "/repo", memberIds: ["missing"] }
  await expect(
    resolveTeamSharedPath({ team, list: async () => [{ id: "unrelated", isolatedPath: "/wrong" }] }),
  ).rejects.toThrow("shared workspace could not be found")
  await expect(
    resolveTeamSharedPath({
      team,
      list: async () => {
        throw new Error("Workspace service unavailable")
      },
    }),
  ).rejects.toThrow("Workspace service unavailable")
})

test("a merge of a workspace Vector could not read says why, not that there is nothing to merge", async () => {
  const refused = new Error(
    "Error invoking remote method 'parallel-workspaces-refresh': Error: Vector did not run git here.",
  )
  expect(await mergeCandidate(() => Promise.reject(refused))).toEqual({
    record: undefined,
    blocked: { variant: "error", title: "Merge blocked", description: "Vector did not run git here." },
  })
  expect(await mergeCandidate(async () => ({ changedFilesCount: 0 }))).toEqual({
    record: undefined,
    blocked: { title: "Nothing to merge", description: "There are no isolated changes to merge." },
  })
  expect(await mergeCandidate(async () => ({ changedFilesCount: 2 }))).toEqual({
    record: { changedFilesCount: 2 },
    blocked: undefined,
  })
})

test("a main folder Vector could not read says why, not that it is clean", async () => {
  const refused = new Error("Error invoking remote method 'parallel-main-diff': Error: Vector did not run git here.")
  expect(await mainTreeDiff(() => Promise.reject(refused))).toEqual({ diff: "", error: "Vector did not run git here." })
  expect(await mainTreeDiff(async () => "")).toEqual({ diff: "", error: "" })
  expect(await mainTreeDiff(async () => "diff --git a/f b/f")).toEqual({ diff: "diff --git a/f b/f", error: "" })
})

// The launcher while its agent starts, which takes as long as copying the repository.
function launcher() {
  const state = { name: "Login", prompt: "Fix the login page", openings: 1, open: true }
  const launch = holdLaunch({
    name: () => state.name,
    setName: (value) => (state.name = value),
    prompt: () => state.prompt,
    setPrompt: (value) => (state.prompt = value),
    openings: () => state.openings,
    close: () => (state.open = false),
  })
  return { state, launch }
}

test("a launch that is ready empties and closes the launcher it was pressed in", () => {
  const { state, launch } = launcher()
  expect(launch.finish()).toBe(true)
  expect(state).toEqual({ name: "", prompt: "", openings: 1, open: false })
})

test("the next task written while an agent starts keeps its words and its launcher", () => {
  const typed = launcher()
  typed.state.prompt = "Fix the login page. Then write the sign-up tests"
  expect(typed.launch.finish()).toBe(false)
  expect(typed.state).toEqual({
    name: "",
    prompt: "Fix the login page. Then write the sign-up tests",
    openings: 1,
    open: true,
  })
  // The agent that is starting keeps the name it was launched with.
  typed.state.name = "Sign-up"
  expect(typed.launch.name).toBe("Login")

  const reopened = launcher()
  Object.assign(reopened.state, { name: "Sign-up", prompt: "Write the sign-up tests", openings: 2 })
  expect(reopened.launch.finish()).toBe(false)
  expect(reopened.state).toEqual({ name: "Sign-up", prompt: "Write the sign-up tests", openings: 2, open: true })
})

test("a launcher opened again before anything was written stays open, without the words that were launched", () => {
  const { state, launch } = launcher()
  state.openings = 2
  expect(launch.finish()).toBe(false)
  expect(state).toEqual({ name: "", prompt: "", openings: 2, open: true })
})
