// Settings › Browser: what the engine's permission config says about Vector's browser, and what a choice writes back.
// `browser` is the tool itself, `browser_external` opening a page of a site, `browser_interact` reading and acting on
// it. As in the engine, the rules are read in the file's order, a wildcard permission such as "*" included, and the
// last one that matches wins; so nothing here may write a rule that lands after, and undoes, one the user made.
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { siteAddresses } from "@/features/browser-agent/import-signins"

export type SiteAccess = "use" | "read" | "blocked"
export type NewSites = "ask" | "allow" | "read" | "block"

type Action = "ask" | "allow" | "deny"
type Permission = "browser" | "browser_external" | "browser_interact"
/** The config's `permission`, in the file's order. */
export type BrowserRules = Record<string, unknown>

type Entry = { pattern: string; action: Action }

const matches = (key: string, permission: string) =>
  new RegExp(
    `^${key
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
  ).test(permission)

const entries = (rules: BrowserRules, permission: Permission): Entry[] =>
  Object.entries(rules)
    .filter(([key]) => matches(key, permission))
    .flatMap(([, value]) => {
      if (typeof value === "string") return [{ pattern: "*", action: value as Action }]
      return Object.entries((value ?? {}) as Record<string, Action>).map(([pattern, action]) => ({ pattern, action }))
    })

/** What the engine does for one site, or for a site no rule names ("*"). Read once for a list of sites. */
function reader(rules: BrowserRules, permission: Permission) {
  const all = entries(rules, permission)
  const star = all.findLastIndex((entry) => entry.pattern === "*")
  const last = new Map(all.map((entry, at) => [entry.pattern, { at, action: entry.action }]))
  return (site: string) => {
    const own = last.get(site)
    return own && own.at > star ? own.action : all[star]?.action
  }
}

const effective = (rules: BrowserRules, permission: Permission, site: string) => reader(rules, permission)(site)

const action = (rules: BrowserRules, permission: Permission, site: string) =>
  effective(rules, permission, site) ?? "ask"

/**
 * Whether a change to this permission would take effect and undo nothing: no wildcard permission stands after its own
 * key, and its own list, if it has one, starts with "*" (a "*" after the sites wins over them).
 */
function writable(rules: BrowserRules, permission: Permission) {
  const keys = Object.keys(rules)
  const own = keys.indexOf(permission)
  if (own < 0) return true
  if (keys.slice(own + 1).some((key) => matches(key, permission))) return false
  const value = rules[permission]
  if (typeof value !== "object" || !value) return true
  const patterns = Object.keys(value)
  return patterns.length === 0 || patterns[0] === "*"
}

export const browserOn = (rules: BrowserRules) => effective(rules, "browser", "*") !== "deny"
export const browserWritable = (rules: BrowserRules) => writable(rules, "browser")

const NEW_SITES: Record<NewSites, [Action, Action]> = {
  ask: ["ask", "ask"],
  allow: ["allow", "allow"],
  read: ["allow", "deny"],
  block: ["deny", "deny"],
}

/** The choice for sites not in the list; undefined for a mix written by hand. */
export function newSites(rules: BrowserRules) {
  const external = action(rules, "browser_external", "*")
  const interact = action(rules, "browser_interact", "*")
  return (Object.keys(NEW_SITES) as NewSites[]).find(
    (key) => NEW_SITES[key][0] === external && NEW_SITES[key][1] === interact,
  )
}

export const sitesWritable = (rules: BrowserRules) =>
  [rules.browser_external, rules.browser_interact].every((value) => typeof value !== "string") &&
  writable(rules, "browser_external") &&
  writable(rules, "browser_interact")

export const newSitesWritable = (rules: BrowserRules) =>
  writable(rules, "browser_external") && writable(rules, "browser_interact")

export function newSitesPatch(rules: BrowserRules, choice: NewSites) {
  const patch = (permission: Permission, value: Action) =>
    typeof rules[permission] === "string" ? value : { "*": value }
  return {
    browser_external: patch("browser_external", NEW_SITES[choice][0]),
    browser_interact: patch("browser_interact", NEW_SITES[choice][1]),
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
  /** Undefined for a mix written by hand ("ask" for one of the two), and for a site that asks. */
  access: SiteAccess | undefined
  /** Vector asks before it opens the site and before it acts on it, as for an imported sign-in. */
  asks: boolean
}

/**
 * The rules a site got when its sign-in was imported stand for one site: they show, and change, as one. So does the
 * second rule an import leaves for an address that was blocked before (cookie-import/ask.ts), which holds the block.
 */
const together = (keys: ReadonlySet<string>, key: string) => {
  const all = key.startsWith("https://") ? siteAddresses(key.slice("https://".length)) : []
  return [...(all.length > 0 && all.every((item) => keys.has(item)) ? all : [key]), `*${key}`].filter(
    (item) => item === key || keys.has(item),
  )
}

const patterns = (rules: BrowserRules) =>
  new Set(
    (["browser_external", "browser_interact"] as const).flatMap((permission) => {
      const value = rules[permission]
      return typeof value === "object" && value ? Object.keys(value) : []
    }),
  )

/**
 * The sites the config decides on. While new sites are asked about, a site set to "ask" for both is what Remove
 * leaves: it behaves as any new one and is not listed. Otherwise it is an exception, and is listed.
 */
export function sites(rules: BrowserRules): Site[] {
  const named = patterns(rules)
  const grouped = new Set([...named].flatMap((key) => together(named, key).slice(1)))
  const asked = newSites(rules) === "ask"
  const external = reader(rules, "browser_external")
  const interact = reader(rules, "browser_interact")
  // Undefined when a site's own rules do not agree.
  const agreed = (read: typeof external, keys: readonly string[]) => {
    const said = new Set(keys.map((key) => read(key) ?? "ask"))
    return said.size === 1 ? [...said][0] : undefined
  }
  return (
    [...named]
      // A rule the engine adds for an address the agent chose after reading the web is not a site anyone decided on.
      .filter((key) => key !== "*" && !grouped.has(key) && !key.startsWith(PermissionPolicy.AFTER_WEB))
      .map((key) => {
        const keys = together(named, key)
        const opens = agreed(external, keys)
        const acts = agreed(interact, keys)
        const url = URL.canParse(key) ? new URL(key) : undefined
        const access: SiteAccess | undefined =
          opens === "deny"
            ? "blocked"
            : opens !== "allow"
              ? undefined
              : acts === "allow"
                ? "use"
                : acts === "deny"
                  ? "read"
                  : undefined
        return {
          key,
          host: url?.host || key,
          local: !!url && isLocal(url),
          access,
          asks: opens === "ask" && acts === "ask",
        }
      })
      .filter((site) => !site.asks || !asked)
  )
}

/** Remove makes a site ask again, which says what it means only while new sites are asked about too. */
export const removable = (rules: BrowserRules) => sitesWritable(rules) && newSites(rules) === "ask"

const SITE: Record<SiteAccess | "removed", [Action, Action]> = {
  use: ["allow", "allow"],
  read: ["allow", "deny"],
  blocked: ["deny", "deny"],
  removed: ["ask", "ask"],
}

/**
 * A new list starts with "*" holding what happens today, so writing a site changes no other one and New sites can be
 * changed later.
 */
export function sitePatch(rules: BrowserRules, key: string, access: SiteAccess | "removed") {
  // The row of an imported site stands for its subdomains too.
  const keys = together(patterns(rules), key)
  const patch = (permission: Permission, value: Action): Record<string, Action> => ({
    ...(rules[permission] === undefined ? { "*": action(rules, permission, "*") } : {}),
    ...Object.fromEntries(keys.map((item) => [item, value])),
  })
  return {
    browser_external: patch("browser_external", SITE[access][0]),
    browser_interact: patch("browser_interact", SITE[access][1]),
  }
}
