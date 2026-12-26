import { afterAll, describe, expect, test } from "bun:test"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { siteAddresses } from "../../../../app/src/features/browser-agent/import-signins"
import { allowedBy, askAdded, askPatch, joined, ofSites, setToAsk, takeBack, without } from "./ask"

type Config = Record<string, unknown>
const isRecord = (value: unknown): value is Config => !!value && typeof value === "object" && !Array.isArray(value)
// As the engine saves a change to its config file: a key that is there keeps its place, and a plain value makes room
// for a list.
const merged = (config: Config, change: Config): Config => ({
  ...config,
  ...Object.fromEntries(
    Object.entries(change).map(([key, value]) => [
      key,
      isRecord(value) && isRecord(config[key]) ? merged(config[key], value) : value,
    ]),
  ),
})
const after = (permission: Config, sites: string[], rest: Config = {}) => {
  const config = merged({ permission }, { permission: askPatch(permission, sites) })
  return {
    permission: config.permission as Record<string, Record<string, string>>,
    asks: allowedBy({ ...config, ...rest }, sites) === undefined,
  }
}

describe("setting a site to ask", () => {
  test("also when new sites are allowed", () => {
    const result = after({ browser_external: { "*": "allow" }, browser_interact: { "*": "allow" } }, ["github.com"])
    expect(result.asks).toBe(true)
    expect(result.permission.browser_external).toEqual({
      "*": "allow",
      ...Object.fromEntries(siteAddresses("github.com").map((address) => [address, "ask"])),
    })
    expect(result.permission.browser_interact).toEqual(result.permission.browser_external)
  })

  test("over a wildcard, a plain word and nothing at all, without changing other sites", () => {
    expect(after({ "*": "allow" }, ["github.com"])).toMatchObject({
      asks: true,
      permission: { browser_external: { "*": "allow" } },
    })
    expect(after({ browser_external: "allow", browser_interact: "deny" }, ["github.com"])).toMatchObject({
      asks: true,
      permission: {
        browser_external: { "*": "allow", "https://github.com": "ask" },
        browser_interact: { "*": "deny", "https://github.com": "deny" },
      },
    })
    expect(after({}, ["github.com"])).toMatchObject({ asks: true, permission: { browser_external: { "*": "ask" } } })
  })

  test("a site refused by a rule for the whole browser stays refused", () => {
    for (const rules of [
      { "browser_*": { "*": "allow", "https://bank.test": "deny" } },
      { "browser_*": { "https://bank.test": "deny" } },
      { "*": { "*": "ask", "https://bank.test": "deny", "src/*": "allow" } },
    ]) {
      const result = after(rules, ["github.com"])
      expect(result.asks).toBe(true)
      for (const own of [result.permission.browser_external!, result.permission.browser_interact!]) {
        const last = Object.entries(own).findLast(([pattern]) => Wildcard.match("https://bank.test", pattern))
        expect(last).toEqual(["https://bank.test", "deny"])
        // Rules that no address fits are not the browser's.
        expect(own).not.toHaveProperty(["src/*"])
      }
    }
  })

  test("a site or one address of it that was allowed asks again", () => {
    const result = after(
      {
        browser_external: { "*": "ask", "https://github.com": "allow", "https://gist.github.com": "allow" },
        browser_interact: { "*": "ask", "https://gist.github.com": "allow", "https://other.test": "allow" },
      },
      ["github.com"],
    )
    expect(result.asks).toBe(true)
    expect(result.permission.browser_external!["https://gist.github.com"]).toBe("ask")
    expect(result.permission.browser_interact!["https://other.test"]).toBe("allow")
  })

  test("what the person blocked stays blocked", () => {
    const result = after(
      {
        browser_external: { "*": "allow", "https://gist.github.com": "deny", "https://blocked.test": "deny" },
        browser_interact: { "*": "allow" },
      },
      ["github.com", "blocked.test"],
    )
    expect(result.asks).toBe(true)
    const rules = Object.entries(result.permission.browser_external!)
    const last = (address: string) =>
      rules.findLast(([pattern]) => new Bun.Glob(pattern.replaceAll("*", "**")).match(address) || pattern === address)
    expect(result.permission.browser_external!["https://blocked.test"]).toBe("deny")
    expect(last("https://gist.github.com")?.[1]).toBe("deny")
  })

  test("an agent with looser rules of its own is noticed", () => {
    const agent = { helper: { permission: { browser_interact: "allow" } } }
    expect(allowedBy({ permission: askPatch({}, ["github.com"]), agent }, ["github.com"])).toBe(
      "agent.helper.permission",
    )
    expect(allowedBy({ permission: askPatch({}, ["github.com"]), mode: agent }, ["github.com"])).toBe(
      "mode.helper.permission",
    )
    expect(after({}, ["github.com"], { agent: { helper: { permission: { browser_interact: "deny" } } } }).asks).toBe(
      true,
    )
  })
})

