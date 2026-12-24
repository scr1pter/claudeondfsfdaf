import { describe, expect, test } from "bun:test"
import { STRAY_COMMA } from "@/components/settings-v2/spend-limits-model"
import { signature } from "../../i18n"
import { refusedLimit } from "./spend-model"

describe("refusedLimit", () => {
  test("a comma only between thousands", () => {
    for (const text of ["", "5", "$1.50", "1,000", "$1,000.50", " 12,345,678 ", "abc"])
      expect(refusedLimit("perDay", text)).toBeUndefined()
    for (const text of ["1,5", "1.234,50", "1,00", "1000,000", ",5", "1,000,5", "0,500", "$0,050"])
      expect(refusedLimit("perDay", text)).toBe("vxs.settings.spend.refused.comma")
  })
  test("the words are the ones the agents' limits say", () => {
    expect(signature["vxs.settings.spend.refused.comma"]).toBe(STRAY_COMMA)
  })
  test("a share from 1 to 100", () => {
    for (const text of ["", "1", "80%", "100"]) expect(refusedLimit("warnAt", text)).toBeUndefined()
    for (const text of ["0.4", "0.99%"]) expect(refusedLimit("warnAt", text)).toBe("vxs.settings.spend.refused.warnAt")
  })
})
