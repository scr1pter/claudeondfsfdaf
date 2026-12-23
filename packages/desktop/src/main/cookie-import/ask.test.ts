import { afterAll, describe, expect, test } from "bun:test"
import { siteAddresses } from "../../../../app/src/features/browser-agent/import-signins"
import { allAsk, askPatch, setToAsk } from "./ask"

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
    asks: allAsk({ ...config, ...rest }, sites),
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
    expect(after({}, ["github.com"], { agent }).asks).toBe(false)
    expect(after({}, ["github.com"], { mode: agent }).asks).toBe(false)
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
  for (const pattern of ["https://*hub.com", "https://*.com", "*://*", "https://github.???"]) {
    const rules = Object.fromEntries(siteAddresses("github.com").map((address) => [address, "ask"]))
    const permission = { browser_external: { "*": "ask", ...rules, [pattern]: "allow" } }
    expect(allAsk({ permission }, ["github.com"])).toBe(false)
  }
  const denied = after({ browser_external: { "*": "allow", "https://*.com": "deny" } }, ["github.com"])
  expect(denied.permission.browser_external!["https://github.com"]).toBe("deny")
})

describe("through the engine", () => {
  const state: { config: Config; takes: boolean; asked: (string | null)[] } = { config: {}, takes: true, asked: [] }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      state.asked.push(`${request.method} ${new URL(request.url).pathname} ${request.headers.get("authorization")}`)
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
    expect(await setToAsk(engine(), ["github.com"])).toBe(true)
    const signed = `Basic ${btoa("vector:made-up")}`
    expect(state.asked).toEqual(["PATCH", "PATCH", "GET"].map((method) => `${method} /global/config ${signed}`))
  })

  test("says so when a rule stays loose, and stops when the change is refused", async () => {
    state.config = { agent: { helper: { permission: "allow" } } }
    expect(await setToAsk(engine(), ["github.com"])).toBe(false)
    state.takes = false
    expect(setToAsk(engine(), ["github.com"])).rejects.toThrow("did not take")
  })
})
