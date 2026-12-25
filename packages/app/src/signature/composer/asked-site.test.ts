import { expect, test } from "bun:test"
import { actedSite, askedSite, siteAsk } from "./asked-site"

const ask = {
  id: "per_a",
  sessionID: "ses_a",
  permission: "browser_external",
  patterns: ["https://vectordev.ai"],
  always: ["https://vectordev.ai"],
  metadata: { action: "open_tab", url: "https://vectordev.ai/docs" },
}

test("only an ask that remembers one whole site is told as opening that site", () => {
  expect(askedSite(ask)).toBe("vectordev.ai")
  expect(askedSite({ ...ask, patterns: ["http://a.example:81"], always: ["http://a.example:81"] })).toBe(
    "http://a.example:81",
  )
  // Asked every time, about a whole address, after the web was read.
  expect(askedSite({ ...ask, patterns: ["after-web https://vectordev.ai/x"], always: [] })).toBeUndefined()
  expect(askedSite({ ...ask, always: [] })).toBeUndefined()
  expect(askedSite({ ...ask, permission: "browser_interact", metadata: { action: "click" } })).toBeUndefined()
  expect(askedSite({ ...ask, metadata: { action: "handoff" } })).toBeUndefined()
  expect(
    askedSite({ ...ask, patterns: ["https://vectordev.ai/x"], always: ["https://vectordev.ai/x"] }),
  ).toBeUndefined()
})

test("only an ask that remembers one whole site is told as acting on that site", () => {
  const act = { ...ask, permission: "browser_interact", metadata: { action: "click" } }
  expect(actedSite(act)).toBe("vectordev.ai")
  expect(actedSite({ ...act, patterns: ["http://a.example:81"], always: ["http://a.example:81"] })).toBe(
    "http://a.example:81",
  )
  expect(actedSite({ ...act, always: [] })).toBeUndefined()
  expect(actedSite(ask)).toBeUndefined()
})

test("an ask that only looks at a page says so, and one whose action is not known does not", () => {
  const words = (action: unknown, permission = "browser_interact") =>
    siteAsk({ ...ask, permission, metadata: { action } })?.words
  expect(["read", "links", "find", "observe", "screenshot"].map((action) => words(action))).toEqual(
    Array.from({ length: 5 }, () => "read"),
  )
  expect(["click", "type", "scroll", "something_new", undefined].map((action) => words(action))).toEqual(
    Array.from({ length: 5 }, () => "act"),
  )
  expect(words("open_tab", "browser_external")).toBe("site")
  expect(siteAsk({ ...ask, permission: "browser_interact", metadata: { action: "read" } })?.site).toBe("vectordev.ai")
  expect(siteAsk({ ...ask, permission: "browser_interact", metadata: { action: "read" }, always: [] })).toBeUndefined()
})
