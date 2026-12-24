import { afterAll, afterEach, beforeEach, expect, mock, test, vi } from "bun:test"
import { createRoot } from "solid-js"

const asked: string[] = []
const listeners = new Set<(event: { properties: { runID: string } }) => void>()
const sdk = {
  client: {
    memory: {
      research: {
        list: () => {
          asked.push("list")
          return Promise.resolve({
            data: { runs: ["run_1", "run_2"].map((id) => ({ run: { id, session_id: "ses_chat", created_at: 1 } })) },
          })
        },
        get: (input: { runID: string }) => {
          asked.push(input.runID)
          return Promise.resolve({ data: { run: { id: input.runID }, sources: [], notes: [] } })
        },
      },
    },
  },
  event: {
    on: (_: string, listener: (event: { properties: { runID: string } }) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  },
}
mock.module("@/context/sdk", () => ({ useSDK: () => () => sdk }))
mock.module("@/context/sync", () => ({ useSync: () => () => ({ data: { session: [], message: {}, part: {} } }) }))
const { useResearchRun } = await import("@/features/research/use-research-run")
afterAll(() => {
  mock.restore()
})
beforeEach(() => {
  asked.length = 0
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const settle = async () => {
  for (const _ of Array.from({ length: 5 })) await Promise.resolve()
}
/** The engine saved something of a run; what is asked for again is asked after half a second. */
const changed = async (runID: string) => {
  listeners.forEach((listener) => listener({ properties: { runID } }))
  vi.advanceTimersByTime(500)
  await settle()
}

test("a row of one run reads that run alone, and again only when it changes", async () => {
  const root = createRoot((dispose) => ({
    dispose,
    run: useResearchRun({ sessionID: () => "ses_chat", runID: () => "run_1", only: true }),
  }))
  await settle()
  expect(asked).toEqual(["run_1"])
  expect(root.run.detail()?.run.id).toBe("run_1")
  await changed("run_2")
  expect(asked).toEqual(["run_1"])
  await changed("run_1")
  expect(asked).toEqual(["run_1", "run_1"])
  root.dispose()
})

test("the Sources pane follows every run of its chat, also while one is picked", async () => {
  const root = createRoot((dispose) => ({
    dispose,
    run: useResearchRun({ sessionID: () => "ses_chat", runID: () => "run_1" }),
  }))
  await settle()
  expect(asked.toSorted()).toEqual(["list", "run_1"])
  expect(root.run.runs()).toEqual(["run_1", "run_2"])
  await changed("run_2")
  expect(asked.toSorted()).toEqual(["list", "list", "run_1", "run_1"])
  root.dispose()
})
