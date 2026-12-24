import { expect, test } from "bun:test"
import { fromElsewhere } from "./own-pages"

const imported = new Set(["imported.test"])
const ask = (url: string, page: string | undefined, resourceType = "xhr", referrer = "") =>
  fromElsewhere(
    {
      url,
      resourceType,
      referrer,
      ...(page === undefined ? {} : { frame: { isDestroyed: () => false, top: { url: page } } }),
    },
    imported,
  )

// What the two hooks do with the answer is checked in the real Electron (scripts/cookie-encryption.test.ts).
test("an imported site's sign-in stays out of what another site's page asks for", () => {
  expect(ask("https://imported.test/frame", "http://localhost:3000/", "subFrame")).toBe(true)
  expect(ask("https://mail.imported.test/api", "https://other.test/")).toBe(true)
  // Nothing says whose page it is.
  expect(ask("https://imported.test/api", undefined)).toBe(true)
  expect(ask("https://imported.test/api", "")).toBe(true)
})

test("a page that is gone is not asked for its address", () => {
  const frame = {
    isDestroyed: () => true,
    get top(): never {
      throw new Error("Render frame was disposed")
    },
  }
  const request = { url: "https://imported.test/bye", resourceType: "ping", frame }
  expect(fromElsewhere({ ...request, referrer: "http://localhost:3000/" }, imported)).toBe(true)
  expect(fromElsewhere({ ...request, referrer: "https://imported.test/" }, imported)).toBe(false)
})

test("its own pages, going to it, and sites that were not imported keep theirs", () => {
  expect(ask("https://api.imported.test/me", "https://www.imported.test/")).toBe(false)
  expect(ask("https://imported.test/", "http://localhost:3000/", "mainFrame")).toBe(false)
  expect(ask("https://other.test/api", "http://localhost:3000/")).toBe(false)
  // A worker of the site has no page.
  expect(ask("https://imported.test/api", undefined, "xhr", "https://imported.test/worker.js")).toBe(false)
})
