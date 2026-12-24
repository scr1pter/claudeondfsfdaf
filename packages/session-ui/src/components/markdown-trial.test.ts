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
    this.onmessage?.({ data: { id, time: 1, parts: 1, fits: true, ...result } })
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
  // One that came to its end too late gets a second try.
  worker().answer({ time: 5_000 })
  expect(worker().sent.map((request) => request.text)).toEqual(["one", "two", "two"])
  worker().answer({ time: 5_000 })
  expect(await second).toBe(false)
  expect([triedMarkdown("one"), triedMarkdown("two"), triedMarkdown("three")]).toEqual([true, false, undefined])
  expect(await readsQuickly("one")).toBe(true)
  expect(worker().sent.length).toBe(3)
  expect(workers.length).toBe(1)
})

test("a text that looks slow waits for the others", async () => {
  const running = readsQuickly("running")
  const slow = readsQuickly(`[${"``` ".repeat(24)}`)
  const good = readsQuickly("a good and longer text ".repeat(100))
  await turn()
  worker().answer()
  await running
  expect(worker().sent.at(-1)?.text.startsWith("a good")).toBe(true)
  worker().answer()
  worker().answer({ fits: false })
  expect(await Promise.all([good, slow])).toEqual([true, false])
})

test("many elements are too much", async () => {
  const reading = readsQuickly("parts")
  await turn()
  worker().answer({ parts: 50_000 })
  expect(await reading).toBe(false)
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
  worker().answer({ time: 5_000 })
  expect(await growing).toBe(false)
  expect([triedMarkdown("grew", true), triedMarkdown("grew")]).toEqual([false, undefined])
})

test("the shortest go first, and one whose message is gone does not go at all", async () => {
  const gone = new AbortController()
  const reading = [
    readsQuickly("first"),
    readsQuickly("a longer one ".repeat(100)),
    readsQuickly("gone", { signal: gone.signal }),
    readsQuickly("short"),
  ]
  gone.abort()
  await turn()
  const before = worker().sent.length - 1
  reading.forEach(() => worker().answer())
  expect(await Promise.all(reading)).toEqual([true, true, false, true])
  expect(
    worker()
      .sent.slice(before)
      .map((request) => request.text),
  ).toEqual(["first", "short", "a longer one ".repeat(100)])
})

test("no worker at all leaves the texts unread, and the next one is asked for again", async () => {
  const running = readsQuickly("ends the worker")
  await turn()
  worker().onerror?.()
  await running
  Object.assign(globalThis, {
    Worker: class {
      constructor() {
        throw new Error("no workers here")
      }
    },
  })
  expect(await Promise.all([readsQuickly("x"), readsQuickly("y")])).toEqual([false, false])
  Object.assign(globalThis, { Worker: FakeWorker })
  const next = readsQuickly("x")
  await turn()
  worker().answer()
  expect(await next).toBe(true)
})
