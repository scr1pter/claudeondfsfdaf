import { createMemo, createResource, createSignal, onCleanup } from "solid-js"
import type { VectorClient } from "@vectordevai/sdk/v2/client"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { held } from "@/utils/resource"
import { orderRuns, ownerOnly, reading, sessionRuns } from "./research-model"

const get = (client: VectorClient, runID: string) => client.memory.research.get({ runID }, { throwOnError: false })

export type ResearchDetail = NonNullable<Awaited<ReturnType<typeof get>>["data"]>

/** Runs a store said it no longer has. An ID is never used again, so each is asked for once. */
const forgotten = new Set<string>()

/**
 * One session's research runs and the run a Sources pane shows: the newest, or the one `runID` names. The run is read
 * again when it changes. Both looks of the pane use it.
 */
export function useResearchRun(input: {
  sessionID: () => string
  runID: () => string | undefined
  /** The run `runID` names is all that is shown: nothing of the chat's other runs is read. */
  only?: boolean
}) {
  const sdk = useSDK()
  const sync = useSync()
  const [version, setVersion] = createSignal(0)

  // The session and its subagents: a research lead the build agent started runs in a child session.
  const lineage = createMemo(() => [
    input.sessionID(),
    ...(sync().data.session ?? []).filter((item) => item.parentID === input.sessionID()).map((item) => item.id),
  ])
  const parts = createMemo(() =>
    (input.only ? [] : lineage()).flatMap((id) =>
      (sync().data.message?.[id] ?? []).flatMap((message) => sync().data.part?.[message.id] ?? []),
    ),
  )
  const named = createMemo(() => sessionRuns(parts()), [], {
    equals: (before, after) => before.length === after.length && before.every((id, index) => id === after[index]),
  })

  // Asked again when the chat names another run, so that one is not taken for forgotten.
  const [listed] = createResource(
    () => !input.only && { version: version(), client: sdk().client, asked: named() },
    async (source) => {
      const result = await source.client.memory.research.list({}, { throwOnError: false })
      const stored = result.data?.runs.map((item) => item.run)
      if (!stored) return { response: result.response }
      // The list leaves out what was forgotten, and also a run a guest acted in, which is in the server's memory alone.
      const kept = new Set(stored.map((run) => run.id))
      const rest = await Promise.all(
        source.asked
          .filter((id) => !kept.has(id) && !forgotten.has(id))
          .map((id) => get(source.client, id).then((answer) => ({ id, ...answer }))),
      )
      rest.filter((item) => gone(item.error)).forEach((item) => forgotten.add(item.id))
      return { response: result.response, runs: [...stored, ...rest.flatMap((item) => item.data?.run ?? [])] }
    },
  )
  const guest = createMemo(() => ownerOnly(held(listed)?.response?.status))
  // The runs of this session, newest last: those its parts name, and those the store keeps for it.
  const runs = createMemo(() => {
    const answer = held(listed)
    return orderRuns({
      named: named(),
      lineage: new Set(lineage()),
      store: answer?.runs && { runs: answer.runs, gone: forgotten },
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
    if (input.only ? changed === runID() : runs().includes(changed) || !runID()) refresh()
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
    /** The store no longer has the run. While the pane looks for the run to show, another may still be there. */
    forgotten: () => !!missing()?.forgotten && (!!input.runID() || listed.state !== "pending"),
    reload: () => setVersion((value) => value + 1),
  }
}

/** The store no longer has the run: the engine answers 400 with this code, not 404. */
export function gone(error: unknown) {
  if (!error || typeof error !== "object" || !("data" in error)) return false
  const data = error.data
  return !!data && typeof data === "object" && "code" in data && data.code === "not-found"
}
