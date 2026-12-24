import { expect, test } from "bun:test"
import type { KeepAwakeEvent, KeepAwakeSource } from "./keep-awake"
import { followEngines } from "./session-work"

test("follows each engine of WSL while it runs and lets it go when it stops", async () => {
  const open = new Map<string, AbortSignal>()
  const source = (engine: { url: string }): KeepAwakeSource => ({
    async *events(signal): AsyncGenerator<KeepAwakeEvent> {
      open.set(engine.url, signal)
      yield { payload: { type: "server.connected" } }
      yield {
        directory: "/repo",
        payload: { type: "session.status", properties: { sessionID: engine.url, status: { type: "busy" } } },
      }
      await new Promise((resolve) => signal.addEventListener("abort", resolve))
    },
    statuses: async () => ({}),
    requests: async () => [],
    drains: async () => [],
    prompts: async () => [],
  })
  const seen = { changed: 0 }
  const work = followEngines({ changed: () => seen.changed++, source })
  const engine = (url: string) => ({ url, username: "vector", password: "placeholder-password" })
  work.follow([engine("a"), engine("b")])
  await Bun.sleep(20)
  expect(work.sessions()).toEqual([
    { working: 1, waiting: 0 },
    { working: 1, waiting: 0 },
  ])
  const before = seen.changed
  work.follow([engine("a")])
  expect(work.sessions()).toHaveLength(1)
  expect(seen.changed).toBeGreaterThan(before)
  expect(open.get("a")?.aborted).toBe(false)
  expect(open.get("b")?.aborted).toBe(true)
  work.follow([])
})
