// Settings › Browser: what the engine's permission config says about Vector's browser, and what a choice writes back.
// `browser` is the tool itself, `browser_external` opening a page of a site, `browser_interact` reading and acting on
// it. In one rule the last pattern that matches wins, so "*" (new sites) must stay before the sites.

export type SiteAccess = "use" | "read" | "blocked"
export type NewSites = "ask" | "allow" | "read" | "block"

type Action = "ask" | "allow" | "deny"
type Rule = Action | Record<string, Action> | undefined
export type BrowserRules = { browser?: unknown; browser_external?: unknown; browser_interact?: unknown }

// A rule the engine adds for an address the agent chose after reading the web; it is not a site anyone decided on.
const AFTER_WEB = "after-web:"

const rule = (value: unknown) => value as Rule
const of = (value: Rule, pattern: string) =>
  typeof value === "string" ? (pattern === "*" ? value : undefined) : value?.[pattern]
const fallback = (value: Rule) => of(value, "*") ?? "ask"

export const browserOn = (rules: BrowserRules) => of(rule(rules.browser), "*") !== "deny"

const NEW_SITES: Record<NewSites, [Action, Action]> = {
  ask: ["ask", "ask"],
  allow: ["allow", "allow"],
  read: ["allow", "deny"],
  block: ["deny", "deny"],
}

/** The choice for sites not in the list; undefined for a mix written by hand. */
export function newSites(rules: BrowserRules) {
  const external = fallback(rule(rules.browser_external))
  const interact = fallback(rule(rules.browser_interact))
  return (Object.keys(NEW_SITES) as NewSites[]).find(
    (key) => NEW_SITES[key][0] === external && NEW_SITES[key][1] === interact,
  )
}

/**
 * False for a hand-written rule that lists sites without "*": a "*" added now would come after them and win over every
 * one, so New sites cannot be changed from here.
 */
export function newSitesWritable(rules: BrowserRules) {
  return [rules.browser_external, rules.browser_interact].every((value) => {
    const current = rule(value)
    return typeof current !== "object" || "*" in current || Object.keys(current).length === 0
  })
}

export function newSitesPatch(rules: BrowserRules, choice: NewSites) {
  const patch = (value: unknown, action: Action) => (typeof rule(value) === "string" ? action : { "*": action })
  return {
    browser_external: patch(rules.browser_external, NEW_SITES[choice][0]),
    browser_interact: patch(rules.browser_interact, NEW_SITES[choice][1]),
  }
}

const isLocal = (url: URL) =>
  ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) || url.hostname.endsWith(".localhost")

export type Site = {
  /** The pattern in the config: an origin such as https://example.com. */
  key: string
  host: string
  /** This computer's own addresses never ask, whatever the config says. */
  local: boolean
  /** Undefined for a mix written by hand ("ask" for one of the two). */
  access: SiteAccess | undefined
}

/** The sites the config decides on. One set to "ask" for both is what Remove leaves: it is not listed. */
export function sites(rules: BrowserRules): Site[] {
  const external = rule(rules.browser_external)
  const interact = rule(rules.browser_interact)
  const keys = [external, interact].flatMap((value) => (typeof value === "object" ? Object.keys(value) : []))
  return [...new Set(keys)]
    .filter((key) => key !== "*" && !key.startsWith(AFTER_WEB))
    .filter((key) => (of(external, key) ?? "ask") !== "ask" || (of(interact, key) ?? "ask") !== "ask")
    .map((key) => {
      const opens = of(external, key) ?? fallback(external)
      const acts = of(interact, key) ?? fallback(interact)
      const url = URL.canParse(key) ? new URL(key) : undefined
      return {
        key,
        host: url?.host || key,
        local: !!url && isLocal(url),
        access:
          opens === "deny" ? "blocked" : opens !== "allow" ? undefined : acts === "allow" ? "use" : acts === "deny" ? "read" : undefined,
      }
    })
}

/** False when a rule is one word for every site: there is no list to write a site into. */
export const sitesWritable = (rules: BrowserRules) =>
  [rules.browser_external, rules.browser_interact].every((value) => typeof value !== "string")

const SITE: Record<SiteAccess | "removed", [Action, Action]> = {
  use: ["allow", "allow"],
  read: ["allow", "deny"],
  blocked: ["deny", "deny"],
  removed: ["ask", "ask"],
}

/** A new rule starts with "*", so the choice for new sites stays before the sites when it is changed later. */
export function sitePatch(rules: BrowserRules, key: string, access: SiteAccess | "removed") {
  const patch = (value: unknown, action: Action): Record<string, Action> =>
    rule(value) === undefined ? { "*": "ask", [key]: action } : { [key]: action }
  return {
    browser_external: patch(rules.browser_external, SITE[access][0]),
    browser_interact: patch(rules.browser_interact, SITE[access][1]),
  }
}
