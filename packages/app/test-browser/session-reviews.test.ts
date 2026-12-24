import { afterAll, expect, mock, test } from "bun:test"
import { createEffect, createRoot } from "solid-js"

const session = { id: "ses_chat", directory: "/repo", projectID: "project" }
const answer = <T>(data: T) => Promise.resolve({ data, response: new Response() })
const run = {
  runID: "ses_run",
  parentID: session.id,
  request: { requestID: "request_1", target: { kind: "working-tree", head: "a".repeat(40) } },
  status: "running",
  canStop: true,
  startedAt: 10,
  hasResult: false,
}
const engine = { busy: {} as Record<string, { type: string }>, again: () => {}, read: () => {} }
const sdk = {
  client: {
    session: {
      get: () => answer(session),
      children: () => answer([{ id: "ses_agent" }]),
      status: () => answer(engine.busy),
    },
    // Another run has ended, and its result cannot be read: that is the last thing asked for.
    review: {
      list: () =>
        answer({ runs: [run, { ...run, runID: "ses_lost", startedAt: 5, status: "completed", hasResult: true }] }),
      get: () => {
        setTimeout(() => engine.read())
        return Promise.reject(new Error("offline"))
      },
    },
  },
  event: {
    listen: (handler: (event: { details: { type: string } }) => void) => {
      engine.again = () => handler({ details: { type: "server.connected" } })
      return () => {}
    },
  },
}
mock.module("@/context/server-sdk", () => ({ useServerSDK: () => () => sdk }))
mock.module("@/context/server-sync", () => ({
  useServerSync: () => () => ({
    session: { get: () => session },
    capabilities: () => ({ vectorscopeRuns: true }),
  }),
}))
const { createSessionReviews } = await import("@/features/vectorscope/session-reviews")
afterAll(() => {
  mock.restore()
})

test("an answer that says the same again changes nothing in the conversation", async () => {
  const seen: number[][] = []
  const read = () => new Promise<void>((resolve) => (engine.read = resolve))
  const again = () => {
    const done = read()
    engine.again()
    return done
  }
  engine.busy = { ses_agent: { type: "busy" } }
  const first = read()
  const dispose = createRoot((dispose) => {
    const reviews = createSessionReviews({ sessionID: () => session.id, enabled: () => true, changed: () => 0 })
    createEffect(() => seen.push(reviews().map((review) => review.working)))
    return dispose
  })
  await first
  expect(seen).toEqual([[], [1]])
  await again()
  expect(seen).toEqual([[], [1]])
  engine.busy = {}
  await again()
  expect(seen).toEqual([[], [1], [0]])
  dispose()
})
