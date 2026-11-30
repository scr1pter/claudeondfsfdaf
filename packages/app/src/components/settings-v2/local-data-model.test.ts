import { beforeEach, describe, expect, test } from "bun:test"
import { clearApplicationCache, clearedMessage } from "./local-data-model"

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

describe("Clear application cache", () => {
  test("removes the cached theme styles and this window's session data, and keeps every preference", () => {
    // The names Persist and the app really write (utils/persist.ts), one of them for a workspace under C:\Temp.
    localStorage.setItem("vector.global.dat:settings.v3", "{}")
    localStorage.setItem("vector.workspace.C--Temp-proj.1a2b3c.dat:prompt", "{}")
    localStorage.setItem("vector.workspace.-tmp-cache-x.4d5e6f.dat:terminal", "{}")
    localStorage.setItem("vector-theme-id", "nightowl")
    localStorage.setItem("vector-theme-css-light", "--background-base:#fefefe;")
    localStorage.setItem("vector-theme-css-dark", "--background-base:#123456;")
    sessionStorage.setItem("vector.connect.review", "pending")

    expect(clearApplicationCache(localStorage, sessionStorage)).toBe(3)

    expect(localStorage.getItem("vector-theme-css-light")).toBeNull()
    expect(localStorage.getItem("vector-theme-css-dark")).toBeNull()
    expect(sessionStorage.length).toBe(0)
    expect(localStorage.getItem("vector.global.dat:settings.v3")).toBe("{}")
    expect(localStorage.getItem("vector.workspace.C--Temp-proj.1a2b3c.dat:prompt")).toBe("{}")
    expect(localStorage.getItem("vector.workspace.-tmp-cache-x.4d5e6f.dat:terminal")).toBe("{}")
    expect(localStorage.getItem("vector-theme-id")).toBe("nightowl")
  })

  test("with nothing cached it removes nothing and says so", () => {
    localStorage.setItem("vector.global.dat:settings.v3", "{}")
    expect(clearApplicationCache(localStorage, sessionStorage)).toBe(0)
    expect(localStorage.getItem("vector.global.dat:settings.v3")).toBe("{}")
  })

  test("works where the browser gives no storage", () => {
    expect(clearApplicationCache(undefined, undefined)).toBe(0)
  })

  test("says plainly what it cleared", () => {
    expect(clearedMessage(0)).toBe("Nothing was cached on this device.")
    expect(clearedMessage(1)).toBe("Cleared 1 cached entry.")
    expect(clearedMessage(3)).toBe("Cleared 3 cached entries.")
  })
})
