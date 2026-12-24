// Settings › Browser: what the engine's permission config says about Vector's browser, and what a choice writes back.
// `browser` is the tool itself, `browser_external` opening a page of a site, `browser_interact` reading and acting on
// it. As in the engine, the rules are read in the file's order, a wildcard permission such as "*" included, and the
// last one that matches wins; so nothing here may write a rule that lands after, and undoes, one the user made.
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"

export type SiteAccess = "use" | "read" | "blocked"
export type NewSites = "ask" | "allow" | "read" | "block"

type Action = "ask" | "allow" | "deny"
type Permission = "browser" | "browser_external" | "browser_interact" | "browser:read"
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

/** What the engine does for one site, or for a site no rule names ("*"). */
const effective = (rules: BrowserRules, permission: Permission, site: string) =>
  entries(rules, permission).findLast((entry) => entry.pattern === "*" || entry.pattern === site)?.action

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
    ...(choice === "read" || rules["browser:read"] !== undefined ? { "browser:read": readRules(rules, choice) } : {}),
  }
}

// "Read only" refuses acting on a site, which covers reading it too; `browser:read` is what lets the engine read it
// anyway (tool/browser.ts). Written only by that choice, so a config without it stays as strict as it was. The choice
// is for sites not in the list: a listed site that nothing lets be read keeps it that way.
function readRules(rules: BrowserRules, choice: NewSites): Record<string, Action> {
  if (choice !== "read") return { "*": "deny" }
  const listed = sites(rules).filter(
    (site) => action({ "browser:read": rules["browser:read"] }, "browser:read", site.key) !== "allow",
  )
  return { "*": "allow", ...Object.fromEntries(listed.map((site) => [site.key, "deny" as const])) }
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

/**
 * The sites the config decides on. While new sites are asked about, a site set to "ask" for both is what Remove
 * leaves: it behaves as any new one and is not listed. Otherwise it is an exception, and is listed.
 */
export function sites(rules: BrowserRules): Site[] {
  const named = (["browser_external", "browser_interact"] as const).flatMap((permission) => {
    const value = rules[permission]
    return typeof value === "object" && value ? Object.keys(value) : []
  })
  return (
    [...new Set(named)]
      // A rule the engine adds for an address the agent chose after reading the web is not a site anyone decided on.
      .filter((key) => key !== "*" && !key.startsWith(PermissionPolicy.AFTER_WEB))
      .map((key) => {
        const opens = action(rules, "browser_external", key)
        const acts = action(rules, "browser_interact", key)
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
      .filter((site) => !site.asks || newSites(rules) !== "ask")
      .map(({ asks: _, ...site }) => site)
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
  const patch = (permission: Permission, value: Action): Record<string, Action> =>
    rules[permission] === undefined ? { "*": action(rules, permission, "*"), [key]: value } : { [key]: value }
  const read: Action = access === "read" ? "allow" : "deny"
  return {
    browser_external: patch("browser_external", SITE[access][0]),
    browser_interact: patch("browser_interact", SITE[access][1]),
    ...(access === "read" || rules["browser:read"] !== undefined
      ? {
          "browser:read": rules["browser:read"] === undefined ? { "*": "deny" as const, [key]: read } : { [key]: read },
        }
      : {}),
  }
}

/**
 * Where a repository's dev server was started from here: the Browser pane remembers it by the folder its task runs in,
 * which is an agent's own workspace rather than the repository.
 */
export const startedUnder = (
  directories: (string | undefined)[],
  script: string,
  terminal: (key: string) => string | undefined,
) =>
  directories.flatMap((directory) => {
    const key = `${directory}\n${script}`
    const id = directory ? terminal(key) : undefined
    return directory && id ? [{ directory, key, terminal: id }] : []
  })[0]
