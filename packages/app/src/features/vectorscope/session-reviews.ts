import { batch, createEffect, createMemo, on, onCleanup, type Accessor } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { resultFact, sessionReviews, summaryFact, type ReviewFact, type SessionReview } from "./session-reviews-model"

const POLL = 4_000
/** How often one run, or the list, is asked again after an answer that settles nothing: five minutes. */
const RETRIES = 75

/** An answer that takes longer counts as none: a dropped connection can leave a request open for ever. */
const DEADLINE = 30_000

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
  const [store, setStore] = createStore({ facts: [] as ReviewFact[], unread: [] as number[], reads: 0, again: false })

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
    setStore("unread", [])
    setStore("again", false)
    if (!from) return
    // Finished runs never change, so each result is read once.
    const finished = new Map<string, ReviewFact>()
    const asked = { tries: new Map<string, number>(), running: new Set<string>() }
    let request: AbortController | undefined
    read = () => {
      request?.abort()
      const current = new AbortController()
      request = current
      const unanswered = () => ({ facts: undefined, unread: [], again: retry(asked.tries, "list") })
      void readFacts(from, finished, asked, current.signal, unanswered)
        .catch(unanswered)
        .then((answer) => {
          if (current.signal.aborted) return
          batch(() => {
            if (answer.facts) {
              setStore("facts", reconcile(answer.facts, { key: "runID" }))
              setStore("unread", answer.unread)
            }
            // Nobody can say any more whether a review still runs, so none is shown running.
            if (!answer.facts && !answer.again)
              setStore("facts", (facts) => facts.filter((fact) => fact.state !== "running"))
            setStore("again", answer.again)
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
    if (!store.again) return
    const timer = setTimeout(() => read(), POLL)
    onCleanup(() => clearTimeout(timer))
  })

  return createMemo(() => sessionReviews(store.facts, store.unread))
}

/** Counts one more answer that settled nothing; false once it has been asked often enough. */
function retry(tries: Map<string, number>, key: string) {
  tries.set(key, (tries.get(key) ?? 0) + 1)
  return (tries.get(key) ?? 0) < RETRIES
}

/**
 * The runs the engine lists for the session; no facts when it could not say. `unread` has the start of each run that
 * may have found something nobody could read. `again` asks for another read soon.
 */
async function readFacts(
  from: { sdk: ReturnType<ReturnType<typeof useServerSDK>>; parentID: string; directory: string; projectID: string },
  finished: Map<string, ReviewFact>,
  asked: { tries: Map<string, number>; running: Set<string> },
  signal: AbortSignal,
  unanswered: () => { facts: undefined; unread: number[]; again: boolean },
) {
  const missing = new Set<string>()
  const [{ localReviewTransport }, { decodeLocalRun }, { ReviewRun }, { Option, Schema }] = await Promise.all([
    import("./local-review"),
    import("@vectordevai/core/review/local-result"),
    import("@vectordevai/schema/review-run"),
    import("effect"),
  ])
  const api = localReviewTransport(from.sdk.client, from)
  const deadline = () => AbortSignal.any([signal, AbortSignal.timeout(DEADLINE)])
  const answer = await api.list(undefined, deadline()).catch(() => undefined)
  const page = Schema.decodeUnknownOption(ReviewRun.List)(answer)
  // Nothing is counted for a read that another one has taken the place of.
  if (signal.aborted) return { facts: undefined, unread: [], again: false }
  if (Option.isNone(page)) return unanswered()
  asked.tries.delete("list")
  const runs = page.value.runs.filter((run) => run.parentID === from.parentID)
  const facts = await Promise.all(
    runs.map(async (run) => {
      const known = finished.get(run.runID)
      if (known) return known
      const fact = summaryFact(run)
      if (!fact) return
      if (run.status === "running") {
        asked.running.add(run.runID)
        // Its agents are sessions of their own under the run; one that works is listed as busy.
        const [children, status] = await Promise.all([
          from.sdk.client.session.children({ sessionID: run.runID, directory: from.directory }, { signal: deadline() }),
          from.sdk.client.session.status({ directory: from.directory }, { signal: deadline() }),
        ]).catch(() => [undefined, undefined])
        const busy = status?.data
        if (!children?.data || !busy) return fact
        return {
          ...fact,
          agents: children.data.length,
          working: children.data.filter((agent) => (busy[agent.id]?.type ?? "idle") !== "idle").length,
        }
      }
      if (!run.hasResult) {
        finished.set(run.runID, fact)
        return fact
      }
      const value = await api.get(run.runID, deadline()).catch(() => undefined)
      // The run has ended, and without its result nothing true can be said of it: it is not drawn, and asked for again.
      if (value === undefined) {
        if (!signal.aborted && retry(asked.tries, run.runID)) missing.add(run.runID)
        return
      }
      const decoded = await decodeLocalRun(value, { parentID: from.parentID, request: run.request, runID: run.runID })
      const read = resultFact(fact, decoded)
      finished.set(run.runID, read)
      return read
    }),
  )
  const read = facts.filter((fact) => fact !== undefined)
  const done = new Set(read.filter((fact) => fact.state === "done").map((fact) => fact.runID))
  return {
    facts: read,
    unread: [
      ...runs
        .filter((run) => (run.hasResult || run.status === "unknown") && !done.has(run.runID))
        .map((run) => run.startedAt),
      // The list has older runs that are not on this page.
      ...(page.value.next ? [0] : []),
    ],
    // A new run is listed before the engine knows its state, and one that ran can be out of its sight for a while; an
    // old one of unknown state is lost.
    again:
      missing.size > 0 ||
      runs.some(
        (run) =>
          run.status === "running" ||
          (run.status === "unknown" &&
            (Date.now() - run.startedAt < RETRIES * POLL || asked.running.has(run.runID)) &&
            retry(asked.tries, run.runID)),
      ),
  }
}
