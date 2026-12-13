import { describe, expect, test } from "bun:test"
import { ringDash } from "./codium-ring"

describe("ringDash", () => {
  test("cuts the arc to a tenth, as the boards write it", () => {
    expect(ringDash(2 / 3)).toBe("23 34.6")
    expect(ringDash(0.64)).toBe("22.1 34.6")
    expect(ringDash(0.38)).toBe("13.1 34.6")
    expect(ringDash(0.5)).toBe("17.3 34.6")
  })

  test("stays inside the ring", () => {
    expect(ringDash(-1)).toBe("0 34.6")
    expect(ringDash(2)).toBe("34.6 34.6")
    expect(ringDash(Number.NaN)).toBe("0 34.6")
  })
})
