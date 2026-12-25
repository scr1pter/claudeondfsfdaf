import { describe, expect, test } from "bun:test"
import { SiteRules } from "@vectordevai/core/permission/site-rules"
import { Wildcard } from "@vectordevai/core/util/wildcard"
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

  test("new sites says and changes a rule for all addresses too", () => {
    const rules = {
      browser_external: { "*": "ask", "https://*": "deny", "https://a.example": "allow" },
      browser_interact: { "*": "ask", "https://*": "ask" },
    }
    // The engine asks for http addresses and refuses https ones.
    expect(newSites(rules)).toBeUndefined()
    expect(newSites({ ...rules, browser_external: { "*": "deny", "https://*": "ask", "http://*": "ask" } })).toBe("ask")
    const patch = newSitesPatch(rules, "allow")
    expect(patch).toEqual({
      browser_external: { "*": "allow", "https://*": "allow" },
      browser_interact: { "*": "allow", "https://*": "allow" },
    })
    expect(newSites(patch)).toBe("allow")
    const every = { "browser_*": { "*": "ask", "https://*": "deny" } }
    expect(newSites({ ...every, ...newSitesPatch(every, "allow") })).toBe("allow")
    // After a site it has the say over that one as well, so the choice would change more than new sites.
    expect(newSitesWritable(rules)).toBe(true)
    expect(
      newSitesWritable({ browser_external: { "*": "ask", "https://a.example": "allow", "https://*": "ask" } }),
    ).toBe(false)
  })

  test("a wildcard permission counts, and one after the browser's key stops changes", () => {
    expect(browserOn({ "*": "deny" })).toBe(false)
    expect(newSites({ "*": "allow" })).toBe("allow")
    expect(browserWritable({ "*": "deny" })).toBe(true)
    expect(browserWritable({ browser: "allow", "*": "deny" })).toBe(false)
    expect(sitesWritable({ browser_external: { "*": "ask" }, "browser_*": "deny" })).toBe(false)
  })

  test("the older tools count, before the permission", () => {
    const off = SiteRules.said({ tools: { browser: false } })
    expect(browserOn(off)).toBe(false)
    expect(browserWritable(off)).toBe(true)
    // A later rule for every tool turns it on again, and a choice made here comes after that one.
    const on = SiteRules.said({ tools: { browser: false }, permission: { "*": "allow" } })
    expect(browserOn(on)).toBe(true)
    expect(browserWritable(on)).toBe(true)
    // Other sites stay refused when one is chosen.
    const none = SiteRules.said({ tools: { "*": false } })
    expect(newSites(none)).toBe("block")
    expect(sitePatch(none, "https://a.example", "use").browser_external).toEqual({
      "*": "deny",
      "https://a.example": "allow",
    })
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

  test("a first choice leaves a site refused that a rule for the whole browser refuses", () => {
    const rules = { "browser_*": { "*": "allow", "https://bank.example": "deny" } }
    const list = { "*": "allow", "https://bank.example": "deny" } as const
    expect(sitePatch(rules, "https://a.example", "use").browser_external).toEqual({
      ...list,
      "https://a.example": "allow",
    })
    expect(sitePatch(rules, "https://bank.example", "use").browser_external).toEqual({
      ...list,
      "https://bank.example": "allow",
    })
    expect(newSitesPatch(rules, "ask").browser_external).toEqual({ ...list, "*": "ask" })
    // A looser rule for all sites does not stand over the choice for new ones; a stricter one stays.
    const wide = { "browser_*": { "*": "ask", "https://*": "allow", "*bank*": "deny" } }
    expect(newSitesPatch(wide, "ask").browser_external).toEqual({ "*": "ask", "*bank*": "deny" })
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
      browser_interact: { "*": "ask", "https://b.a.example": "deny", ...site, "*https://b.a.example": "deny" },
    }
    expect(sites(rules)).toMatchObject([{ key: "https://b.a.example", host: "b.a.example", access: "blocked" }])
    expect(sitePatch(rules, "https://b.a.example", "use")).toEqual({
      browser_external: { "https://b.a.example": "allow", "*https://b.a.example": "allow" },
      browser_interact: { "https://b.a.example": "allow", "*https://b.a.example": "allow" },
    })
  })

  // As the engine saves a change: a key that is there keeps its place.
  const saved = (rules: Rules, patch: Rules): Rules => ({
    browser_external: { ...rules.browser_external, ...patch.browser_external },
    browser_interact: { ...rules.browser_interact, ...patch.browser_interact },
  })
  type Rules = Record<"browser_external" | "browser_interact", Record<string, string>>
  const says = (rules: Rules, address: string) =>
    [rules.browser_external, rules.browser_interact].map(
      (list) => Object.entries(list).findLast(([pattern]) => Wildcard.match(address, pattern))?.[1] ?? "ask",
    )

  test("a row of one address holds what it says, also under an imported site", () => {
    const site = Object.fromEntries(siteAddresses("a.example").map((key) => [key, "ask"]))
    const own = { "*": "ask", "https://b.a.example": "allow", ...site }
    // The import's rules come later in the file, so the row says what they do.
    const first = { browser_external: own, browser_interact: own }
    expect(sites(first)).toEqual([])
    const blocked = saved(first, sitePatch({ ...first }, "https://b.a.example", "blocked"))
    expect(says(blocked, "https://b.a.example")).toEqual(["deny", "deny"])
    expect(sites(blocked)).toMatchObject([{ host: "b.a.example", access: "blocked" }])
    const used = saved(blocked, sitePatch(blocked, "https://a.example", "use"))
    expect(says(used, "https://a.example")).toEqual(["allow", "allow"])
    expect(says(used, "https://c.a.example:8443")).toEqual(["allow", "allow"])
    expect(says(used, "https://b.a.example")).toEqual(["deny", "deny"])
    expect(sites(used).map((row) => [row.host, row.access])).toEqual([
      ["b.a.example", "blocked"],
      ["a.example", "use"],
    ])
    // And back again.
    const both = saved(used, sitePatch(used, "https://b.a.example", "use"))
    expect(says(both, "https://b.a.example")).toEqual(["allow", "allow"])
    expect(sites(both).map((row) => row.access)).toEqual(["use", "use"])
  })

  test("a site's choice leaves a row of one of its addresses as it is, also where both said the same", () => {
    const site = Object.fromEntries(siteAddresses("a.example").map((key) => [key, "ask"]))
    const own = { "*": "allow", "https://b.a.example": "ask", ...site }
    const rules = { browser_external: own, browser_interact: own }
    const used = saved(rules, sitePatch(rules, "https://a.example", "use"))
    expect(says(used, "https://a.example")).toEqual(["allow", "allow"])
    expect(says(used, "https://b.a.example")).toEqual(["ask", "ask"])
    expect(sites(used).map((row) => [row.host, row.asks, row.access])).toEqual([
      ["b.a.example", true, undefined],
      ["a.example", false, "use"],
    ])
  })

  test("a row with a port holds each choice under an imported site, and the list stays short", () => {
    const site = Object.fromEntries(siteAddresses("a.example").map((key) => [key, "ask"]))
    const own = { "*": "allow", "https://a.example:8443": "ask", ...site }
    const start = { browser_external: own, browser_interact: own }
    const choices = ["blocked", "use", "blocked", "read", "blocked", "use", "read", "blocked", "use"] as const
    const wanted = { use: ["allow", "allow"], read: ["allow", "deny"], blocked: ["deny", "deny"] }
    const end = choices.reduce((rules, access) => {
      const next = saved(rules, sitePatch(rules, "https://a.example:8443", access))
      expect(says(next, "https://a.example:8443")).toEqual(wanted[access])
      expect(says(next, "https://a.example")).toEqual(["ask", "ask"])
      expect(sites(next).map((row) => [row.host, row.access])).toEqual([
        ["a.example:8443", access],
        ["a.example", undefined],
      ])
      return next
    }, start as Rules)
    expect(Object.keys(end.browser_external).length).toBeLessThanOrEqual(Object.keys(own).length + 1)
  })

  test("a row says Blocked only where acting is refused as well", () => {
    const row = (acts: string) =>
      sites({
        browser_external: { "*": "ask", "https://a.example": "deny" },
        browser_interact: { "*": "ask", "https://a.example": acts },
      })[0]?.access
    expect([row("deny"), row("allow"), row("ask")]).toEqual(["blocked", undefined, undefined])
  })

  test("a rule for many sites is read as the engine reads it", () => {
    const list = { "*": "ask", "https://a.example": "deny", "https://*.example": "allow" }
    const rules = { browser_external: list, browser_interact: list }
    expect(sites(rules).find((site) => site.host === "a.example")?.access).toBe("use")
    const blocked = saved(rules, sitePatch(rules, "https://a.example", "blocked"))
    expect(says(blocked, "https://a.example")).toEqual(["deny", "deny"])
    expect(says(blocked, "https://b.example")).toEqual(["allow", "allow"])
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

  test("Read only for an imported site lets all of its addresses be read, and Read only for new sites none of them", () => {
    const own = Object.fromEntries(siteAddresses("a.example").map((key) => [key, "ask"]))
    const every = (value: "allow" | "deny") => Object.fromEntries(Object.keys(own).map((key) => [key, value]))
    const rules = { browser_external: { "*": "allow", ...own }, browser_interact: { "*": "allow", ...own } }
    expect(sitePatch(rules, "https://a.example", "read")["browser:read"]).toEqual({ "*": "deny", ...every("allow") })
    expect(sitePatch(rules, "https://a.example", "use")).not.toHaveProperty(["browser:read"])
    expect(newSitesPatch(rules, "read")["browser:read"]).toEqual({ "*": "allow", ...every("deny") })
    const read = { ...rules, "browser:read": { "*": "deny", ...every("allow") } }
    expect(sitePatch(read, "https://a.example", "blocked")["browser:read"]).toEqual(every("deny"))
    // An address of the site with a row of its own is not let be read by the site's choice.
    const beside = { ...rules, browser_interact: { ...rules.browser_interact, "https://b.a.example": "deny" } }
    const entries = Object.entries(sitePatch(beside, "https://a.example", "read")["browser:read"] ?? {})
    expect(entries.at(-1)).toEqual(["https://b.a.example", "deny"])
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
