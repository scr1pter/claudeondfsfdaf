import { describe, expect, test } from "bun:test"
import type { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { ConfigCompanyRules } from "../../src/config/company-rules"

type Rules = ConfigPermissionV1.Info

const TOOLS = ["*", "bash", "edit", "mcp_*", "mcp_a", "*_a", "webfetch"]
const PATTERNS = ["*", "git *", "git push *", "* origin", "rm *", "ls", "*.env", "src/*"]
const ACTIONS = ["allow", "ask", "deny"] as const
const ASKED = ["bash", "edit", "mcp_a", "mcp_b", "x_a", "webfetch", "other"].flatMap((tool) =>
  ["git push origin", "git status", "rm x", "ls", "a.env", "src/a.env", "zzz"].map((text) => ({ tool, text })),
)

// The same sets on every run.
function sets(count: number) {
  const state = { seed: 7 }
  const below = (limit: number) => {
    state.seed = (state.seed + 0x6d2b79f5) | 0
    const first = Math.imul(state.seed ^ (state.seed >>> 15), 1 | state.seed)
    const next = (first + Math.imul(first ^ (first >>> 7), 61 | first)) ^ first
    return ((next ^ (next >>> 14)) >>> 0) % limit
  }
  const pick = <T>(list: readonly T[]) => list[below(list.length)]!
  const some = <T>(make: () => T) => Array.from({ length: 1 + below(4) }, make)
  const rules = (): Rules =>
    Object.fromEntries(
      some(() => {
        const tool = pick(TOOLS)
        // It takes one word only.
        if (tool === "webfetch" || below(2)) return [tool, pick(ACTIONS)]
        return [tool, Object.fromEntries(some(() => [pick(PATTERNS), pick(ACTIONS)]))]
      }),
    )
  return Array.from({ length: count }, () => ({ own: rules(), company: rules() }))
}

type Asked = (typeof ASKED)[number]

const fits = (rules: Rules, asked: Asked) =>
  Object.entries(rules)
    .flatMap(([tool, rule]) =>
      Object.entries(typeof rule === "string" ? { "*": rule } : rule).map(([pattern, action]) => ({
        tool,
        pattern,
        action,
      })),
    )
    .filter((rule) => Wildcard.match(asked.tool, rule.tool) && Wildcard.match(asked.text, rule.pattern))

// The last rule that fits counts.
const says = (rules: Rules, asked: Asked) => fits(rules, asked).at(-1)?.action

// A question of the others' stays where the company allows only what they name before it themselves.
function wants(own: Rules, company: Rules, asked: Asked) {
  const [theirs, named] = [fits(own, asked), fits(company, asked).at(-1)]
  const last = theirs.at(-1)?.action
  if (last === "deny" || !named) return last
  const before = theirs.slice(0, -1).some((rule) => rule.tool === named.tool && rule.pattern === named.pattern)
  return last === "ask" && named.action === "allow" && before ? "ask" : named.action
}

// Whether the company refuses this for a tool before its rule for more tools, which leaves it refused.
const refuses = (company: Rules, asked: Asked) =>
  fits(company, asked).some(
    (rule, at, all) =>
      rule.action === "deny" &&
      all.slice(at + 1).some((later) => later.tool !== rule.tool && Wildcard.covers(later.tool, rule.tool)),
  )

const sites = (name: string, count: number, action: "allow" | "ask" | "deny") =>
  Object.fromEntries(
    Array.from({ length: count }, (_, at) => `${name}${at}.example`).flatMap((host) =>
      ["", "*."].flatMap((sub) => ["", ":*", "/*"].map((end) => [`https://${sub}${host}${end}`, action] as const)),
    ),
  )

describe("a company's rules over the others", () => {
  test("its answer counts for what it names, what the others refuse stays refused, and all else is theirs", () => {
    const wrong = sets(4_000).flatMap(({ own, company }) => {
      const all = ConfigCompanyRules.over(own, company)
      return ASKED.flatMap((asked) => {
        const [wanted, found] = [wants(own, company, asked), says(all, asked)]
        if (found === wanted || (found === "deny" && refuses(company, asked))) return []
        // One word cannot always say it: then it is the stricter one, or the company's refusal holds without it.
        const word = found === "deny" || (found === "ask" && wanted !== "deny") || says(company, asked) === "deny"
        return asked.tool === "webfetch" && word ? [] : [{ own, company, ...asked, wanted, found }]
      })
    })
    expect(wrong.slice(0, 3)).toEqual([])
  })

  test("a later file of its own has the say on what both name", () => {
    const wrong = sets(4_000).flatMap(({ own, company }) => {
      const all = ConfigCompanyRules.later(own, company)
      return ASKED.flatMap((asked) => {
        const [wanted, found] = [says(company, asked) ?? says(own, asked), says(all, asked)]
        return asked.tool === "webfetch" || found === wanted ? [] : [{ own, company, ...asked, wanted, found }]
      })
    })
    expect(wrong.slice(0, 3)).toEqual([])
  })

  test("what an owner refuses holds behind a rule for one agent, and all else is answered as before", () => {
    const wrong = sets(400).flatMap(({ own, company: owner }, at, all) => {
      const every = ConfigCompanyRules.later(own, owner)
      const agent = all[(at + 1) % all.length]!.own
      const held = [
        ConfigCompanyRules.held([every, {}], [{ rules: [owner] }]),
        ConfigCompanyRules.held([every, agent, {}], [{ rules: [owner] }], agent),
      ]
      return ASKED.flatMap((asked) => {
        const last = (rules: Rules[]) => rules.flatMap((item) => fits(item, asked)).at(-1)?.action
        const [wanted, found] = [
          says(owner, asked) === "deny" ? "deny" : last([every, agent]),
          last([every, agent, ...held]),
        ]
        return found === wanted ? [] : [{ every, agent, owner, ...asked, wanted, found }]
      })
    })
    expect(wrong.slice(0, 3)).toEqual([])
  })

  test("only the tools an owner refuses something of are said again", () => {
    const tools = Object.fromEntries(
      Array.from({ length: 250 }, (_, index) => [`mcp_server_tool${index}`, index % 3 ? "allow" : "deny"] as const),
    )
    const rules = { "*": "allow", bash: { "*": "ask", "git *": "allow" }, ...tools } as const
    const owner = { rules: [{ bash: { "git push *": "deny" }, webfetch: "allow" }] } as const
    expect(ConfigCompanyRules.held([rules, {}], [{ rules: [...owner.rules] }])).toEqual({
      bash: { "git push *": "deny" },
    })
    const agent = { edit: "deny", bash: "allow" } as const
    expect(ConfigCompanyRules.held([rules, agent, {}], [{ rules: [{ "*": "deny" }] }], agent)).toEqual({
      edit: "deny",
      bash: "deny",
    })
  })

  test("a rule for one tool says nothing about the others", () => {
    expect(ConfigCompanyRules.over({ "*": "allow" }, { "*": { "*.env": "ask" }, read: "deny" })).toEqual({
      "*": { "*": "allow", "*.env": "ask" },
      read: "deny",
    })
    const one = ConfigCompanyRules.over({ "mcp_*": "allow" }, { mcp_a: "ask", "mcp_*": { ls: "deny" } })
    expect([says(one, { tool: "mcp_b", text: "zzz" }), says(one, { tool: "mcp_a", text: "zzz" })]).toEqual([
      "allow",
      "ask",
    ])
  })

  test("a word for a whole tool holds over the patterns the person has for it", () => {
    expect(ConfigCompanyRules.over({ bash: { "*": "deny", "git *": "ask" } }, { bash: "deny" })).toEqual({
      bash: "deny",
    })
  })

  test("a tool that takes one word keeps one", () => {
    const over = (own: Rules, company: Rules) => ConfigCompanyRules.over(own, company).webfetch
    expect(over({ "*": "ask", webfetch: "allow" }, { "*": { "*.internal*": "deny" } })).toBe("allow")
    expect(over({ "*": "allow", webfetch: "allow" }, { "*": { "*.internal*": "ask" } })).toBeUndefined()
    expect(over({ webfetch: "allow" }, { "*": { "*.internal*": "ask" } })).toBe("allow")
    expect(over({ "*": "ask", webfetch: "allow" }, { "*": { "*.internal*": "ask" } })).toBe("ask")
  })

  test("a list of a thousand sites goes over two hundred of the person's without a wait", () => {
    const own = { "*": "ask", ...sites("no", 100, "deny"), ...sites("yes", 100, "allow") } as const
    const rules = ConfigCompanyRules.over(
      { browser_external: own },
      { browser_external: { "*": "deny", ...sites("site", 1000, "allow") } },
    )
    expect(
      ["https://site999.example/a", "https://no7.example/a", "https://yes7.example/a"].map((text) =>
        says(rules, { tool: "browser_external", text }),
      ),
    ).toEqual(["allow", "deny", "deny"])
    expect(Object.keys(rules.browser_external!).length).toBeLessThan(8000)
  })

  // On Windows capitals make no difference to any rule.
  test("in a long list a rule in other capitals says nothing about a site", () => {
    const all = ConfigCompanyRules.over(
      { browser_external: { "https://*": "deny", "https://*.own.example/*": "allow" } },
      { browser_external: { "https://*": "ask", ...sites("site", 60, "allow"), "HTTPS://*": "allow" } },
    )
    expect(says(all, { tool: "browser_external", text: "https://a.own.example/b" })).toBe(
      process.platform === "win32" ? "allow" : "ask",
    )
  })

  test("rules one side says nothing about stay as they are", () => {
    const rules = { "*": "allow", bash: { "rm *": "deny", "git *": "allow" }, edit: "ask" } as const
    expect(JSON.stringify(ConfigCompanyRules.over(rules, {}))).toBe(JSON.stringify(rules))
    expect(JSON.stringify(ConfigCompanyRules.over({}, rules))).toBe(JSON.stringify(rules))
    expect(JSON.stringify(ConfigCompanyRules.over(rules, { task: "deny" }))).toBe(
      JSON.stringify({ ...rules, task: "deny" }),
    )
  })
})
