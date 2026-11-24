import { afterEach, describe, expect, test } from "bun:test"
import { Flag } from "../../src/flag/flag"

const saved = {
  VECTOR_EXPERIMENTAL: process.env.VECTOR_EXPERIMENTAL,
  VECTOR_EXPERIMENTAL_CONNECT: process.env.VECTOR_EXPERIMENTAL_CONNECT,
}

afterEach(() => {
  Object.entries(saved).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key]
    if (value !== undefined) process.env[key] = value
  })
})

function read(input: { VECTOR_EXPERIMENTAL?: string; VECTOR_EXPERIMENTAL_CONNECT?: string }) {
  delete process.env.VECTOR_EXPERIMENTAL
  delete process.env.VECTOR_EXPERIMENTAL_CONNECT
  Object.entries(input).forEach(([key, value]) => {
    process.env[key] = value
  })
  return Flag.VECTOR_EXPERIMENTAL_CONNECT
}

describe("Flag.VECTOR_EXPERIMENTAL_CONNECT", () => {
  test("is off unless it is turned on explicitly", () => {
    expect(read({})).toBe(false)
    expect(read({ VECTOR_EXPERIMENTAL_CONNECT: "true" })).toBe(true)
    expect(read({ VECTOR_EXPERIMENTAL_CONNECT: "1" })).toBe(true)
    expect(read({ VECTOR_EXPERIMENTAL_CONNECT: "false" })).toBe(false)
  })

  // The same table as packages/engine/test/effect/runtime-flags.test.ts, so core and the engine's RuntimeFlags agree.
  test("is on only for true or 1, in any case", () => {
    const table: [string | undefined, boolean][] = [
      [undefined, false],
      ["", false],
      ["true", true],
      ["TRUE", true],
      ["1", true],
      ["false", false],
      ["0", false],
      ["yes", false],
      ["on", false],
      ["y", false],
      ["maybe", false],
    ]
    for (const [value, on] of table)
      expect([value, read(value === undefined ? {} : { VECTOR_EXPERIMENTAL_CONNECT: value })]).toEqual([value, on])
  })

  test("the umbrella VECTOR_EXPERIMENTAL does not turn it on", () => {
    expect(read({ VECTOR_EXPERIMENTAL: "true" })).toBe(false)
    expect(read({ VECTOR_EXPERIMENTAL: "1", VECTOR_EXPERIMENTAL_CONNECT: "0" })).toBe(false)
    expect(read({ VECTOR_EXPERIMENTAL: "true", VECTOR_EXPERIMENTAL_CONNECT: "true" })).toBe(true)
  })
})
