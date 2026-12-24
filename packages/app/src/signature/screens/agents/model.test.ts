import { describe, expect, test } from "bun:test"
import { ExternalAgent } from "@vectordevai/schema/external-agent"
import {
  changesOf,
  CLOUD_RUNTIME,
  diffStat,
  groupsOf,
  lookOf,
  matchAgents,
  messageRows,
  roleOf,
  shortElapsed,
  statusesOf,
  titleOf,
  whereOf,
  type DashboardAgent,
} from "./model"

const agent = (rest: Partial<DashboardAgent> = {}): DashboardAgent => ({
  id: "a",
  name: "Worker",
  taskPrompt: "Fix the menu",
  runtime: "vector",
  provider: "p",
  model: "Model One",
  status: "editing",
  progress: 10,
  lastAction: "Editing menu.tsx",
  createdAt: "2026-12-09T09:00:00.000Z",
  lastActivityAt: "2026-12-09T09:30:00.000Z",
  changedFilesCount: 0,
  changedFiles: [],
  estimatedCost: "",
  mergeState: "none",
  ...rest,
})
const installed = ExternalAgent.chatIds[0]!

describe("what a card says", () => {
  test("where it runs and what it looks like", () => {
    expect([agent(), agent({ runtime: CLOUD_RUNTIME }), agent({ runtime: installed })].map(whereOf)).toEqual([
      "here",
      "cloud",
      "installed",
    ])
    expect(lookOf(agent())).toBe("running")
    expect(lookOf(agent({ status: "needs review" }))).toBe("needs")
    expect(lookOf(agent({ status: "failed" }))).toBe("failed")
    expect(lookOf(agent({ status: "complete", error: "It broke" }))).toBe("failed")
    expect(lookOf(agent({ status: "complete" }))).toBe("ready")
    expect(lookOf(agent({ status: "complete", runtime: installed }))).toBe("done")
    expect(lookOf(agent({ status: "merged" }))).toBe("done")
  })

  test("its title, role and time", () => {
    expect(titleOf(agent({ taskPrompt: "  " }))).toBe("Worker")
    expect(roleOf(agent({ swarmRole: "worker", agent: "review" }))).toBe("worker")
    expect(roleOf(agent({ agent: "review" }))).toBe("review")
    expect(roleOf(agent({ agent: "general" }))).toBeUndefined()
    expect(shortElapsed(agent(), Date.parse("2026-12-09T10:05:00.000Z"))).toBe("1h")
    expect(shortElapsed(agent({ status: "complete" }), Date.parse("2026-12-09T12:00:00.000Z"))).toBe("30m")
  })
})

describe("changed lines", () => {
  const git = ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1,2 +1,3 @@", " same", "-old", "+new", "+more"].join("\n")

  test("counts the lines of a Git diff, not its headers", () => {
    expect(diffStat({ diff: git, isolation: "git-worktree" })).toEqual({ add: 2, del: 1 })
  })

  test("counts a line that itself starts with a dash or a plus", () => {
    const lines = ["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -1 +1 @@", "--- old", "+++ new"].join("\n")
    expect(diffStat({ diff: lines })).toEqual({ add: 1, del: 1 })
  })

  test("says nothing where the diff is only a preview", () => {
    expect(diffStat({ diff: git, isolation: "copy" })).toBeUndefined()
    const cut = ["diff --git a/x b/x", "@@", ...Array.from({ length: 300 }, () => "+line")].join("\n")
    expect(diffStat({ diff: cut })).toBeUndefined()
    expect(changesOf(agent({ diff: cut, changedFiles: ["x"] }))).toEqual({ stat: undefined, files: 1 })
    expect(changesOf(agent())).toBeUndefined()
  })
})

describe("filters", () => {
  const list = [
    agent({ id: "1", teamId: "g" }),
    agent({ id: "2", runtime: installed, status: "complete", pullRequestUrl: "https://example.com/1" }),
    agent({ id: "3", runtime: CLOUD_RUNTIME, status: "running commands", taskPrompt: "Package it" }),
  ]
  const ids = (filters: Parameters<typeof matchAgents>[1]) =>
    matchAgents(list, filters, (item) => [item.runtime === CLOUD_RUNTIME ? "Cloud computer" : undefined]).map(
      (item) => item.id,
    )

  test("one filter takes either value, two filters both", () => {
    expect(ids({})).toEqual(["1", "2", "3"])
    expect(ids({ where: ["cloud", "installed"] })).toEqual(["2", "3"])
    expect(ids({ where: ["cloud", "installed"], statuses: ["complete"] })).toEqual(["2"])
    expect(ids({ groups: ["solo"] })).toEqual(["2", "3"])
    expect(ids({ groups: ["g"] })).toEqual(["1"])
    expect(ids({ pullRequest: "open" })).toEqual(["2"])
  })

  test("search reads the task, the activity and the card's own words", () => {
    expect(ids({ query: " PACKAGE " })).toEqual(["3"])
    expect(ids({ query: "cloud computer" })).toEqual(["3"])
    expect(ids({ query: "nothing like it" })).toEqual([])
  })

  test("the states come in the order work goes through them", () => {
    expect(statusesOf(list)).toEqual(["editing", "running commands", "complete"])
  })

  test("a group goes by its own name, and never by a made-up one", () => {
    const named = new Map([["g", "Menu keyboard pass"]])
    expect(groupsOf(list, named, "Group of agents")).toEqual([{ id: "g", label: "Menu keyboard pass" }])
    expect(groupsOf(list, new Map(), "Group of agents")).toEqual([{ id: "g", label: "Worker" }])
    const run = [agent({ swarmRunId: "r", swarmRole: "worker" })]
    expect(groupsOf(run, new Map(), "Group of agents")).toEqual([{ id: "r", label: "Group of agents" }])
  })
})

test("a message names who it is for, and an answer says it replied", () => {
  const message = (id: string, from: string, to: string | undefined, minute: number) => ({
    id,
    fromWorkspaceId: from,
    fromName: from.toUpperCase(),
    toWorkspaceId: to,
    text: id,
    createdAt: `2026-12-09T09:0${minute}:00.000Z`,
  })
  const rows = messageRows(
    {
      teamId: "g",
      teamName: "Group",
      messages: [message("3", "c", "a", 3), message("1", "a", "b", 1), message("2", "b", "a", 2), message("4", "a", undefined, 4)],
    },
    new Map(),
  )
  expect(rows.map((row) => [row.id, row.from, row.to, row.replied])).toEqual([
    ["1", "A", "B", false],
    ["2", "B", undefined, true],
    ["3", "C", "A", false],
    ["4", "A", undefined, false],
  ])
})
