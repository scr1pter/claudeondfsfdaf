import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test"
import { createHold, HOLD_LEAVE_MS, HOLD_MAX_MS } from "./hold"

const make = () => {
  const drawn: string[] = []
  const hold = createHold({ first: "a", same: (a, b) => a === b, draw: (value) => drawn.push(value) })
  return { hold, drawn }
}

describe("what is drawn while the pointer is on the rows", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  test("with the pointer elsewhere a change is drawn at once, and the same rows are not drawn again", () => {
    const { hold, drawn } = make()
    hold.want("a")
    expect(drawn).toEqual([])
    hold.want("b")
    hold.want("b")
    expect(drawn).toEqual(["b"])
  })

  test("over the rows a change waits until 400 ms after the pointer has left", () => {
    const { hold, drawn } = make()
    hold.set({ over: true })
    hold.want("b")
    hold.want("c")
    jest.advanceTimersByTime(1_000)
    expect(drawn).toEqual([])
    hold.set({ over: false })
    // The pointer moving about elsewhere does not put it off.
    jest.advanceTimersByTime(HOLD_LEAVE_MS - 1)
    hold.set({ over: false })
    expect(drawn).toEqual([])
    jest.advanceTimersByTime(1)
    expect(drawn).toEqual(["c"])
    hold.want("d")
    expect(drawn).toEqual(["c", "d"])
  })

  test("a change just after the pointer has left waits out the same 400 ms", () => {
    const { hold, drawn } = make()
    hold.set({ over: true })
    hold.set({ over: false })
    jest.advanceTimersByTime(300)
    hold.want("b")
    expect(drawn).toEqual([])
    jest.advanceTimersByTime(100)
    expect(drawn).toEqual(["b"])
  })

  test("coming back within 400 ms holds on, for 3 s from the change at most", () => {
    const { hold, drawn } = make()
    hold.set({ over: true })
    hold.want("b")
    jest.advanceTimersByTime(1_000)
    hold.set({ over: false })
    jest.advanceTimersByTime(200)
    hold.set({ over: true })
    jest.advanceTimersByTime(HOLD_MAX_MS - 1_201)
    expect(drawn).toEqual([])
    jest.advanceTimersByTime(1)
    expect(drawn).toEqual(["b"])
    // Still over the rows: the next change waits its own 3 s.
    hold.want("c")
    jest.advanceTimersByTime(HOLD_MAX_MS - 1)
    expect(drawn).toEqual(["b"])
    jest.advanceTimersByTime(1)
    expect(drawn).toEqual(["b", "c"])
  })

  test("a change that is taken back is not drawn, and does not use up the next one's 3 s", () => {
    const { hold, drawn } = make()
    hold.set({ over: true })
    hold.want("b")
    jest.advanceTimersByTime(2_000)
    hold.want("a")
    jest.advanceTimersByTime(2_000)
    hold.want("b")
    jest.advanceTimersByTime(HOLD_MAX_MS - 1)
    expect(drawn).toEqual([])
    jest.advanceTimersByTime(1)
    expect(drawn).toEqual(["b"])
  })

  test("a press holds as well, also after the pointer has left the rows with it", () => {
    const { hold, drawn } = make()
    hold.set({ over: true })
    hold.set({ pressed: true })
    hold.want("b")
    hold.set({ over: false })
    jest.advanceTimersByTime(1_000)
    expect(drawn).toEqual([])
    hold.set({ pressed: false })
    jest.advanceTimersByTime(HOLD_LEAVE_MS)
    expect(drawn).toEqual(["b"])
  })

  test("an open row menu holds until it closes, however long that is", () => {
    const { hold, drawn } = make()
    hold.set({ over: true })
    hold.want("b")
    hold.set({ menu: true })
    hold.set({ over: false })
    jest.advanceTimersByTime(HOLD_MAX_MS * 3)
    expect(drawn).toEqual([])
    hold.set({ menu: false })
    jest.advanceTimersByTime(HOLD_LEAVE_MS)
    expect(drawn).toEqual(["b"])
  })

  test("nothing is drawn after it is disposed", () => {
    const { hold, drawn } = make()
    hold.set({ over: true })
    hold.want("b")
    hold.set({ over: false })
    hold.dispose()
    jest.advanceTimersByTime(HOLD_MAX_MS)
    expect(drawn).toEqual([])
  })
})
