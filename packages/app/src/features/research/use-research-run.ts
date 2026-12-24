import { createMemo, createResource, createSignal, onCleanup } from "solid-js"
import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { held } from "@/utils/resource"
import { orderRuns, ownerOnly, reading, sessionRuns } from "./research-model"

const get = (client: VectorClient, runID: string) => client.memory.research.get({ runID }, { throwOnError: false })

export type ResearchDetail = NonNullable<Awaited<ReturnType<typeof get>>["data"]>

/**
 * One session's research runs and the run a Sources pane shows: the newest, or the one `runID` names. The run is read
 * again when it changes. Both looks of the pane use it.
 */
export function useResearchRun(input: { sessionID: () => string; runID: () => string | undefined }) {
  const sdk = useSDK()
  const sync = useSync()
  const [version, setVersion] = createSignal(0)

  // The session and its subagents: a research lead the build agent started runs in a child session.
  const lineage = createMemo(() => [
    input.sessionID(),
    ...(sync().data.session ?? []).filter((item) => item.parentID === input.sessionID()).map((item) => item.id),
  ])
  const parts = createMemo(() =>
    lineage().flatMap((id) =>
      (sync().data.message?.[id] ?? []).flatMap((message) => sync().data.part?.[message.id] ?? []),
    ),
  )
  const named = createMemo(() => sessionRuns(parts()), [], {
    equals: (before, after) => before.length === after.length && before.every((id, index) => id === after[index]),
  })

  // Asked again when the chat names another run, so that one is not taken for forgotten.
  const [listed] = createResource(
    () => ({ version: version(), client: sdk().client, asked: named() }),
    (source) =>
      source.client.memory.research
        .list({}, { throwOnError: false })
        .then((result) => ({ runs: result.data?.runs, response: result.response, asked: source.asked })),
  )
  const guest = createMemo(() => ownerOnly(held(listed)?.response?.status))
  // The runs of this session, newest last: those its parts name, and those the store keeps for it.
  const runs = createMemo(() => {
    const answer = held(listed)
    return orderRuns({
      named: named(),
      lineage: new Set(lineage()),
      store: answer?.runs && { runs: answer.runs.map((item) => item.run), asked: answer.asked },
    })
  })
  const runID = createMemo(() => input.runID() ?? runs().at(-1))

  const [read] = createResource(
    () => {
      const id = runID()
      if (!id || guest()) return false
      return { runID: id, version: version(), client: sdk().client }
    },
    (source) =>
      get(source.client, source.runID).then((result) => ({
        data: result.data,
        status: result.response?.status,
        forgotten: gone(result.error),
      })),
  )
  const detail = () => held(read)?.data
  // An answer without the run.
  const missing = () => {
    const answer = read.loading ? undefined : held(read)
    return answer && !answer.data ? answer : undefined
  }

  // A run changed: read it again, at most every half second however many sources it reads at once.
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  const refresh = () => {
    if (timer.id) return
    timer.id = setTimeout(() => {
      timer.id = undefined
      setVersion((value) => value + 1)
    }, 500)
  }
  onCleanup(() => clearTimeout(timer.id))
  const stop = sdk().event.on("research.updated", (event) => {
    const changed = event.properties.runID
    if (runs().includes(changed) || !runID()) refresh()
  })
  onCleanup(stop)

  // Addresses being read now, which the store has not saved yet.
  const pending = createMemo(() => {
    const saved = new Set((detail()?.sources ?? []).flatMap((item) => [item.url, item.canonical_url]))
    return reading(parts()).filter((url) => !saved.has(url))
  })

  return {
    runs,
    runID,
    detail,
    guest,
    parts,
    pending,
    /** The runs the store keeps are still on their way. */
    listing: () => listed.loading,
    /** The run, if there is one to read, has had an answer: its details or a failure. */
    answered: () => !runID() || guest() || ["ready", "refreshing", "errored"].includes(read.state),
    /** The first read of the run is still on its way. */
    loading: () => read.loading && !detail(),
    /** The run could not be read, for a reason other than whose it is or that it was forgotten. */
    failed: () => {
      if (read.state === "errored") return true
      const answer = missing()
      return !!answer && !answer.forgotten && !ownerOnly(answer.status)
    },
    forgotten: () => !!missing()?.forgotten,
    reload: () => setVersion((value) => value + 1),
  }
}

/** The store no longer has the run: the engine answers 400 with this code, not 404. */
export function gone(error: unknown) {
  if (!error || typeof error !== "object" || !("data" in error)) return false
  const data = error.data
  return !!data && typeof data === "object" && "code" in data && data.code === "not-found"
}
