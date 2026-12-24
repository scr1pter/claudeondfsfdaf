import { describe, expect, test } from "bun:test"
import {
  browserOn,
  browserWritable,
  newSites,
  newSitesPatch,
  newSitesWritable,
  removable,
  sitePatch,
  sites,
  sitesWritable,
  startedUnder,
} from "./browser-model"

describe("browser permission rules", () => {
  test("an empty config has the browser on, asks for new sites and lists none", () => {
    expect(browserOn({})).toBe(true)
    expect(newSites({})).toBe("ask")
    expect(sites({})).toEqual([])
    expect(browserOn({ browser: "deny" })).toBe(false)
    expect(browserOn({ browser: { "*": "deny" } })).toBe(false)
  })

  test("sites read their access, and local addresses are marked", () => {
    const rules = {
      browser_external: { "*": "ask", "https://a.example": "allow", "http://localhost:3000": "allow" },
      browser_interact: { "https://a.example": "deny", "http://localhost:3000": "allow", "https://b.example": "deny" },
    }
    expect(sites(rules).map((site) => [site.host, site.access, site.local])).toEqual([
      ["a.example", "read", false],
      ["localhost:3000", "use", true],
      ["b.example", undefined, false],
    ])
  })

  test("a removed site asks again and leaves the list", () => {
    const patch = sitePatch({ browser_external: { "https://a.example": "allow" } }, "https://a.example", "removed")
    expect(patch).toEqual({
      browser_external: { "https://a.example": "ask" },
      browser_interact: { "*": "ask", "https://a.example": "ask" },
    })
    expect(sites(patch)).toEqual([])
  })

  test("the last-match order keeps new sites before the sites", () => {
    expect(Object.keys(sitePatch({}, "https://a.example", "use").browser_external)).toEqual(["*", "https://a.example"])
    expect(newSitesWritable({ browser_external: { "https://a.example": "allow" } })).toBe(false)
    expect(sitesWritable({ browser_external: { "https://a.example": "allow" } })).toBe(false)
    expect(newSitesWritable({ browser_external: { "*": "ask", "https://a.example": "allow" } })).toBe(true)
  })

  test("new sites replaces a one-word rule and patches only its star in a list", () => {
    expect(newSitesPatch({ browser_external: "ask", browser_interact: { "*": "ask" } }, "read")).toEqual({
      browser_external: "allow",
      browser_interact: { "*": "deny" },
      "browser:read": { "*": "allow" },
    })
    expect(sitesWritable({ browser_external: "ask" })).toBe(false)
    expect(newSites({ browser_external: "allow", browser_interact: "deny" })).toBe("read")
    expect(newSites({ browser_external: "deny", browser_interact: "allow" })).toBeUndefined()
  })

  test("a wildcard permission counts, and one after the browser's key stops changes", () => {
    expect(browserOn({ "*": "deny" })).toBe(false)
    expect(newSites({ "*": "allow" })).toBe("allow")
    expect(browserWritable({ "*": "deny" })).toBe(true)
    expect(browserWritable({ browser: "allow", "*": "deny" })).toBe(false)
    expect(sitesWritable({ browser_external: { "*": "ask" }, "browser_*": "deny" })).toBe(false)
  })

  test("a star after the sites wins, as in the engine", () => {
    const rules = { browser_external: { "https://a.example": "deny", "*": "allow" } }
    expect(sites(rules)[0]?.access).not.toBe("blocked")
    expect(newSitesWritable(rules)).toBe(false)
    expect(sitesWritable(rules)).toBe(false)
  })

  test("a new list keeps what happens to other sites, a denial included", () => {
    expect(sitePatch({ "*": "deny" }, "https://a.example", "use").browser_interact).toEqual({
      "*": "deny",
      "https://a.example": "allow",
    })
  })

  test("a site that asks while new sites do not is listed, and Remove is off", () => {
    const rules = {
      browser_external: { "*": "allow", "https://a.example": "ask" },
      browser_interact: { "*": "allow", "https://a.example": "ask" },
    }
    expect(sites(rules).map((site) => site.host)).toEqual(["a.example"])
    expect(removable(rules)).toBe(false)
  })

  test("only Read only writes browser:read, and the other choices take it back", () => {
    expect(newSitesPatch({}, "block")).not.toHaveProperty(["browser:read"])
    expect(sitePatch({}, "https://a.example", "blocked")).not.toHaveProperty(["browser:read"])
    expect(sitePatch({}, "https://a.example", "read")["browser:read"]).toEqual({
      "*": "deny",
      "https://a.example": "allow",
    })
    const read = { "browser:read": { "*": "allow" } }
    expect(newSitesPatch(read, "ask")["browser:read"]).toEqual({ "*": "deny" })
    expect(sitePatch(read, "https://a.example", "use")["browser:read"]).toEqual({ "https://a.example": "deny" })
  })

  test("Read only for new sites lets no listed site be read that could not be before", () => {
    const rules = { browser_external: { "*": "ask", "https://a.example": "ask" }, browser_interact: { "*": "deny" } }
    expect(newSitesPatch(rules, "read")["browser:read"]).toEqual({ "*": "allow", "https://a.example": "deny" })
  })

  test("an allow for everything does not count as a rule that lets a listed site be read", () => {
    const rules = {
      "*": "allow",
      browser_external: { "*": "ask", "https://a.example": "allow" },
      browser_interact: { "*": "ask", "https://a.example": "deny" },
    }
    expect(newSitesPatch(rules, "read")["browser:read"]).toEqual({ "*": "allow", "https://a.example": "deny" })
  })
})

describe("a dev server started from the Browser pane", () => {
  const terminals = new Map([["/work/copy\ndev", "pty_copy"]])
  const terminal = (key: string) => terminals.get(key)

  test("is found for a task that runs in its own workspace", () => {
    expect(startedUnder(["/work/copy", "/repo"], "dev", terminal)).toEqual({
      directory: "/work/copy",
      key: "/work/copy\ndev",
      terminal: "pty_copy",
    })
  })

  test("is none when nothing was started under either folder", () => {
    expect(startedUnder([undefined, "/repo"], "dev", terminal)).toBeUndefined()
    expect(startedUnder(["/work/copy", "/repo"], "start", terminal)).toBeUndefined()
  })
})
