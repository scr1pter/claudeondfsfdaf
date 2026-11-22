import { describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import { WorkerSettled } from "../../src/util/worker-settled"

// Bun 1.3.14 crashes the process when a Worker is terminated while its entry module still loads. WorkerSettled's
// terminate waits until the worker is online or open, has failed, or has exited, and terminates it once. Fake workers
// stand in for node:worker_threads (an EventEmitter) and Bun's web Worker (an EventTarget); no thread is started.

/** Lets every queued promise callback run: nothing below waits on a timer. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

function threadWorker() {
  const calls = { terminate: 0 }
  const worker = Object.assign(new EventEmitter(), {
    terminate: () => {
      calls.terminate++
      return Promise.resolve(1)
    },
  })
  return { worker, calls }
}

function webWorker() {
  const calls = { terminate: 0 }
  const worker = Object.assign(new EventTarget(), {
    terminate: () => {
      calls.terminate++
    },
  })
  return { worker, calls }
}

describe("WorkerSettled", () => {
  for (const event of ["online", "error", "exit"] as const)
    test(`a node:worker_threads worker is terminated only after "${event}", and once`, async () => {
      const { worker, calls } = threadWorker()
      const terminate = WorkerSettled.thread(worker)
      const asked = terminate()
      await flush()
      expect(calls.terminate).toBe(0)
      worker.emit(event, event === "error" ? new Error("failed to load") : event === "exit" ? 1 : undefined)
      await asked
      expect(calls.terminate).toBe(1)
      await terminate()
      if (event !== "exit") worker.emit("exit", 1)
      await flush()
      expect(calls.terminate).toBe(1)
    })

  test("a node:worker_threads worker that is already online is terminated at once when asked", async () => {
    const { worker, calls } = threadWorker()
    const terminate = WorkerSettled.thread(worker)
    worker.emit("online")
    await flush()
    expect(calls.terminate).toBe(0)
    await terminate()
    expect(calls.terminate).toBe(1)
  })

  for (const type of ["open", "error", "close"] as const)
    test(`a web worker is terminated only after "${type}", and once`, async () => {
      const { worker, calls } = webWorker()
      const terminate = WorkerSettled.web(worker)
      const asked = terminate()
      await flush()
      expect(calls.terminate).toBe(0)
      worker.dispatchEvent(new Event(type))
      await asked
      expect(calls.terminate).toBe(1)
      await terminate()
      worker.dispatchEvent(new Event("close"))
      await flush()
      expect(calls.terminate).toBe(1)
    })

  test("a worker that never settles is never terminated", async () => {
    const thread = threadWorker()
    const web = webWorker()
    void WorkerSettled.thread(thread.worker)()
    void WorkerSettled.web(web.worker)()
    thread.worker.emit("message", { type: "ready" })
    web.worker.dispatchEvent(new Event("message"))
    await flush()
    expect([thread.calls.terminate, web.calls.terminate]).toEqual([0, 0])
  })

  test("the brain reader's start timeout and the TUI's stop terminate through it, never directly", async () => {
    const read = (file: string) => Bun.file(new URL(file, import.meta.url)).text()
    const host = await read("../../src/brain/worker/host.ts")
    const tui = await read("../../../engine/src/cli/cmd/tui.ts")
    const between = (source: string, from: string, to: string) => {
      const start = source.indexOf(from)
      const end = source.indexOf(to, start)
      expect([from, start >= 0 && end > start]).toEqual([from, true])
      return source.slice(start, end)
    }
    // host.ts: the worker that has not sent `ready` yet. stop() terminates only `state.worker`, which is set after
    // `ready`, so that worker has settled.
    const start = between(host, "const start = () =>", "// The running worker")
    expect(host).toContain('from "../../util/worker-settled"')
    expect(start).toContain("WorkerSettled.thread(worker)")
    expect(start).not.toContain(".terminate()")
    // tui.ts: stop() may run before the worker is open, after an early signal.
    const stop = between(tui, "const stop = async () => {", "const prompt = await input(")
    expect(tui).toContain('from "@vectordevai/core/util/worker-settled"')
    expect(tui).toContain("WorkerSettled.web(worker)")
    expect(stop).not.toContain("worker.terminate()")
    expect(stop).toContain("terminate()")
  })
})
