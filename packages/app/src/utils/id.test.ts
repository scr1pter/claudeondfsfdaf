import { expect, test } from "bun:test"
import { Identifier } from "./id"

test("an id made after another one sorts behind it, also when that one came from a clock ahead of this device's", () => {
  const fresh = Identifier.ascending("message")
  const time = (at: number) => (BigInt(at) * 0x1000n).toString(16).slice(-12).padStart(12, "0")
  const ahead = `msg_${time(Date.now() + 30_000)}zzzzzzzzzzzzzz`
  const next = Identifier.after("message", ahead)
  expect(next > ahead).toBe(true)
  // Right behind it: the engine refuses an id of a later time than its own.
  expect(next.slice(4, 14)).toBe(ahead.slice(4, 14))
  expect(next).toHaveLength(ahead.length)
  expect(Identifier.after("message", next) > next).toBe(true)
  for (const last of [fresh, undefined, "msg_1"]) {
    const id = Identifier.after("message", last)
    expect(id > fresh).toBe(true)
    expect(id < ahead).toBe(true)
  }
})
