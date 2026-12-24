import { afterAll, expect, mock, test } from "bun:test"
import type { Message, Part, VectorClient } from "@vectordevai/sdk/v2/client"
import { createRoot } from "solid-js"
import { createServerSession } from "@/context/server-session"
import type { RunGroup } from "@/features/research/research-view"

const id = (kind: string, index: number) => `${kind}_${String(index).padStart(4, "0")}`
const child = "ses_child"

/** A researcher's whole session as the engine keeps it: one message for each of the pages it read. */
const history = (pages: number) =>
  Array.from({ length: pages }, (_, index) => ({
    info: {
      id: id("msg", index),
      sessionID: child,
      role: "assistant",
      time: { created: index, completed: index },
    } as Message,
    parts: [
      {
        id: id("prt", index),
        sessionID: child,
        messageID: id("msg", index),
        type: "tool",
        tool: "research_read",
        callID: id("call", index),
        state: {
          status: "completed",
          input: { url: `https://example.com/${index}` },
          output: "",
          title: "",
          metadata: { source: `S${index}`, url: `https://example.com/${index}` },
          time: { start: index, end: index },
        },
      } satisfies Part,
    ],
  }))

const engine = { pages: 10, refuse: false, asked: [] as { limit?: number; before?: string }[] }
const session = createServerSession(
  {
    session: {
      get: () => Promise.resolve({ data: { id: child, parentID: "ses_lead", time: { created: 1, updated: 1 } } }),
      messages: (input: { limit: number; before?: string }) => {
        engine.asked.push({ limit: input.limit, before: input.before })
        if (input.before && engine.refuse) return Promise.reject(new Error("offline"))
        const all = history(engine.pages)
        const end = input.before ? all.findIndex((item) => item.info.id === input.before) : all.length
        const start = Math.max(0, end - input.limit)
        return Promise.resolve({
          data: all.slice(start, end),
          response: { headers: new Headers(start > 0 ? { "x-next-cursor": all[start]!.info.id } : undefined) },
        })
      },
    },
  } as unknown as VectorClient,
  { retry: (run) => run() },
)
mock.module("@/context/sync", () => ({ useSync: () => () => ({ session, data: session.data }) }))
const { useLanes } = await import("@/features/research/research-rows")
afterAll(() => {
  mock.restore()
})

const group: RunGroup = {
  runID: "run_1",
  planID: "prt_plan",
  plan: undefined,
  reported: false,
  tasks: [
    {
      key: "prt_task:0",
      partID: "prt_task",
      kind: "researcher",
      session: child,
      subquestion: "Limits",
      status: "done",
      covered: false,
      halted: false,
    },
  ],
}

/** Every count a researcher's row showed, in order; 0 draws none. */
const counts = async () => {
  session.evict(child)
  engine.asked = []
  const root = createRoot((dispose) => ({ dispose, lanes: useLanes(() => group) }))
  const seen: number[] = []
  for (const _ of Array.from({ length: 40 })) {
    const count = root.lanes()[0]!.sources
    if (count !== seen.at(-1)) seen.push(count)
    await Promise.resolve()
  }
  root.dispose()
  return seen
}

test("a researcher's sources are counted only once all of its session is here", async () => {
  engine.pages = 10
  expect(await counts()).toEqual([0, 10])
  expect(engine.asked).toHaveLength(2)
  engine.pages = 450
  expect(await counts()).toEqual([0, 450])
})

test("a researcher whose session cannot be read whole has no count, and is not asked for again and again", async () => {
  engine.pages = 10
  engine.refuse = true
  expect(await counts()).toEqual([0])
  expect(engine.asked).toHaveLength(2)
})
