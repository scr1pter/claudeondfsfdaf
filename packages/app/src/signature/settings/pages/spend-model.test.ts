import { describe, expect, test } from "bun:test"
import { refusedLimit } from "./spend-model"

describe("refusedLimit", () => {
  test("a comma only between thousands", () => {
    for (const text of ["", "5", "$1.50", "1,000", "$1,000.50", " 12,345,678 ", "abc"])
      expect(refusedLimit("perDay", text)).toBeUndefined()
    for (const text of ["1,5", "1.234,50", "1,00", "1000,000", ",5", "1,000,5"])
      expect(refusedLimit("perDay", text)).toBe("vxs.settings.spend.refused.comma")
  })
  test("a share from 1 to 100", () => {
    for (const text of ["", "1", "80%", "100"]) expect(refusedLimit("warnAt", text)).toBeUndefined()
    for (const text of ["0.4", "0.99%"]) expect(refusedLimit("warnAt", text)).toBe("vxs.settings.spend.refused.warnAt")
  })
})
