// What a review sends, and when it refuses to (U26C). The desktop is a fake: nothing here merges or posts anything.
import { describe, expect, test } from "bun:test"
import type { ParallelWorkspaceRecord, SwarmRunRecord } from "@/pages/layout-new"
import type { MergeSelection } from "@/signature/frame/shell-bridge"
import {
  discardAll,
  finish,
  mergeAll,
  mergeApproved,
  mergeRunApproved,
  openPullRequest,
  pendingStep,
  readAgain,
  reviewNote,
  reviewRecord,
  SECOND_PRESS_MS,
  setReviewNote,
  watchReview,
} from "./actions"
import {
  approvalCount,
  approvalOf,
  approvedSelection,
  checksOf,
  comparable,
  costLabel,
  diffStats,
  reviewFiles,
  unquotePath,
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
    unread: false,
    branch: "main" as string | undefined,
    /** A list that fails while an action runs: its error is shared, and the records are gone until the next list. */
    pollFails: false,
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
    if (!state.pollFails) return
    const records = state.records
    state.records = []
    state.error = "The list could not be read."
    setTimeout(() => (state.records = records), 150)
  }
  const workspaces = {
    error: () => state.error,
    clearError: () => void (state.error = ""),
    refresh: async () => {
      calls.push("refresh")
      if (state.refreshError) state.error = state.refreshError
      if (state.refreshError || state.unread) return false
      update(disk)
      return true
    },
    branch: async () => state.branch,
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

  test("the same line reads the same in a worktree's block and in a managed copy's", () => {
    const rows = (kind: string, line: string) => {
      const [file] = files(`diff --${kind} a/n.ts b/n.ts\nnew file mode 100644\n--- /dev/null\n+++ b/n.ts\n@@\n${line}`)
      return [file!.parts[0]!.rows.map((row) => row.newText), file!.preview]
    }
    expect(rows("git", "+import { a }")).toEqual([["import { a }"], false])
    expect(rows("vector", "+ import { a }")).toEqual([["import { a }"], false])
  })

  test("an approval of a file that is not shown ends when its hash changes", () => {
    const block = (hash: string) =>
      files(
        `diff --git a/x.png b/x.png\nnew file mode 100644\nBinary files /dev/null and b/x.png differ\nNot shown: 9 bytes, sha256 ${hash}`,
        ["x.png"],
      )
    const approved = new Set(block("aa")[0]!.keys)
    expect([block("aa").length, block("aa")[0]!.binary, block("aa")[0]!.whole]).toEqual([1, true, true])
    expect(approvedSelection(block("aa"), approved).files).toEqual(["x.png"])
    expect(approvedSelection(block("bb"), approved).files).toEqual([])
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

  test("lines are counted inside hunks alone, whatever they look like", () => {
    const diff = [
      "diff --git a/q.sql b/q.sql",
      "--- a/q.sql",
      "+++ b/q.sql",
      "@@ -1,3 +1,2 @@",
      "--- a note",
      "-- list",
      "+++ counter",
      " same",
      "diff --git a/p.png b/p.png",
      "GIT binary patch",
      "literal 4",
      "+cmZQzWB>sG000",
    ].join("\n")
    expect(diffStats(diff)).toEqual({ added: 1, removed: 2 })
    expect(files(diff).map((file) => [file.added, file.removed])).toEqual([
      [1, 2],
      [0, 0],
    ])
    const made = "diff --vector a/n.md b/n.md\n--- a/n.md\n+++ b/n.md\n@@\n- <missing>\n+ Hello"
    expect(diffStats(made)).toEqual({ added: 1, removed: 0 })
  })

  test("Git's quoted names are read, shown once, and sent as the desktop looks them up", () => {
    expect(['"my file.bin"', '"a\\"b\\\\c\\t.ts"', '"caf\\303\\251.png"', "plain.ts"].map(unquotePath)).toEqual([
      "my file.bin",
      'a"b\\c\t.ts',
      "café.png",
      "plain.ts",
    ])
    // The desktop's list has the names as they are, even one that is in quotes itself.
    const [plain] = files("", ['"my file.bin"'])
    expect([plain!.name, plain!.unseen]).toEqual(['"my file.bin"', true])
    expect(approvedSelection([plain!], new Set(plain!.keys)).files).toEqual(['"my file.bin"'])
    const quoted = 'diff --git "a/x\\"y.ts" "b/x\\"y.ts"\n--- "a/x\\"y.ts"\n+++ "b/x\\"y.ts"\n@@ -1 +1 @@\n-a\n+b'
    expect(files(quoted, ['x"y.ts']).map((file) => file.path)).toEqual(['x"y.ts'])
  })

  test("checks that never ran did not pass", () => {
    const report = { startedAt: "", completedAt: "", passed: true, checks: [], failureSummary: "" }
    const of = (hadChecks: boolean) => record({ validationPassed: true, validationReport: { ...report, hadChecks } })
    expect([checksOf(of(false)), checksOf(of(true)), checksOf(record())]).toEqual(["undetected", "passed", "none"])
    expect(checksOf(record({ validationPassed: false }))).toBe("failed")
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

  test("while the branch checked out cannot be read, only a question on screen is answered", async () => {
    const agent = record({ sourceBranch: "feature" })
    const fake = fakeBridge(agent)
    // The desktop's own sentence (requireBranch in its parallel-workspaces.ts).
    fake.state.fails =
      "This work was to go into feature, but your repository is on main now. Nothing was merged. Switch back to feature, or merge again to put it into main."
    const held: (string | undefined)[] = []
    const workspaces: typeof fake.bridge.workspaces = {
      ...fake.bridge.workspaces,
      merge: (id, _open, expected) => {
        held.push(expected?.branch)
        return fake.bridge.workspaces.merge(id)
      },
    }
    const press = () => mergeAll({ ...fake.bridge, workspaces }, agent.id, agent, { unread: true })
    // The desktop may have asked before, in a window that is closed by now.
    await press()
    expect(held).toEqual(["feature"])
    await Bun.sleep(SECOND_PRESS_MS + 50)
    await press()
    expect(held).toEqual(["feature", undefined])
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

  for (const [name, act, answer] of [
    ["merge", mergeAll, merged],
    ["pull request", openPullRequest, { pullRequestUrl: "https://example.com/pull/1" }],
    ["discard", discardAll, { status: "discarded", mergeState: "discarded" }],
  ] as const)
    test(`a list that fails during a ${name} that worked does not make it a failure`, async () => {
      const agent = record()
      const fake = fakeBridge(agent)
      fake.state.answer = answer
      fake.state.pollFails = true
      expect(await act(fake.bridge, agent.id, agent)).toBe(true)
      expect(keyOf(agent.id)).toBeUndefined()
    })

  test("what one review said is gone when it is opened again, but not what nobody has read", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    const fail = async (words: string) => {
      fake.state.fails = words
      await mergeAll(fake.bridge, agent.id, agent)
    }
    const close = watchReview(agent.id)
    await fail("Read.")
    expect(keyOf(agent.id)).toBe("Read.")
    close()
    watchReview(agent.id)()
    expect(keyOf(agent.id)).toBeUndefined()
    await fail("Missed.")
    const closeAgain = watchReview(agent.id)
    expect(keyOf(agent.id)).toBe("Missed.")
    closeAgain()
    watchReview(agent.id)()
    expect(keyOf(agent.id)).toBeUndefined()
  })

  test("an agent that works, is closed or is gone is left alone", async () => {
    const cases = [
      [{ status: "editing" }, "vxs.review.stillWorking"],
      // Sent more work in its own chat: the record still says "needs review".
      [{ live: "running" }, "vxs.review.stillWorking"],
      [{ live: "waiting for approval" }, "vxs.review.stillWorking"],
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

  test("a merge stops when another branch is checked out than the one named", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    fake.state.answer = merged
    fake.state.branch = "feature"
    expect(await mergeAll(fake.bridge, agent.id, agent, { branch: "main" })).toBe(false)
    expect(fake.calls).toEqual(["refresh"])
    expect(keyOf(agent.id)).toBe("vxs.review.branchChanged")
    // One that nobody can read is not called another one.
    const read = fake.bridge.workspaces.branch
    fake.bridge.workspaces.branch = () => Promise.reject(new Error("No answer."))
    expect(await mergeAll(fake.bridge, agent.id, agent, { branch: "feature" })).toBe(false)
    expect(keyOf(agent.id)).toBe("vxs.review.branchUnread")
    fake.bridge.workspaces.branch = read
    expect(await mergeAll(fake.bridge, agent.id, agent, { branch: "feature" })).toBe(true)
  })

  test("a read that brings nothing back stops a merge and says so, until it works again", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    fake.state.unread = true
    fake.state.answer = merged
    expect(await mergeAll(fake.bridge, agent.id, agent)).toBe(false)
    expect(fake.calls).toEqual(["refresh"])
    expect(reviewNote(agent.id)).toEqual({ key: "vxs.review.unread", tone: "warning", unread: true })
    const close = watchReview(agent.id)
    expect(reviewNote(agent.id)).toBeDefined()
    await readAgain(fake.bridge, agent.id)
    expect(keyOf(agent.id)).toBe("vxs.review.unread")
    fake.state.unread = false
    await readAgain(fake.bridge, agent.id)
    expect(reviewNote(agent.id)).toBeUndefined()
    close()
    expect(await mergeAll(fake.bridge, agent.id, agent)).toBe(true)
  })

  test("reading again keeps what an action said, and says nothing once its review is closed", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    fake.state.branch = "feature"
    expect(await mergeAll(fake.bridge, agent.id, agent, { branch: "main" })).toBe(false)
    await readAgain(fake.bridge, agent.id)
    expect(keyOf(agent.id)).toBe("vxs.review.branchChanged")
    const close = watchReview(agent.id)
    expect(keyOf(agent.id)).toBe("vxs.review.branchChanged")
    fake.state.unread = true
    await readAgain(fake.bridge, agent.id)
    expect(keyOf(agent.id)).toBe("vxs.review.branchChanged")
    close()
    const other = record()
    fake.state.records = [other]
    fake.state.unread = true
    await readAgain(fake.bridge, other.id)
    expect(reviewNote(other.id)).toBeUndefined()
  })

  test("removing says when the list has lost the agent, and removes nothing", async () => {
    const agent = record({ status: "merged", mergeState: "merged" })
    const fake = fakeBridge(agent)
    const removed: (string | undefined)[] = []
    fake.bridge.workspaces.remove = async (id, question) => void removed.push(id, question)
    fake.state.records = []
    expect(await finish(fake.bridge, agent.id)).toBe(false)
    expect([keyOf(agent.id), removed]).toEqual(["vxs.review.missing", []])
    fake.state.records = [agent]
    expect(await finish(fake.bridge, agent.id)).toBe(true)
    expect(removed).toEqual([agent.id, undefined])
    // The desktop's question goes back with the press that answers it.
    setReviewNote(agent.id, { text: "1 file goes too: a.db.", tone: "failed" })
    expect(await finish(fake.bridge, agent.id)).toBe(true)
    expect(removed.slice(2)).toEqual([agent.id, "1 file goes too: a.db."])
  })

  test("an older read that fails late does not speak over a newer one", async () => {
    const agent = record()
    const fake = fakeBridge(agent)
    const close = watchReview(agent.id)
    const answers: ((read: boolean) => void)[] = []
    fake.bridge.workspaces.refresh = () => new Promise((resolve) => answers.push(resolve))
    const both = [readAgain(fake.bridge, agent.id), readAgain(fake.bridge, agent.id)]
    answers[1]!(true)
    await both[1]
    answers[0]!(false)
    await both[0]
    expect(reviewNote(agent.id)).toBeUndefined()
    close()
  })

  test("the desktop is held to the branch that was named, and to none when none was read", async () => {
    for (const [branch, expected] of [
      ["main", { branch: "main" }],
      [undefined, {}],
    ] as const) {
      const agent = record()
      const fake = fakeBridge(agent)
      fake.state.answer = merged
      fake.state.branch = branch
      const sent: unknown[] = []
      const merge = fake.bridge.workspaces.merge
      fake.bridge.workspaces.merge = (id, message, held) => {
        sent.push(held)
        return merge(id, message, held)
      }
      expect(await mergeAll(fake.bridge, agent.id, agent, { branch })).toBe(true)
      expect(sent).toEqual([{ diff: agent.diff, ...expected }])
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
    // As the desktop answers: what was merged has left the diff.
    fake.state.answer = { diff: fresh("src/new.ts", "later"), changedFiles: ["src/new.ts"] }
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

  test("a list that fails meanwhile changes nothing, a call that threw is a failure, and what stayed is not merged", async () => {
    const chosen = approve(DIFF, 0)
    const send = async (state: Partial<ReturnType<typeof fakeBridge>["state"]>) => {
      const agent = record()
      const fake = fakeBridge(agent)
      Object.assign(fake.state, state)
      return [await mergeApproved(fake.bridge, agent.id, chosen.selection, chosen.keys), keyOf(agent.id)]
    }
    const answer = { diff: fresh("src/new.ts", "two"), changedFiles: ["src/new.ts"] }
    expect(await send({ answer, pollFails: true })).toEqual([true, undefined])
    expect(await send({ fails: "Refused." })).toEqual([false, "Refused."])
    expect(await send({})).toEqual([false, "vxs.review.failed"])
  })

  test("a run merges once, only while it waits for review, and reports its own error", async () => {
    const run = {
      id: "run-1",
      status: "needs review",
      diff: DIFF,
      changedFiles: ["src/a.ts", "src/new.ts"],
    } as SwarmRunRecord
    const calls: string[] = []
    const state = { run, after: { ...run, error: "Blocked." } as SwarmRunRecord, error: "", branch: "main" }
    const bridge = {
      swarmRuns: () => [state.run],
      runs: {
        mergeSelection: async (id: string) => {
          calls.push(id)
          state.run = state.after
        },
        branch: async () => state.branch,
        startBranch: async () => undefined,
      },
      workspaces: { error: () => state.error, clearError: () => {} },
    }
    const chosen = approve(DIFF, 0)
    const send = () => mergeRunApproved(bridge, run.id, chosen.selection, chosen.keys, { branch: "main" })
    state.branch = "feature"
    expect(await send()).toBe(false)
    expect(keyOf(run.id)).toBe("vxs.review.branchChanged")
    expect(calls).toEqual([])
    state.branch = "main"
    expect(await send()).toBe(false)
    expect(keyOf(run.id)).toBe("Blocked.")
    state.run = run
    state.after = { ...run, status: "merged" }
    // Another list failed meanwhile, and shares its error.
    state.error = "The list could not be read."
    const both = await Promise.all([send(), send()])
    expect(both).toEqual([true, false])
    expect(calls).toEqual(["run-1", "run-1"])
    expect(await send()).toBe(false)
    expect(keyOf(run.id)).toBe("vxs.review.runClosed")
  })
})
