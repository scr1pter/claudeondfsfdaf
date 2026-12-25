import { expect, test } from "bun:test"
import { ConfigCompanyRules } from "../../src/config/company-rules"

const sites = (name: string, count: number, action: "allow" | "deny") =>
  Object.fromEntries(
    Array.from({ length: count }, (_, at) => `${name}${at}.example`).flatMap((host) =>
      ["", "*."].flatMap((sub) => ["", ":*", "/*"].map((end) => [`https://${sub}${host}${end}`, action] as const)),
    ),
  )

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
