import { expect, test } from "bun:test"
import { linkTarget } from "./link-store"

test("the modifier key picks the other browser", () => {
  expect(linkTarget("system", false)).toBe("system")
  expect(linkTarget("system", true)).toBe("vector")
  expect(linkTarget("vector", false)).toBe("vector")
  expect(linkTarget("vector", true)).toBe("system")
})
