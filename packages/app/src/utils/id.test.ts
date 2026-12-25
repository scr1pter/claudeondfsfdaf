import { expect, setSystemTime, test } from "bun:test"
import { Identifier } from "./id"

// The engine takes a message for answered once a reply sorts after it, so a new message's ID never sorts before the last.
const at = (time: number, run: () => string) => {
  setSystemTime(time)
  try {
    return run()
  } finally {
    setSystemTime()
  }
}
const message = (time: number) => ({ id: at(time, () => Identifier.ascending("message")) })

test("a new message has the clock's ID where that sorts after the last one", () => {
  const now = Date.UTC(2026, 11, 25)
  const last = message(now - 60_000)
  const id = at(now, () => Identifier.next([last]))
  expect(id > last.id).toBe(true)
  expect(id.slice(0, 13)).toBe(message(now).id.slice(0, 13))
  expect(Identifier.next(undefined)).toStartWith("msg_")
  expect(Identifier.next([])).toHaveLength(30)
})

test("on a device that is behind, a new message still comes after the last one, and the next after that", () => {
  const now = Date.UTC(2026, 11, 25)
  const last = message(now)
  const first = at(now - 600_000, () => Identifier.next([last]))
  const second = at(now - 600_000, () => Identifier.next([last, { id: first }]))
  expect([second, last.id, first].toSorted()).toEqual([last.id, first, second])
  expect(first).toMatch(/^msg_[0-9a-f]{12}[0-9A-Za-z]{14}$/)
})

test("in a conversation from before the time in an ID started over, a new message comes last", () => {
  const last = message(Date.UTC(2026, 6, 20))
  const now = Date.UTC(2026, 11, 25)
  expect(message(now).id < last.id).toBe(true)
  expect(at(now, () => Identifier.next([last])) > last.id).toBe(true)
})

test("the message that sorts last counts, wherever it stands in the conversation", () => {
  const now = Date.UTC(2026, 11, 25)
  const last = message(Date.UTC(2026, 6, 20))
  expect(at(now, () => Identifier.next([last, message(Date.UTC(2026, 9, 1))])) > last.id).toBe(true)
})

test("after the last time an ID can hold, there is still one", () => {
  expect(Identifier.next([{ id: "msg_ffffffffffffaaaaaaaaaaaaaa" }])).toMatch(/^msg_ffffffffffffz[0-9A-Za-z]{13}$/)
})

test("two messages made in the same moment have different IDs", () => {
  const last = message(Date.UTC(2026, 6, 20))
  const ids = Array.from({ length: 100 }, () => Identifier.next([last]))
  expect(new Set(ids).size).toBe(100)
})