test("hundreds of sites, on top of hundreds, take no time to speak of", () => {
  const sites = Array.from({ length: 1000 }, (_, at) => `site${at}.test`)
  const started = performance.now()
  const first = after({ browser_external: "allow" }, sites)
  const second = after({ ...first.permission }, ["github.com", ...sites])
  expect(first.asks && second.asks).toBe(true)
  // Held against every rule for every site, this took minutes.
  expect(performance.now() - started).toBeLessThan(5_000)
})

test("rules that reach a site from outside its own name still count", () => {
  for (const pattern of ["https://*hub.com", "https://*.com", "*://*", "https://github.???", "https://docs.git*"]) {
    const rules = Object.fromEntries(siteAddresses("github.com").map((address) => [address, "ask"]))
    const permission = { browser_external: { "*": "ask", ...rules, [pattern]: "allow" } }
    expect(allowedBy({ permission }, ["github.com"])).toBe("permission")
  }
  const denied = after({ browser_external: { "*": "allow", "https://*.com": "deny" } }, ["github.com"])
  expect(denied.permission.browser_external!["https://github.com"]).toBe("deny")
})

describe("what the person refused for a part of the site", () => {
  // As the engine reads a list: the last rule that matches, and "ask" where none does.
  const says = (rules: Record<string, string>, address: string) =>
    Object.entries(rules).findLast(([pattern]) => Wildcard.match(address, pattern))?.[1] ?? "ask"

  test("stays refused, however it is written", () => {
    for (const [pattern, address] of [
      ["https://accounts.google.com", "https://accounts.google.com"],
      ["*://accounts.google.com", "https://accounts.google.com"],
      ["*accounts.google.com*", "https://accounts.google.com:8443"],
      ["https://accounts.google.com*", "https://accounts.google.com"],
      ["https://mail.google.*", "https://mail.google.com"],
      ["http*://mail.google.com", "http://mail.google.com"],
      ["https://*:8443", "https://mail.google.com:8443"],
      ["https://*", "https://mail.google.com:8443"],
    ] as const) {
      const rules = after({ browser_external: { "*": "ask", [pattern]: "deny" } }, ["google.com"]).permission
      expect([pattern, says(rules.browser_external!, address)]).toEqual([pattern, "deny"])
      expect(says(rules.browser_external!, "http://google.com")).toBe("ask")
    }
  })

  test("a site under a name that belongs to many keeps the refusal of the whole name", () => {
    const rules = { "*": "allow", "https://*.amazonaws.com": "deny" }
    const bucket = "https://bucket.s3.amazonaws.com"
    expect(
      says(after({ browser_external: rules }, ["bucket.s3.amazonaws.com"]).permission.browser_external!, bucket),
    ).toBe("deny")
    const own = { "*": "allow", [bucket]: "deny" }
    expect(says(after({ browser_external: own }, ["amazonaws.com"]).permission.browser_external!, bucket)).toBe("deny")
  })

  test("a list of the only sites allowed goes on allowing the others", () => {
    const rules = { "*": "deny", "https://github.com": "allow", "https://other.test": "allow" }
    const result = after({ browser_external: rules }, ["github.com"]).permission.browser_external!
    expect(says(result, "https://github.com")).toBe("ask")
    expect(says(result, "https://gist.github.com")).toBe("deny")
    expect(says(result, "https://other.test")).toBe("allow")
  })

  test("stays refused for each of several sites imported together", () => {
    for (const pattern of ["https://accounts.*", "*accounts*", "https://accounts.*.*"]) {
      const before = { "*": "ask", [pattern]: "deny" }
      const imported = ["github.com", "google.co.uk", "linear.app"]
      const rules = after({ browser_external: before }, imported).permission.browser_external!
      for (const site of imported)
        expect([pattern, says(rules, `https://${site}`), says(rules, `https://accounts.${site}`)]).toEqual([
          pattern,
          "ask",
          says(before, `https://accounts.${site}`),
        ])
    }
  })

  test("only what was allowed for an imported site changes, in any order of rules", () => {
    // The same made-up lists on every run.
    const state = { seed: 7 }
    const pick = <T>(list: readonly T[]) => {
      state.seed = (state.seed * 1103515245 + 12345) % 2147483648
      return list[Math.floor((state.seed / 2147483648) * list.length)]!
    }
    const sites = ["a.test", "b.a.test", "c.test"]
    const patterns = ["https://", "http://", "*://", "*https://", "http*://", "*"].flatMap((scheme) =>
      [...sites, "*.a.test", "*.b.a.test", "b.*", "*b.*", "*a.test", "?.a.test", "*", "*.test"].flatMap((host) =>
        ["", ":*", ":81", "*"].map((port) => scheme + host + port),
      ),
    )
    const addresses = ["https", "http"].flatMap((scheme) =>
      [...sites, "x.b.a.test", "b.c.test", "a.other"].flatMap((host) =>
        ["", ":81"].map((port) => `${scheme}://${host}${port}`),
      ),
    )
    for (let run = 0; run < 300; run++) {
      const before = Object.fromEntries(
        Array.from({ length: 1 + (run % 6) }, () => [pick(patterns), pick(["ask", "allow", "deny"])]),
      )
      const imported = pick([["a.test"], ["a.test", "c.test"], ["c.test", "b.a.test", "a.test"]])
      const result = after({ browser_external: before }, imported)
      const rules = result.permission.browser_external!
      const wrong = addresses.filter((address) => {
        const host = new URL(address).hostname
        const own = imported.some((site) => host === site || host.endsWith(`.${site}`))
        const was = says(before, address)
        return says(rules, address) !== (own && was === "allow" ? "ask" : was)
      })
      expect({ before, imported, wrong, asks: result.asks }).toEqual({ before, imported, wrong: [], asks: true })
      // Imported again, it stays as it is.
      const again = after({ browser_external: rules }, imported).permission.browser_external!
      expect(addresses.filter((address) => says(again, address) !== says(rules, address))).toEqual([])
      expect(Object.keys(again)).toEqual(Object.keys(rules))
    }
  })
})

