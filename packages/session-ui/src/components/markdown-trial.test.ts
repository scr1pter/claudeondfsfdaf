import { afterAll, beforeEach, expect, mock, test } from "bun:test"
import type { TrialRequest, TrialResponse } from "./markdown-trial"

void mock.module("./markdown-trial.worker.ts?worker&url", () => ({ default: "trial" }))

// The only stand-in: Bun's test runner has no address for the real worker. artifacts.spec.ts and chat-markdown.spec.ts
// use the real one.
const workers: FakeWorker[] = []
class FakeWorker {
  onmessage?: (event: { data: "ready" | TrialResponse }) => void
  onerror?: () => void
  sent: TrialRequest[] = []
  ended = false
  constructor() {
    workers.push(this)
    queueMicrotask(() => this.onmessage?.({ data: "ready" }))
  }
  postMessage(request: TrialRequest) {
    this.sent.push(request)
  }
  terminate() {
    this.ended = true
  }
  answer(result: Partial<TrialResponse> = {}) {
    const id = this.sent.at(-1)?.id ?? 0
    this.onmessage?.({ data: { id, time: 1, parts: 1, code: 0, ...result } })
  }
}
const real = globalThis.Worker
Object.assign(globalThis, { Worker: FakeWorker })
afterAll(() => void Object.assign(globalThis, { Worker: real }))

const { readsQuickly, triedMarkdown } = await import("./markdown-trial")
const turn = () => new Promise((resolve) => setTimeout(resolve, 0))
const worker = () => workers.at(-1)!
beforeEach(turn)

test("one worker takes the texts in turn, and an answer is kept", async () => {
  const first = readsQuickly("one")
  const second = readsQuickly("two")
  await turn()
  expect(worker().sent.map((request) => request.text)).toEqual(["one"])
  worker().answer()
  expect(await first).toBe(true)
  expect(worker().sent.map((request) => request.text)).toEqual(["one", "two"])
  worker().answer({ time: 5_000 })
  expect(await second).toBe(false)
  expect([triedMarkdown("one"), triedMarkdown("two"), triedMarkdown("three")]).toEqual([true, false, undefined])
  expect(await readsQuickly("one")).toBe(true)
  expect(worker().sent.length).toBe(2)
  expect(workers.length).toBe(1)
})

test("many elements, or much code for the window to colour, are too much", async () => {
  for (const result of [{ parts: 50_000 }, { code: 70_000 }]) {
    const reading = readsQuickly(JSON.stringify(result))
    await turn()
    worker().answer(result)
    expect(await reading).toBe(false)
  }
})

test("a text that never ends is stopped, and the next one gets a new worker", async () => {
  const stuck = readsQuickly("stuck")
  const next = readsQuickly("next")
  await turn()
  const before = worker()
  expect(await stuck).toBe(false)
  expect(before.ended).toBe(true)
  await turn()
  expect(worker()).not.toBe(before)
  worker().answer()
  expect(await next).toBe(true)
  expect(triedMarkdown("stuck")).toBe(false)
})

test("a worker that breaks says nothing about the text", async () => {
  const reading = readsQuickly("broken")
  await turn()
  worker().onerror?.()
  expect(await reading).toBe(false)
  expect(triedMarkdown("broken")).toBeUndefined()
})

test("too slow while it grew is not too slow when finished", async () => {
  const growing = readsQuickly("grew", { live: true })
  await turn()
  worker().answer({ time: 5_000 })
  expect(await growing).toBe(false)
  expect([triedMarkdown("grew", true), triedMarkdown("grew")]).toEqual([false, undefined])
})
