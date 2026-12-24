import { expect, test } from "bun:test"
import { askedSite } from "./asked-site"

test("a site is named by its host only when the whole ask is that https site", () => {
  const site = (pattern: string, permission = "browser_external") => askedSite({ permission, patterns: [pattern] })
  expect(site("https://vectordev.ai")).toBe("vectordev.ai")
  expect(site("https://vectordev.ai:8443")).toBe("vectordev.ai:8443")
  expect(site("http://vectordev.ai")).toBeUndefined()
  expect(site("https://vectordev.ai/docs")).toBeUndefined()
  expect(site("after web https://vectordev.ai")).toBeUndefined()
  expect(site("null")).toBeUndefined()
  expect(site("https://vectordev.ai", "browser_interact")).toBeUndefined()
  expect(askedSite({ permission: "browser_external", patterns: ["https://a.test", "https://b.test"] })).toBeUndefined()
})
