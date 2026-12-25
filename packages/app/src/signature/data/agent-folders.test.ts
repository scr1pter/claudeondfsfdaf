import { expect, test } from "bun:test"
import { agentFolders, agentRepository, agentSource, noteAgentFolders } from "./agent-folders"

test("the copy an agent works in is its repository's until the agent is merged", () => {
  const record = {
    isolation: "copy",
    isolatedPath: "/copies/a",
    sourcePath: "/repo",
    runtime: "vector",
    mergeState: "none",
  }
  // The engine lists a git worktree with its repository by itself.
  noteAgentFolders([record, { ...record, isolation: "git-worktree", isolatedPath: "/trees/b" }])
  expect(agentFolders("/repo")).toEqual(["/copies/a"])
  expect(agentRepository("/copies/a")).toBe("/repo")
  expect(agentFolders("/other")).toEqual([])
  noteAgentFolders([{ ...record, mergeState: "merged" }])
  expect(agentFolders("/repo")).toEqual([])
})

test("an agent's session names its repository, and any other session none", () => {
  expect(agentSource({ metadata: { vector: { kind: "parallel-agent", sourcePath: "/repo" } } })).toBe("/repo")
  expect(agentSource({ metadata: { vector: { kind: "agent-launch" } } })).toBeUndefined()
  expect(agentSource({})).toBeUndefined()
  expect(agentSource(undefined)).toBeUndefined()
})