describe("through the engine", () => {
  const state = { config: {} as Config, takes: true, asked: [] as string[], forgotten: undefined as unknown }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const route = new URL(request.url).pathname
      state.asked.push(`${request.method} ${route} ${request.headers.get("authorization")}`)
      if (route === "/global/config/forget") {
        state.forgotten = ((await request.json()) as Config).permission
        return Response.json(true)
      }
      if (request.method === "PATCH") {
        if (!state.takes) return Response.json({ message: "locked" }, { status: 403 })
        state.config = merged(state.config, (await request.json()) as Config)
      }
      return Response.json(state.config)
    },
  })
  afterAll(() => server.stop(true))
  const engine = () => ({ url: server.url.href, username: "vector", password: "made-up" })

  test("reads the rules, changes them and looks again", async () => {
    state.config = { permission: "allow" }
    const asks = siteAddresses("github.com")
    // Not the list's own start, which stands for other sites.
    const added = { "github.com": { browser_external: asks, browser_interact: asks } }
    expect(await setToAsk(engine(), ["github.com"])).toEqual({ added, allowedBy: undefined })
    const signed = `Basic ${btoa("vector:made-up")}`
    expect(state.asked).toEqual(["PATCH", "PATCH", "GET"].map((method) => `${method} /global/config ${signed}`))
  })

  test("other sites stay refused where the older tools refuse all", async () => {
    state.config = { tools: { "*": false } }
    await setToAsk(engine(), ["github.com"])
    expect(state.config.permission).toMatchObject({
      browser_external: { "*": "deny" },
      browser_interact: { "*": "deny" },
    })
  })

  test("says so when a rule stays loose, and stops when the change is refused", async () => {
    state.config = { agent: { helper: { permission: "allow" } } }
    expect(await setToAsk(engine(), ["github.com"])).toMatchObject({ allowedBy: "agent.helper.permission" })
    state.takes = false
    expect(setToAsk(engine(), ["github.com"])).rejects.toThrow("did not take")
  })

  test("gives back what was added, by site", async () => {
    const both = askAdded({}, ["github.com", "other.test"])
    const own = ofSites(both, (site) => site === "github.com")
    expect(own).toEqual(askAdded({}, ["github.com"]))
    expect(without(both, own)).toEqual(askAdded({}, ["other.test"]))
    expect(joined(without(both, own), own)).toEqual(both)
    expect(joined(both, own)).toEqual(both)
    await takeBack(engine(), own)
    expect(state.asked.at(-1)).toStartWith("POST /global/config/forget Basic ")
    const asks = Object.fromEntries(siteAddresses("github.com").map((address) => [address, "ask"]))
    expect(state.forgotten).toEqual({ browser_external: asks, browser_interact: asks })
  })
})

