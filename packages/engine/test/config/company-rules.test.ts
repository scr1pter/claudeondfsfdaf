import { describe, expect, test } from "bun:test"
import type { ConfigPermissionV1 } from "@vectordevai/core/v1/config/permission"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { ConfigCompanyRules } from "@/config/company-rules"

type Rules = ConfigPermissionV1.Info

const TOOLS = ["*", "bash", "edit", "mcp_*", "mcp_a"]
const PATTERNS = ["*", "git *", "git push *", "rm *", "ls", "*.env", "src/*"]
const ACTIONS = ["allow", "ask", "deny"] as const
const ASKED = ["bash", "edit", "mcp_a", "mcp_b", "other"].flatMap((tool) =>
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
      some(() => [
        pick(TOOLS),
        below(2) ? pick(ACTIONS) : Object.fromEntries(some(() => [pick(PATTERNS), pick(ACTIONS)])),
      ]),
    )
  return Array.from({ length: count }, () => ({ own: rules(), company: rules() }))
}

// The last rule that fits counts.
const says = (rules: Rules, asked: (typeof ASKED)[number]) =>
  Object.entries(rules)
    .flatMap(([tool, rule]) =>
      Object.entries(typeof rule === "string" ? { "*": rule } : rule).map(([pattern, action]) => ({
        tool,
        pattern,
        action,
      })),
    )
    .findLast((rule) => Wildcard.match(asked.tool, rule.tool) && Wildcard.match(asked.text, rule.pattern))?.action

const sites = (name: string, count: number, action: "allow" | "deny") =>
  Object.fromEntries(
    Array.from({ length: count }, (_, at) => `${name}${at}.example`).flatMap((host) =>
      ["", "*."].flatMap((sub) => ["", ":*", "/*"].map((end) => [`https://${sub}${host}${end}`, action] as const)),
    ),
  )

describe("a company's rules over the others", () => {
  test("a word for a whole tool holds over the patterns the person has for it", () => {
    const rules = ConfigCompanyRules.over({ read: { "*": "deny", "src/*": "ask" } }, { read: "deny" })
    expect(says(rules, { tool: "read", text: "src/a.ts" })).toBe("deny")
    expect(says(rules, { tool: "read", text: "a.ts" })).toBe("deny")
  })

  test("what the company refuses or asks about is never looser, whatever the person's rules are", () => {
    const looser = sets(2_000).flatMap(({ own, company }) => {
      const all = ConfigCompanyRules.over(own, company)
      return ASKED.flatMap((asked) => {
        const [wanted, found] = [says(company, asked), says(all, asked)]
        const holds = wanted === "deny" ? found === "deny" : wanted !== "ask" || found === "ask" || found === "deny"
        return holds ? [] : [{ own, company, ...asked, wanted, found }]
      })
    })
    expect(looser.slice(0, 3)).toEqual([])
  })

  test("a company's list of a thousand sites goes over two hundred the person refuses without a wait", () => {
    const rules = ConfigCompanyRules.over(
      { browser_external: { "*": "ask", ...sites("own", 200, "deny") } },
      { browser_external: { "*": "deny", ...sites("site", 1000, "allow") } },
    )
    expect(rules.browser_external).toMatchObject({
      "*": "deny",
      "https://own7.example/*": "deny",
      "https://site999.example/*": "allow",
    })
    expect(Object.keys(rules.browser_external!)).toHaveLength(7201)
  })

  test("rules a company says nothing about stay as they are", () => {
    const rules = { "*": "allow", bash: { "rm *": "deny", "git *": "allow" }, edit: "ask" } as const
    expect(JSON.stringify(ConfigCompanyRules.over(rules, {}))).toBe(JSON.stringify(rules))
    expect(JSON.stringify(ConfigCompanyRules.over({}, rules))).toBe(JSON.stringify(rules))
  })
})
