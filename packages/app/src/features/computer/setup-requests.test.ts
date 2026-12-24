import { expect, test } from "bun:test"
import type { Computer } from "@vectordevai/schema/computer"
import { createFakeComputer } from "./fake-platform"
import { listenForSetup, setupListener } from "./setup-requests"

function fixture(said?: { shortcut: boolean }) {
  const states = new Set<(state: Computer.ComputerState) => void>()
  const requests = new Set<(request: Computer.SetupRequest) => void>()
  const seen: string[] = []
  const stop = listenForSetup(
    {
      ...createFakeComputer(),
      onState(cb) {
        states.add(cb)
        return () => void states.delete(cb)
      },
      onSetupRequest(cb) {
        requests.add(cb)
        return () => void requests.delete(cb)
      },
    },
    {
      checkInput: () => seen.push("check"),
      openShortcut: () => seen.push("shortcut"),
      shortcutTaken: () => seen.push("notice"),
      turnRunning: () => seen.push("running"),
    },
    said,
  )
  const push = (patch: Partial<Computer.ComputerState>) => {
    for (const cb of [...states])
      cb({
        phase: "stopped",
        backend: "local-macos",
        mode: "foreground",
        apps: [],
        queue: [],
        escStops: false,
        stopChord: "Command+Shift+Escape",
        lease: 0,
        reduceMotion: false,
        ...patch,
      })
  }
  const ask = (request: Computer.SetupRequest) => [...requests].forEach((cb) => cb(request))
  return { seen, stop, push, ask, listeners: () => states.size + requests.size }
}

test("only a main window listens: not the browser's own window, nor the chat card over it", () => {
  const computer = createFakeComputer()
  expect(setupListener({ computer })).toBe(computer)
  for (const surface of ["browser", "chat"] as const) expect(setupListener({ computer, surface })).toBeUndefined()
  expect(setupListener({ computer: { ...computer, supported: false } })).toBeUndefined()
  expect(setupListener({})).toBeUndefined()
})

test("each request opens its own place, and a run without its Stop shortcut is said once per run", () => {
  const f = fixture()
  f.ask("check-input")
  f.ask("stop-shortcut")
  expect(f.seen.splice(0)).toEqual(["check", "shortcut"])
  f.push({})
  expect(f.seen).toEqual([])
  f.push({ problem: "stop_shortcut" })
  f.push({ problem: "stop_shortcut" })
  expect(f.seen).toEqual(["notice"])
  f.push({ phase: "ready" })
  f.push({ problem: "stop_shortcut" })
  expect(f.seen).toEqual(["notice", "notice"])
  f.stop()
  expect(f.listeners()).toBe(0)
})

test("listening again for the same run does not say it again", () => {
  const said = { shortcut: false }
  const first = fixture(said)
  first.push({ problem: "stop_shortcut" })
  first.stop()
  const second = fixture(said)
  second.push({ problem: "stop_shortcut" })
  expect([first.seen, second.seen]).toEqual([["notice"], []])
  second.stop()
})

test("a Stop that the engine did not hear is said once in Vector's own window", () => {
  const f = fixture()
  f.push({})
  f.push({ problem: "turn_running" })
  f.push({ problem: "turn_running" })
  expect(f.seen.splice(0)).toEqual(["running"])
  f.push({})
  f.push({ problem: "turn_running" })
  expect(f.seen).toEqual(["running"])
})
