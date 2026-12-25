// How every agent in a workspace of its own stands, whichever task it works for: the page itself holds only the agents of
// the task on screen, and a sidebar row is there on every page.
import type { Session } from "@vectordevai/sdk/v2/client"
import { batch, createSignal } from "solid-js"
import type { ServerConnection } from "@/context/server"
import type { ParallelWorkspaceRecord } from "@/pages/layout-new"

const WORKING = ["queued", "planning", "editing", "running commands", "testing"]

export function agentState(
  record: Pick<ParallelWorkspaceRecord, "status" | "mergeState" | "mergeFailure" | "changedFilesCount" | "cutShort">,
) {
  if (record.mergeState !== "none") return record.mergeState
  if (WORKING.includes(record.status)) return "working"
  if ((record.status === "failed" && !record.mergeFailure) || record.status === "stopped") return record.status
  if (record.cutShort) return record.cutShort
  return record.changedFilesCount ? "review" : "done"
}

const [records, setRecords] = createSignal<ReadonlyMap<string, ParallelWorkspaceRecord>>(new Map())
const [bySession, setBySession] = createSignal<ReadonlyMap<string, ParallelWorkspaceRecord>>(new Map())

// The desktop raises the revision with every change, so an answer that was under way never undoes a newer one. What an
// agent changed is read where it is reviewed; here it would only be kept twice.
const newer = (record: ParallelWorkspaceRecord) => {
  const known = records().get(record.id)
  return known && (known.revision ?? 0) >= (record.revision ?? 0) ? known : { ...record, diff: "" }
}

const keep = (next: ReadonlyMap<string, ParallelWorkspaceRecord>) => {
  const same = next.size === records().size && [...next].every(([id, record]) => records().get(id) === record)
  if (same) return
  batch(() => {
    setRecords(next)
    setBySession(
      new Map(
        [...next.values()].flatMap((record) =>
          record.runtime === "vector" && record.agentSessionId ? [[record.agentSessionId, record] as const] : [],
        ),
      ),
    )
  })
}

/** The desktop's whole list: an agent that is not in it was removed. */
export const setAgentRecords = (all: readonly ParallelWorkspaceRecord[]) =>
  keep(new Map(all.map((record) => [record.id, newer(record)])))

/** The agents of the task on screen, which are read more often. */
export const noteAgentRecords = (some: readonly ParallelWorkspaceRecord[]) =>
  keep(new Map([...records(), ...some.map((record) => [record.id, newer(record)] as const)]))

export const agentRecord = (id: string) => records().get(id)

/** The server the agents and their sessions are on: this computer's own, whichever one is selected. */
export const [agentServer, setAgentServer] = createSignal<ServerConnection.Key>()

/** The agent whose own chat this session of that server is, and how it stands. Another server can have the same ID. */
export function agentOfSession(server: ServerConnection.Key, sessionID: string) {
  const record = server === agentServer() ? bySession().get(sessionID) : undefined
  return record && { record, state: agentState(record) }
}

/** How many files wait for a review: an agent's work waits in its own folder until it is merged or discarded. */
export function filesToReview(server: ServerConnection.Key, session: Pick<Session, "id" | "summary">) {
  const agent = agentOfSession(server, session.id)
  if (agent?.state === "review") return agent.record.changedFilesCount
  if (agent && agent.record.mergeState !== "none") return 0
  return session.summary?.files
}

/** One call now, and whatever is asked for within `wait` after it becomes one more at its end. */
export function spaced(run: () => void, wait: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let again = false
  const next = () => {
    timer = setTimeout(() => {
      timer = undefined
      if (!again) return
      again = false
      run()
      next()
    }, wait)
  }
  return {
    call: () => {
      if (timer) {
        again = true
        return
      }
      run()
      next()
    },
    stop: () => clearTimeout(timer),
  }
}