describe("what an import added", () => {
  const github = siteAddresses("github.com")

  test("is only what was not there, and what asks", () => {
    const rules = { "*": "allow", "https://github.com": "allow", "https://gist.github.com": "deny" }
    const wide = { "https://*.github.com": "ask" }
    const added = askAdded({ browser_external: rules, "browser_*": wide }, ["github.com"])["github.com"]!
    // The one the person had stays, though it asks now, and so does the refusal written again behind it.
    expect(added.browser_external).toEqual(github.filter((pattern) => pattern !== "https://github.com"))
    // What the new list took over from the rule for the whole browser is not the import's either.
    expect(added.browser_interact).not.toContain("https://*.github.com")
    expect(added.browser_interact).not.toContain("*")
  })

  test("is nothing the second time", () => {
    const { permission } = after({ browser_external: { "*": "allow" } }, ["github.com"])
    expect(askAdded(permission, ["github.com"])).toEqual({})
  })

  test("belongs to the site with the longest name", () => {
    const added = askAdded({}, ["amazonaws.com", "bucket.s3.amazonaws.com"])
    expect(added["bucket.s3.amazonaws.com"]!.browser_external).toEqual(siteAddresses("bucket.s3.amazonaws.com"))
    expect(added["amazonaws.com"]!.browser_external).toEqual(siteAddresses("amazonaws.com"))
  })

  test("of a thousand sites takes no time to speak of", () => {
    const sites = Array.from({ length: 1000 }, (_, at) => `site${at}.test`)
    const started = performance.now()
    const added = askAdded({}, sites)
    const others = ofSites(added, (site) => site !== "site7.test")
    expect(Object.keys(without(joined(added, added), others))).toEqual(["site7.test"])
    expect(performance.now() - started).toBeLessThan(1_000)
  })

  test("taken back, every address is treated as before, or more strictly", () => {
    const says = (rules: Record<string, string>, address: string) =>
      Object.entries(rules).findLast(([pattern]) => Wildcard.match(address, pattern))?.[1] ?? "ask"
    const strictness = ["allow", "ask", "deny"]
    for (const [pattern, action] of [
      ["https://*.github.com", "allow"],
      ["https://*", "deny"],
      ["*gist*", "deny"],
      ["https://github.com", "ask"],
    ] as const) {
      const before = { "*": "allow", [pattern]: action }
      const { permission } = after({ browser_external: before }, ["github.com"])
      const added = askAdded({ browser_external: before }, ["github.com"])["github.com"]?.browser_external ?? []
      const left = Object.fromEntries(
        Object.entries(permission.browser_external!).filter(([key, value]) => !added.includes(key) || value !== "ask"),
      )
      for (const address of ["https://github.com", "https://gist.github.com", "http://github.com:81", "https://a.test"])
        expect(strictness.indexOf(says(left, address))).toBeGreaterThanOrEqual(
          strictness.indexOf(says(before, address)),
        )
    }
  })
})
