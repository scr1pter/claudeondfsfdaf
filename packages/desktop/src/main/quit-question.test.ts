import { describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"

import { askOn, atMost, confirmLeaving, createQuitQuestion, createShutdownNotice, leavingStops } from "./quit-question"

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

describe("restarting into an update", () => {
  test("names the work it stops once, also work that began while the question was open", async () => {
    const seen: { work?: string; asked: (string | undefined)[] } = { asked: [] }
    const ask = (answers: boolean[]) =>
      confirmLeaving(
        () => seen.work,
        async (running) => {
          seen.asked.push(running)
          if (seen.asked.length === 2) seen.work = "1 agent working"
          return answers.shift() ?? false
        },
      )
    expect(await ask([true])).toBe(true)
    expect(seen.asked).toEqual([undefined])
    // An agent started while the question was on screen: the answer did not count it.
    expect(await ask([true, false])).toBe(false)
    expect(seen.asked).toEqual([undefined, undefined, "1 agent working"])
    expect(await ask([true])).toBe(true)
    expect(seen.asked).toHaveLength(4)
    expect(leavingStops("Restart", "1 agent working")).toBe(
      "1 agent working. Restarting stops that work. What is written so far is kept.",
    )
  })

  // Neither the menus nor the updater's dialog can run without Electron, and a restart that skips the question ends
  // the agents at work without a word.
  test("the menus' Restart, a broken window's Relaunch and the updater's dialog ask what quitting asks", async () => {
    const [main, ipc] = await Promise.all(
      ["./index.ts", "./ipc.ts"].map((file) => Bun.file(new URL(file, import.meta.url)).text()),
    )
    const count = (text: string, line: string) => text.split(line).length - 1
    expect(count(main, "relaunch: restart,")).toBe(1)
    expect(count(main, "setRelaunchHandler(restart)")).toBe(1)
    expect(count(main, "setRelaunchHandler(")).toBe(1)
    expect(count(ipc, "relaunch: deps.restart,")).toBe(1)
    expect(count(main, "showUpdaterDialog(updater, true, () => workInProgress(workState()))")).toBe(2)
    expect(count(main, "showUpdaterDialog(updater")).toBe(2)
  })

  // An automation that comes due while the engines end would run against none and be used up.
  test("leaving stops the automations before it stops the engines", async () => {
    const main = await Bun.file(new URL("./index.ts", import.meta.url)).text()
    const stopping = main.slice(main.indexOf("const stopSidecars = "), main.indexOf("return sidecarsStopping\n  }"))
    expect(stopping).toContain("stopScheduledAgents()")
    expect(stopping.indexOf("stopScheduledAgents()")).toBeLessThan(stopping.indexOf("killSidecar()"))
  })
})
