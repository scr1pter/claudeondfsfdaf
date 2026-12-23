import { describe, expect, test } from "bun:test"
import { siteAddresses } from "@/features/browser-agent/import-signins"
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

  test("an imported site is one row that asks, and each choice covers its subdomains", () => {
    const own = Object.fromEntries(siteAddresses("a.example").map((key) => [key, "ask"]))
    const rules = { browser_external: { "*": "allow", ...own }, browser_interact: { "*": "allow", ...own } }
    expect(sites(rules)).toEqual([
      { key: "https://a.example", host: "a.example", local: false, access: undefined, asks: true },
    ])
    for (const access of ["use", "read", "blocked", "removed"] as const)
      expect(Object.keys(sitePatch(rules, "https://a.example", access).browser_external)).toEqual(Object.keys(own))
    // One of its rules changed by hand: the row does not claim to speak for all.
    const mixed = { ...rules, browser_external: { ...rules.browser_external, "https://*.a.example": "allow" } }
    expect(sites(mixed)).toMatchObject([{ host: "a.example", access: undefined, asks: false }])
    const byHand = { browser_external: { "*": "ask", "https://b.example": "allow", "http://b.example": "deny" } }
    expect(sites(byHand).map((site) => site.key)).toEqual(["https://b.example", "http://b.example"])
  })

  test("a subdomain blocked before its site was imported is one row, and can be allowed again", () => {
    const site = Object.fromEntries(siteAddresses("a.example").map((key) => [key, "ask"]))
    const rules = {
      browser_external: { "*": "ask", "https://b.a.example": "deny", ...site, "*https://b.a.example": "deny" },
      browser_interact: { "*": "ask", ...site },
    }
    expect(sites(rules)).toMatchObject([{ key: "https://b.a.example", host: "b.a.example", access: "blocked" }])
    expect(sitePatch(rules, "https://b.a.example", "use")).toEqual({
      browser_external: { "https://b.a.example": "allow", "*https://b.a.example": "allow" },
      browser_interact: { "https://b.a.example": "allow", "*https://b.a.example": "allow" },
    })
  })

  test("a thousand imported sites are listed without a pause", () => {
    const own = Object.fromEntries(
      Array.from({ length: 1000 }, (_, at) => siteAddresses(`site${at}.example`))
        .flat()
        .map((key) => [key, "ask"]),
    )
    const started = performance.now()
    expect(
      sites({ browser_external: { "*": "allow", ...own }, browser_interact: { "*": "allow", ...own } }),
    ).toHaveLength(1000)
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
