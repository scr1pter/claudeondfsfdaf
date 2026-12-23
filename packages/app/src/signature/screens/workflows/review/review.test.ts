// What a review sends, and when it refuses to (U26C). The desktop is a fake: nothing here merges or posts anything.
import { describe, expect, test } from "bun:test"
import type { ParallelWorkspaceRecord, SwarmRunRecord } from "@/pages/layout-new"
import type { MergeSelection } from "@/signature/frame/shell-bridge"
import {
  discardAll,
  mergeAll,
  mergeApproved,
  mergeRunApproved,
  openPullRequest,
  pendingStep,
  reviewNote,
  reviewRecord,
} from "./actions"
import {
  approvalCount,
  approvalOf,
  approvedSelection,
  comparable,
  costLabel,
  diffStats,
  reviewFiles,
  webLink,
} from "./model"

const hunk = (path: string, line: string) =>
  [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1,2 +1,2 @@",
    " same",
    "-old",
    `+${line}`,
  ].join("\n")
const fresh = (path: string, line: string) =>
  [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${path}`,
    "@@ -0,0 +1,1 @@",
    `+${line}`,
  ].join("\n")
const DIFF = [hunk("src/a.ts", "one"), fresh("src/new.ts", "two")].join("\n")

/** By its diff alone, as most of these cases need no more. */
const files = (diff: string, changedFiles: string[] = []) => reviewFiles({ diff, changedFiles })

let next = 0
const record = (patch: Partial<ParallelWorkspaceRecord> = {}): ParallelWorkspaceRecord => ({
  id: `agent-${++next}`,
  name: "Agent",
  taskPrompt: "",
  runtime: "vector",
  provider: "fixture",
  model: "fixture-model",
  sourcePath: "/repo",
  isolatedPath: "/repo-agent",
  isolation: "git-worktree",
  status: "needs review",
  progress: 100,
  lastAction: "",
  createdAt: "2026-12-09T09:00:00.000Z",
  lastActivityAt: "2026-12-09T09:01:00.000Z",
  changedFilesCount: 2,
  riskLevel: "low",
  estimatedCost: "",
  finalSummary: "",
  mergeState: "none",
  logs: [],
  terminalOutput: [],
  browserResults: [],
  changedFiles: ["src/a.ts", "src/new.ts"],
  diff: DIFF,
  ...patch,
})

/** A bridge over one agent. `disk` is what its folder holds; `refresh` brings it into the records, as the app does. */
function fakeBridge(start: ParallelWorkspaceRecord, disk: Partial<ParallelWorkspaceRecord> = {}) {
  const calls: string[] = []
  const state = {
    records: [start],
    error: "",
    refreshError: "",
    /** What an action answers: a changed record, or an error the bridge keeps. */
    answer: {} as Partial<ParallelWorkspaceRecord>,
    fails: "",
    gate: Promise.resolve(),
  }
  const update = (patch: Partial<ParallelWorkspaceRecord>) => {
    state.records = state.records.map((item) => ({ ...item, ...patch }))
  }
  const act = async (name: string) => {
    calls.push(name)
    await state.gate
    if (state.fails) state.error = state.fails
    if (!state.fails) update(state.answer)
  }
  const workspaces = {
    error: () => state.error,
    clearError: () => void (state.error = ""),
    refresh: async () => {
      calls.push("refresh")
      if (state.refreshError) state.error = state.refreshError
      if (!state.refreshError) update(disk)
    },
    merge: (id: string) => act(`merge ${id}`),
    mergeSelection: (id: string, selection: MergeSelection) => act(`selection ${id} ${JSON.stringify(selection)}`),
    pullRequest: (id: string) => act(`pullRequest ${id}`),
    discard: (id: string) => act(`discard ${id}`),
  }
  const bridge = { parallelRecords: () => state.records, workspaces } as unknown as Parameters<typeof mergeAll>[0]
  return { bridge, calls, state }
}
const keyOf = (id: string) => {
  const note = reviewNote(id)
  return note && "key" in note ? note.key : note?.text
}
const merged = { status: "merged", mergeState: "merged" } as const

describe("what is on screen", () => {
  test("a changed file is approved by hunk, a new one whole, and the counts are today's", () => {
    const [changed, added] = files(DIFF)
    expect([changed!.dir, changed!.name, changed!.whole, changed!.added, changed!.removed]).toEqual([
      "src/",
      "a.ts",
      false,
      1,
      1,
    ])
    expect([added!.name, added!.whole, added!.parts[0]!.key]).toEqual(["new.ts", true, undefined])
    expect(diffStats(DIFF)).toEqual({ added: 2, removed: 1 })
    const approved = new Set([changed!.keys[0]!])
    expect(approvedSelection([changed!, added!], approved)).toEqual({ hunkIds: [changed!.keys[0]!], files: [] })
    expect([approvalOf(changed!, approved), approvalOf(added!, approved)]).toEqual(["approved", "held"])
    expect(approvalCount([changed!, added!], approved)).toEqual({ unit: "files", approved: 1, total: 2 })
  })

  test("a file with two hunks can be partly approved, and then changes are counted", () => {
    const list = files(`${hunk("a.ts", "one")}\n@@ -9,1 +9,1 @@\n-x\n+y`)
    const approved = new Set([list[0]!.keys[1]!])
    expect(approvalOf(list[0]!, approved)).toBe("partly")
    expect(approvalCount(list, approved)).toEqual({ unit: "changes", approved: 1, total: 2 })
  })

  test("an approval of a whole file ends when its content changes", () => {
    const approved = new Set(files(fresh("n.ts", "one"))[0]!.keys)
    expect(approvedSelection(files(fresh("n.ts", "one")), approved).files).toEqual(["n.ts"])
    expect(approvedSelection(files(fresh("n.ts", "two")), approved).files).toEqual([])
  })

  test("a managed copy shows the lines it has, and is approved whole", () => {
    const [file] = files("diff --vector a/n.md b/n.md\n--- a/n.md\n+++ b/n.md\n@@\n- <missing>\n+ Hello\n+ there")
    expect([file!.whole, file!.preview]).toEqual([true, false])
    expect(file!.parts[0]!.rows.map((row) => [row.oldText, row.newLine, row.newText])).toEqual([
      [undefined, 1, "Hello"],
      [undefined, 2, "there"],
    ])
  })

  test("a new file of a worktree, which the desktop writes itself, shows every letter and says when it is cut", () => {
    const block = (lines: string[]) =>
      ["diff --git a/n.ts b/n.ts", "new file mode 100644", "--- /dev/null", "+++ b/n.ts", "@@", ...lines].join("\n")
    const [short] = files(block(["+import x", "+", "+  y"]))
    expect(short!.parts[0]!.rows.map((row) => row.newText)).toEqual(["import x", "", "  y"])
    expect([short!.whole, short!.preview]).toEqual([true, false])
    expect(files(block(Array.from({ length: 300 }, () => "+z")))[0]!.preview).toBe(true)
  })

  test("a changed file the diff leaves out is listed, and approved whole", () => {
    const list = files(DIFF, ["src/a.ts", "src/new.ts", "art/logo.png"])
    expect(list.map((file) => [file.path, file.unseen])).toEqual([
      ["src/a.ts", false],
      ["src/new.ts", false],
      ["art/logo.png", true],
    ])
    expect(approvedSelection(list, new Set(list[2]!.keys))).toEqual({ hunkIds: [], files: ["art/logo.png"] })
  })

  test("Codium has no price, links are web links, and a run's staging is no result to compare", () => {
    expect(costLabel(record({ provider: "vector-plan", actualCost: "$0.42" }))).toBe("Codium")
    expect([webLink("https://example.com"), webLink("javascript:alert(1)"), webLink(undefined)]).toEqual([
      "https://example.com",
      undefined,
      undefined,
    ])
    const list = [
      record({ name: "old" }),
      record({ name: "new", lastActivityAt: "2026-12-09T09:05:00.000Z" }),
      record({ name: "staging", swarmRole: "coordinator" }),
      record({ name: "busy", status: "editing" }),
      record({ name: "gone", status: "discarded" }),
    ]
    expect(comparable(list).map((item) => item.name)).toEqual(["new", "old"])
  })
})

describe("Merge all, Open PR and Discard", () => {
  const actions = { merge: mergeAll, pullRequest: openPullRequest, discard: discardAll }

  for (const [name, act] of Object.entries(actions))
    test(`${name}: nothing is sent when the agent changed after the person looked`, async () => {
      const agent = record()
      const fake = fakeBridge(agent, { diff: `${DIFF}\n${hunk("src/late.ts", "sneaky")}` })
      expect(await act(fake.bridge, agent.id, agent)).toBe(false)
      expect(fake.calls).toEqual(["refresh"])
      expect(keyOf(agent.id)).toBe(name === "discard" ? "vxs.review.changedDiscard" : "vxs.review.changed")
    })

  test("a new file that the diff cannot show also stops the merge", async () => {
    const agent = record()
    const fake = fakeBridge(agent, { changedFiles: [...agent.changedFiles, "late.bin"] })
    expect(await mergeAll(fake.bridge, agent.id, agent)).toBe(false)
    expect(fake.calls).toEqual(["refresh"])
  })

  test("a second press while the first is under way does nothing", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    const gate = Promise.withResolvers<void>()
    fake.state.gate = gate.promise
    fake.state.answer = merged
    const first = mergeAll(fake.bridge, agent.id, agent)
    expect(pendingStep(agent.id)).toBe("merge")
    expect(await mergeAll(fake.bridge, agent.id, agent)).toBe(false)
    expect(await discardAll(fake.bridge, agent.id, agent)).toBe(false)
    gate.resolve()
    expect(await first).toBe(true)
    expect(fake.calls).toEqual(["refresh", `merge ${agent.id}`])
    expect(pendingStep(agent.id)).toBeUndefined()
  })

  test("once merged, a late list cannot offer the merge again", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    fake.state.answer = merged
    expect(await mergeAll(fake.bridge, agent.id, agent)).toBe(true)
    fake.state.records = [agent]
    expect(reviewRecord(fake.bridge, agent.id)?.mergeState).toBe("merged")
  })

  test("a blocked merge says why, and can be tried again", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    fake.state.answer = { status: "failed", error: "a.ts conflicts with the repository." }
    expect(await mergeAll(fake.bridge, agent.id, agent)).toBe(false)
    expect(keyOf(agent.id)).toBe("a.ts conflicts with the repository.")
    fake.state.answer = merged
    expect(await mergeAll(fake.bridge, agent.id, agent)).toBe(true)
    expect(keyOf(agent.id)).toBeUndefined()
  })

  test("a refused call shows the desktop's own words", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    fake.state.fails = "Checks failed: typecheck"
    expect(await openPullRequest(fake.bridge, agent.id, agent)).toBe(false)
    expect(keyOf(agent.id)).toBe("Checks failed: typecheck")
  })

  test("an agent that works, is closed or is gone is left alone", async () => {
    const cases = [
      [{ status: "editing" }, "vxs.review.stillWorking"],
      [merged, "vxs.review.alreadyClosed"],
      [{ id: "another" }, "vxs.review.missing"],
    ] as const
    for (const [disk, key] of cases) {
      const agent = record()
      const fake = fakeBridge(agent, disk)
      expect(await mergeAll(fake.bridge, agent.id, agent)).toBe(false)
      expect(fake.calls).toEqual(["refresh"])
      expect(keyOf(agent.id)).toBe(key)
    }
  })

  test("without a current state nothing merges, but a broken workspace can be discarded", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    fake.state.refreshError = "The folder cannot be read."
    expect(await mergeAll(fake.bridge, agent.id, agent)).toBe(false)
    expect(fake.calls).toEqual(["refresh"])
    expect(keyOf(agent.id)).toBe("The folder cannot be read.")
    fake.state.answer = { status: "discarded", mergeState: "discarded" }
    expect(await discardAll(fake.bridge, agent.id, agent)).toBe(true)
  })
})

describe("Merge approved", () => {
  const approve = (diff: string, index: number) => {
    const list = files(diff)
    const keys = list[index]!.keys
    return { keys, selection: approvedSelection(list, new Set(keys)) }
  }

  test("sends the approved parts alone, also when another file changed meanwhile", async () => {
    const agent = record()
    const fake = fakeBridge(agent, { diff: DIFF.replace("+two", "+later") })
    const chosen = approve(DIFF, 0)
    expect(await mergeApproved(fake.bridge, agent.id, chosen.selection, chosen.keys)).toBe(true)
    expect(fake.calls).toEqual(["refresh", `selection ${agent.id} ${JSON.stringify(chosen.selection)}`])
  })

  for (const [index, late] of [DIFF.replace("+one", "+other"), DIFF.replace("+two", "+other")].entries())
    test(`stops when the approved ${index ? "file" : "hunk"} itself changed`, async () => {
      const agent = record()
      const fake = fakeBridge(agent, { diff: late })
      const chosen = approve(DIFF, index)
      expect(await mergeApproved(fake.bridge, agent.id, chosen.selection, chosen.keys)).toBe(false)
      expect(fake.calls).toEqual(["refresh"])
      expect(keyOf(agent.id)).toBe("vxs.review.changed")
    })

  test("a blocked selective merge is a failure, not a success", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    fake.state.answer = { error: "1 of 1 approved hunk no longer match the workspace diff." }
    const chosen = approve(DIFF, 0)
    expect(await mergeApproved(fake.bridge, agent.id, chosen.selection, chosen.keys)).toBe(false)
    expect(keyOf(agent.id)).toContain("no longer match")
  })

  test("a run merges once, only while it waits for review, and reports its own error", async () => {
    const run = {
      id: "run-1",
      status: "needs review",
      diff: DIFF,
      changedFiles: ["src/a.ts", "src/new.ts"],
    } as SwarmRunRecord
    const calls: string[] = []
    const state = { run, after: { ...run, error: "Blocked." } as SwarmRunRecord }
    const bridge = {
      swarmRuns: () => [state.run],
      runs: {
        mergeSelection: async (id: string) => {
          calls.push(id)
          state.run = state.after
        },
      },
      workspaces: { error: () => "", clearError: () => {} },
    }
    const chosen = approve(DIFF, 0)
    const send = () => mergeRunApproved(bridge, run.id, chosen.selection, chosen.keys)
    expect(await send()).toBe(false)
    expect(keyOf(run.id)).toBe("Blocked.")
    state.run = run
    state.after = { ...run, status: "merged" }
    const both = await Promise.all([send(), send()])
    expect(both).toEqual([true, false])
    expect(calls).toEqual(["run-1", "run-1"])
    expect(await send()).toBe(false)
    expect(keyOf(run.id)).toBe("vxs.review.runClosed")
  })
})
