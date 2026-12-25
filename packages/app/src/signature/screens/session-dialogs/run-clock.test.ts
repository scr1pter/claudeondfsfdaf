import { expect, test } from "bun:test"
import { clock } from "./run-clock"

test("a step's time is minutes and seconds since the run began", () => {
  expect(clock(2_900)).toBe("0:02")
  expect(clock(41_000)).toBe("0:41")
  expect(clock(108_000)).toBe("1:48")
  expect(clock(3_600_000 + 65_000)).toBe("1:01:05")
})

test("a step that started before the clock reads zero", () => expect(clock(-500)).toBe("0:00"))
