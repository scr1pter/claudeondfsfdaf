import { batch, createEffect, createMemo, on, onCleanup, untrack, type Accessor } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { resultFact, sessionReviews, summaryFact, type ReviewFact, type SessionReview } from "./session-reviews-model"

const POLL = 4_000
/** How long an answer that settles nothing is asked for again: 75 reads, five minutes. */
const RETRIES = 75

/**
 * The Vectorscope reviews started from a conversation. The engine keeps each local review with the session it was
 * started from, and its result; this reads both back with the transport of the Local reviews panel, so only a review
 * that ran is ever shown, and one counts as done only when its result verifies. Nothing of a result is kept but the
 * number of findings and the names of its files.
 */
export function createSessionReviews(input: {
  sessionID: Accessor<string | undefined>
  /** The Signature design is on. */
  enabled: Accessor<boolean>
  /** Changes when a review may have started or ended: the user's messages and whether the agent works. */
  changed: Accessor<unknown>
}): Accessor<SessionReview[]> {
  const sdk = useServerSDK()
  const sync = useServerSync()
  const [store, setStore] = createStore({ facts: [] as ReviewFact[], reads: 0, unsettled: 0 })

  const source = createMemo(
    () => {
      const id = input.sessionID()
      const session = id && input.enabled() ? sync().session.get(id) : undefined
      if (!session || session.parentID || session.internal || !sync().capabilities().vectorscopeRuns) return
      return { sdk: sdk(), parentID: session.id, directory: session.directory, projectID: session.projectID }
    },
    undefined,
    {
      equals: (a, b) =>
        a?.sdk === b?.sdk &&
        a?.parentID === b?.parentID &&
        a?.directory === b?.directory &&
        a?.projectID === b?.projectID,
    },
  )

  let read = () => {}
  createEffect(() => {
    const from = source()
    setStore("facts", reconcile([]))
    setStore("unsettled", 0)
    if (!from) return
    // Finished runs never change, so each result is read once.
    const finished = new Map<string, ReviewFact>()
    let request: AbortController | undefined
    read = () => {
      request?.abort()
      const current = new AbortController()
      request = current
      void readFacts(from, finished, current.signal).then((answer) => {
        if (current.signal.aborted) return
        batch(() => {
          if (answer) {
            // A run whose answer did not come keeps what was known of it.
            const known = untrack(() => store.facts).filter((fact) => answer.missing.has(fact.runID))
            setStore("facts", reconcile([...answer.facts, ...known], { key: "runID" }))
          }
          setStore("unsettled", (count) => (answer && !answer.unsettled ? 0 : count + 1))
          setStore("reads", (count) => count + 1)
        })
      })
    }
    read()
    const unsubscribe = from.sdk.event.listen((event) => {
      const payload = event.details
      if (payload.type === "server.connected") return read()
      if (payload.type !== "session.created") return
      // The review runs in a hidden session of its own under this one.
      if (payload.properties.info.parentID === from.parentID && payload.properties.info.internal) read()
    })
    onCleanup(() => {
      unsubscribe()
      request?.abort()
      read = () => {}
    })
  })
  createEffect(on(input.changed, () => read(), { defer: true }))
  // A running review sends no event of its own when it ends, and a new one is listed before the engine knows its state.
  createEffect(() => {
    void store.reads
    const unsettled = store.unsettled > 0 && store.unsettled < RETRIES
    if (!unsettled && !store.facts.some((fact) => fact.state === "running")) return
    const timer = setTimeout(() => read(), POLL)
    onCleanup(() => clearTimeout(timer))
  })

  return createMemo(() => sessionReviews(store.facts))
}

/** The runs the engine lists for the session; nothing when it could not say. */
async function readFacts(
  from: { sdk: ReturnType<ReturnType<typeof useServerSDK>>; parentID: string; directory: string; projectID: string },
  finished: Map<string, ReviewFact>,
  signal: AbortSignal,
) {
  const [{ localReviewTransport }, { decodeLocalRun }, { ReviewRun }, { Option, Schema }] = await Promise.all([
    import("./local-review"),
    import("@vectordevai/core/review/local-result"),
    import("@vectordevai/schema/review-run"),
    import("effect"),
  ])
  if (signal.aborted) return
  const api = localReviewTransport(from.sdk.client, from)
  const answer = await api.list(undefined, signal).catch(() => undefined)
  const page = Schema.decodeUnknownOption(ReviewRun.List)(answer)
  if (Option.isNone(page)) return
  const runs = page.value.runs.filter((run) => run.parentID === from.parentID)
  const missing = new Set<string>()
  const facts = await Promise.all(
    runs.map(async (run) => {
      const known = finished.get(run.runID)
      if (known) return known
      const fact = summaryFact(run)
      if (!fact) return
      if (run.status === "running") {
        // Its agents are sessions of their own under the run; one that works is listed as busy.
        const [children, status] = await Promise.all([
          from.sdk.client.session.children({ sessionID: run.runID, directory: from.directory }, { signal }),
          from.sdk.client.session.status({ directory: from.directory }, { signal }),
        ]).catch(() => [undefined, undefined])
        const agents = children?.data ?? []
        return {
          ...fact,
          agents: agents.length,
          working: agents.filter((agent) => (status?.data?.[agent.id]?.type ?? "idle") !== "idle").length,
        }
      }
      if (!run.hasResult) {
        finished.set(run.runID, fact)
        return fact
      }
      const value = await api.get(run.runID, signal).catch(() => undefined)
      // An answer that did not come says nothing about the review; the next read asks again.
      if (value === undefined) {
        missing.add(run.runID)
        return
      }
      const decoded = await decodeLocalRun(value, { parentID: from.parentID, request: run.request, runID: run.runID })
      const read = resultFact(fact, decoded)
      finished.set(run.runID, read)
      return read
    }),
  )
  return {
    facts: facts.filter((fact) => fact !== undefined),
    missing,
    // An old run whose state the engine does not know has lost it; a new one is only starting.
    unsettled:
      missing.size > 0 || runs.some((run) => run.status === "unknown" && Date.now() - run.startedAt < RETRIES * POLL),
  }
}
