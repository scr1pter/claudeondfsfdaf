import { afterAll, expect, mock, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"

const written: unknown[] = []
const exports: ((markdown: string) => void)[] = []
/** The engine as the page of one repository reaches it. */
const repository = (directory: string) => ({
  directory,
  client: {
    memory: {
      research: {
        get: () =>
          Promise.resolve({
            data: { run: { id: "run_1", question: "What do people ask?", created_at: 0 } },
            response: {},
          }),
        export: () => new Promise((resolve) => exports.push((markdown) => resolve({ data: markdown }))),
      },
    },
    file: {
      // No file has the report's name yet.
      read: () => Promise.resolve({ data: { type: "text", content: "" } }),
      write: (input: { directory: string }) => {
        written.push({ client: directory, directory: input.directory })
        return Promise.resolve({ data: true })
      },
    },
  },
})
const [sdk, setSDK] = createSignal(repository("/a"))
mock.module("@/context/sdk", () => ({ useSDK: () => sdk }))
mock.module("@/context/sync", () => ({ useSync: () => () => ({ data: { message: {}, part: {} } }) }))
const { useResearchReport } = await import("@/features/research/use-research-report")
afterAll(() => {
  mock.restore()
})

test("a report is saved to the repository it was opened in, also when another one is opened meanwhile", async () => {
  const root = createRoot((dispose) => ({
    dispose,
    report: useResearchReport({
      input: {},
      tool: "research_report",
      status: "completed",
      metadata: { runID: "run_1", version: 1 },
    }),
  }))
  await Bun.sleep(0)
  root.report.save()
  setSDK(repository("/b"))
  exports[0]!("# Report")
  await Bun.sleep(0)
  expect(written).toEqual([{ client: "/a", directory: "/a" }])
  root.dispose()
})
