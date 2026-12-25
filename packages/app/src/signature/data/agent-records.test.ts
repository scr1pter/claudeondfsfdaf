import { expect, test } from "bun:test"
import type { ParallelWorkspaceRecord } from "@/pages/layout-new"
import type { ServerConnection } from "@/context/server"
import {
  agentOfSession,
  agentRecord,
  filesToReview,
  noteAgentRecords,
  setAgentRecords,
  setAgentServer,
  spaced,
} from "./agent-records"

const here = "sidecar" as ServerConnection.Key
const box = "https://build-box.test" as ServerConnection.Key
setAgentServer(here)

const record = (id: string, change: Partial<ParallelWorkspaceRecord> = {}) =>
  ({
    id,
    runtime: "vector",
    agentSessionId: `ses_${id}`,
    status: "needs review",
    mergeState: "none",
    changedFilesCount: 2,
    revision: 1,
    diff: "diff --git",
    ...change,
  }) as ParallelWorkspaceRecord

test("an older answer never undoes a newer one, and a removed agent goes", () => {
  setAgentRecords([record("a"), record("b")])
  noteAgentRecords([record("a", { mergeState: "merged", status: "merged", revision: 3 })])
  setAgentRecords([record("a", { revision: 2 })])
  expect(agentOfSession(here, "ses_a")?.state).toBe("merged")
  expect(agentRecord("b")).toBeUndefined()
})

test("what waits for review is the agent's own work, until it is merged", () => {
  const session = { id: "ses_a", summary: { additions: 9, deletions: 0, files: 7 } }
  setAgentRecords([record("a", { revision: 10 })])
  expect(filesToReview(here, session)).toBe(2)
  expect(agentRecord("a")?.diff).toBe("")
  setAgentRecords([record("a", { revision: 11, mergeState: "merged", status: "merged" })])
  expect(filesToReview(here, session)).toBe(0)
  expect(filesToReview(here, { ...session, id: "ses_other" })).toBe(7)
})

test("many calls become one now and one at the end", async () => {
  const calls: number[] = []
  const paced = spaced(() => calls.push(1), 20)
  Array.from({ length: 50 }, paced.call)
  expect(calls).toHaveLength(1)
  await Bun.sleep(80)
  expect(calls).toHaveLength(2)
  paced.call()
  paced.call()
  paced.stop()
  await Bun.sleep(40)
  expect(calls).toHaveLength(3)
})

test("a session of another server has no agent of this computer", () => {
  setAgentRecords([record("a", { revision: 20 })])
  const session = { id: "ses_a", summary: { additions: 9, deletions: 0, files: 7 } }
  expect(agentOfSession(here, "ses_a")?.state).toBe("review")
  expect(agentOfSession(box, "ses_a")).toBeUndefined()
  expect(filesToReview(box, session)).toBe(7)
})
