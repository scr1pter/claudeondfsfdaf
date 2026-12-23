import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test"
import type { Computer } from "@vectordevai/schema/computer"
import { createInputCheck, type InputCheckState } from "./input-check-controller"

const cleanups: (() => void)[] = []
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  vi.useRealTimers()
})

function fixture(status: Computer.InputSetupStatus | Error) {
  const desktop = { status, started: { state: "calibrating", mouse: false, keyboard: false } as typeof status }
  const calls: Computer.InputSetupAction[] = []
  const seen: InputCheckState[] = []
  const ready: true[] = []
  const check = createInputCheck(
    {
      async inputSetup(action) {
        calls.push(action)
        if (action === "start") desktop.status = desktop.started
        if (desktop.status instanceof Error) throw desktop.status
        return desktop.status
      },
    },
    { onChange: (state) => seen.push(state), onReady: () => ready.push(true) },
  )
  cleanups.push(check.dispose)
  const step = async () => {
    vi.advanceTimersByTime(500)
    for (let i = 0; i < 20; i++) await Promise.resolve()
  }
  return { desktop, calls, seen, ready, check, step }
}

describe("the mouse and keyboard check on its own", () => {
  test("starts at once, follows the mouse and the key, and reports once when both work", async () => {
    const f = fixture({ state: "unavailable", mouse: false, keyboard: false })
    await f.step()
    expect(f.calls.slice(0, 2)).toEqual(["status", "start"])
    f.desktop.status = { state: "calibrating", mouse: true, keyboard: false }
    await f.step()
    expect(f.seen.at(-1)).toEqual({ mouse: true, keyboard: false, failed: false })
    expect(f.ready).toEqual([])
    f.desktop.status = { state: "ready", mouse: true, keyboard: true }
    await f.step()
    await f.step()
    expect(f.ready).toEqual([true])
    expect(f.calls.filter((action) => action === "start")).toHaveLength(1)
  })

  test("a check that already passed is not started over", async () => {
    const f = fixture({ state: "ready", mouse: true, keyboard: true })
    await f.step()
    expect(f.calls).toEqual(["status"])
    expect(f.ready).toEqual([true])
  })

  test("a check lost while it runs stops, and only the person starts it again", async () => {
    const f = fixture({ state: "needs-calibration", mouse: false, keyboard: false })
    await f.step()
    f.desktop.status = { state: "unavailable", mouse: false, keyboard: false }
    await f.step()
    expect(f.seen.at(-1)).toEqual({ mouse: false, keyboard: false, failed: true })
    const before = f.calls.length
    await f.step()
    expect(f.calls).toHaveLength(before)
    f.check.retry()
    await f.step()
    expect(f.calls.filter((action) => action === "start")).toHaveLength(2)
    expect(f.seen.at(-1)).toMatchObject({ failed: false })
  })

  test("a helper that answers nothing, or a malformed answer, never counts as passed", async () => {
    const f = fixture(new Error("gone"))
    f.desktop.started = new Error("gone")
    await f.step()
    expect(f.calls).toEqual(["status", "start"])
    expect(f.seen.at(-1)).toMatchObject({ failed: true })
    const odd = fixture({ state: "ready", mouse: true, keyboard: false })
    odd.desktop.started = { state: "ready", mouse: false, keyboard: true }
    await odd.step()
    expect(odd.ready).toEqual([])
    expect(odd.seen.at(-1)).toMatchObject({ failed: true })
  })

  test("closing it stops the reads", async () => {
    const f = fixture({ state: "calibrating", mouse: false, keyboard: false })
    await f.step()
    f.check.dispose()
    const before = f.calls.length
    f.desktop.status = { state: "ready", mouse: true, keyboard: true }
    await f.step()
    expect(f.calls).toHaveLength(before)
    expect(f.ready).toEqual([])
  })
})
