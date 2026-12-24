import { describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"

import { askOn, atMost, createQuitQuestion, createShutdownNotice } from "./quit-question"

function question() {
  const seen = { asked: 0, focused: 0, quit: 0, stayed: 0, dropped: 0 }
  const box: { answer?: (quit: boolean) => void } = {}
  const ask = createQuitQuestion({
    // As Electron's message box: taken away, it answers as if it was cancelled.
    ask: (signal) => {
      seen.asked++
      return new Promise((resolve) => {
        box.answer = resolve
        signal.addEventListener("abort", () => resolve(false))
      })
    },
    focus: () => seen.focused++,
    quit: () => seen.quit++,
    stay: () => seen.stayed++,
    dropped: () => seen.dropped++,
  })
  return { ask, seen, answer: (quit: boolean) => box.answer?.(quit) }
}

describe("the question before quitting", () => {
  test("is asked once, a second Quit brings it forward, and the answer decides", async () => {
    const it = question()
    const first = it.ask.open()
    await it.ask.open()
    expect(it.seen).toEqual({ asked: 1, focused: 1, quit: 0, stayed: 0, dropped: 0 })
    it.answer(false)
    await first
    expect(it.seen).toEqual({ asked: 1, focused: 1, quit: 0, stayed: 1, dropped: 0 })
    const again = it.ask.open()
    it.answer(true)
    await again
    expect(it.seen).toEqual({ asked: 2, focused: 1, quit: 1, stayed: 1, dropped: 0 })
  })

  test("goes away when the app leaves for another reason, and that is no answer", async () => {
    const it = question()
    const open = it.ask.open()
    it.ask.leave()
    await open
    expect(it.seen).toEqual({ asked: 1, focused: 0, quit: 0, stayed: 0, dropped: 1 })
    it.ask.leave()
    void it.ask.open()
    expect(it.seen.asked).toBe(2)
  })
})

test("a question whose window closes under it means keep working, and the next Quit asks again", async () => {
  const win = new EventEmitter()
  const signals: AbortSignal[] = []
  const seen = { stayed: 0 }
  const question = createQuitQuestion({
    // As Electron: it never answers once its window is gone.
    ask: (signal) =>
      askOn(
        win,
        signal,
        (gone) => {
          signals.push(gone)
          return new Promise<boolean>(() => {})
        },
        false,
      ),
    focus: () => {},
    quit: () => {},
    stay: () => seen.stayed++,
    dropped: () => {},
  })
  const first = question.open()
  win.emit("closed")
  await first
  expect(seen.stayed).toBe(1)
  expect(signals[0]?.aborted).toBe(true)
  expect(win.listenerCount("closed")).toBe(0)
  void question.open()
  expect(signals).toHaveLength(2)
})

test("a question that cannot be shown means keep working", async () => {
  const seen = { stayed: 0 }
  await createQuitQuestion({
    ask: () => Promise.reject(new Error("no display")),
    focus: () => {},
    quit: () => {},
    stay: () => seen.stayed++,
    dropped: () => {},
  }).open()
  expect(seen.stayed).toBe(1)
})

test("nothing that hangs keeps an app from quitting", async () => {
  await atMost(Promise.resolve(), 60_000)
  const start = performance.now()
  await atMost(new Promise(() => {}), 30)
  expect(performance.now() - start).toBeGreaterThanOrEqual(25)
})

test("a stopped shutdown is forgotten a while after the last one, not after the first", async () => {
  const told: boolean[] = []
  const shutdown = createShutdownNotice({ leaving: (now) => told.push(now), resetMs: 60 })
  shutdown()
  await Bun.sleep(40)
  shutdown()
  await Bun.sleep(40)
  expect(told).toEqual([true, true])
  await Bun.sleep(50)
  expect(told).toEqual([true, true, false])
})
