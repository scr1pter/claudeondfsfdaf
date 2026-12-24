import { describe, expect, test } from "bun:test"

import { atMost, createQuitQuestion, createShutdownNotice } from "./quit-question"

function question() {
  const seen = { asked: 0, focused: 0, quit: 0, stayed: 0 }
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
  })
  return { ask, seen, answer: (quit: boolean) => box.answer?.(quit) }
}

describe("the question before quitting", () => {
  test("is asked once, a second Quit brings it forward, and the answer decides", async () => {
    const it = question()
    const first = it.ask.open()
    await it.ask.open()
    expect(it.seen).toEqual({ asked: 1, focused: 1, quit: 0, stayed: 0 })
    it.answer(false)
    await first
    expect(it.seen).toEqual({ asked: 1, focused: 1, quit: 0, stayed: 1 })
    const again = it.ask.open()
    it.answer(true)
    await again
    expect(it.seen).toEqual({ asked: 2, focused: 1, quit: 1, stayed: 1 })
  })

  test("goes away when the app leaves for another reason, and that is no answer", async () => {
    const it = question()
    const open = it.ask.open()
    it.ask.leave()
    await open
    expect(it.seen).toEqual({ asked: 1, focused: 0, quit: 0, stayed: 0 })
    it.ask.leave()
    void it.ask.open()
    expect(it.seen.asked).toBe(2)
  })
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
