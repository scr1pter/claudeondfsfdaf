// Settings › Browser: what the engine's permission config says about Vector's browser, and what a choice writes back.
// `browser` is the tool itself, `browser_external` opening a page of a site, `browser_interact` reading and acting on
// it. As in the engine, the rules are read in the file's order, a wildcard permission such as "*" included, and the
// last one that matches wins; so nothing here may write a rule that lands after, and undoes, one the user made.
import { SiteRules } from "@vectordevai/core/permission/site-rules"
import { Wildcard } from "@vectordevai/core/util/wildcard"
import { PermissionPolicy } from "@vectordevai/schema/permission-policy"
import { siteAddresses } from "@/features/browser-agent/import-signins"

export type SiteAccess = "use" | "read" | "blocked"
export type NewSites = "ask" | "allow" | "read" | "block"

type Action = "ask" | "allow" | "deny"
type Permission = "browser" | "browser_external" | "browser_interact" | "browser:read"
/** The config's `permission`, in the file's order. */
export type BrowserRules = Record<string, unknown>

/** What the engine does for one site, or for a site no rule names ("*"). Read once for a list of sites. */
const reader = (rules: BrowserRules, permission: Permission) => SiteRules.read([rules], permission).decided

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
  if (keys.slice(own + 1).some((key) => Wildcard.match(permission, key))) return false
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

// A site no rule names has one of these addresses.
const ANY = ["https://*", "http://*"]
/** Whether a rule is one for new sites: "*", or one for every https or http address. */
const wide = (pattern: string) => ANY.some((any) => Wildcard.covers(pattern, any))

/** The choice for sites not in the list; undefined for a mix written by hand. */
export function newSites(rules: BrowserRules) {
  const says = (permission: Permission, value: Action) => ANY.every((any) => action(rules, permission, any) === value)
  return (Object.keys(NEW_SITES) as NewSites[]).find(
    (key) => says("browser_external", NEW_SITES[key][0]) && says("browser_interact", NEW_SITES[key][1]),
  )
}

export const sitesWritable = (rules: BrowserRules) =>
  [rules.browser_external, rules.browser_interact].every((value) => typeof value !== "string") &&
  writable(rules, "browser_external") &&
  writable(rules, "browser_interact")

// A rule for new sites that stands after a single site has the say over that one as well.
export const newSitesWritable = (rules: BrowserRules) =>
  (["browser_external", "browser_interact"] as const).every((permission) => {
    const listed = own(rules, permission)
    const last = listed.findLastIndex(wide)
    return writable(rules, permission) && listed.slice(0, Math.max(last, 0)).every(wide)
  })

const own = (rules: BrowserRules, permission: Permission) => {
  const value = rules[permission]
  return typeof value === "object" && value ? Object.keys(value) : []
}

export function newSitesPatch(rules: BrowserRules, choice: NewSites) {
  const patch = (permission: Permission, value: Action): Action | Record<string, Action> => {
    if (typeof rules[permission] === "string") return value
    // The choice has to win over a rule for all addresses, such as "https://*", in the list or under a wildcard
    // permission, and over a looser one for some of any site.
    const kept = SiteRules.begin(rules, permission).start.filter(
      ([pattern, action]) => !wide(pattern) && (SiteRules.namedHost(pattern) || SiteRules.stricter(action, value)),
    )
    return Object.fromEntries([
      ["*", value],
      ...own(rules, permission)
        .filter(wide)
        .map((pattern) => [pattern, value]),
      ...kept,
    ])
  }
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
  return { "*": "allow", ...Object.fromEntries(unread(rules).map((key) => [key, "deny" as const])) }
}

/** The addresses of listed sites that nothing lets be read. */
const unread = (rules: BrowserRules) => {
  const named = patterns(rules)
  const read = reader({ "browser:read": rules["browser:read"] ?? {} }, "browser:read")
  return sites(rules)
    .flatMap((site) => addresses(named, site.key))
    .filter((key) => read(key) !== "allow")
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
 * second place in the list that a rule gets, under a "*" more, where it has to win over a later one.
 */
const together = (keys: ReadonlySet<string>, key: string) => {
  const all = key.startsWith("https://") ? siteAddresses(key.slice("https://".length)) : []
  const again = (item: string): string[] => (keys.has(item) ? [item, ...again(`*${item}`)] : [])
  return [
    key,
    ...again(`*${key}`),
    ...(all.length > 0 && all.every((item) => keys.has(item)) ? all : []).filter((item) => item !== key).flatMap(again),
  ]
}

// Without those second places, which say nothing of their own.
const addresses = (keys: ReadonlySet<string>, key: string) =>
  together(keys, key).filter((item) => !item.startsWith("*") || !keys.has(item.slice(1)))

const patterns = (rules: BrowserRules) =>
  new Set((["browser_external", "browser_interact"] as const).flatMap((permission) => own(rules, permission)))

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
        const keys = addresses(named, key)
        const opens = agreed(external, keys)
        const acts = agreed(interact, keys)
        const url = URL.canParse(key) ? new URL(key) : undefined
        const access: SiteAccess | undefined =
          opens === "deny" && acts === "deny"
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
 * changed later. The choice holds whatever the rules after it say, and what other rows say of the site's own addresses
 * goes on holding.
 */
export function sitePatch(rules: BrowserRules, key: string, access: SiteAccess | "removed") {
  // The row of an imported site stands for its subdomains too.
  const named = patterns(rules)
  const host = SiteRules.namedHost(key)?.host
  const patch = (permission: Permission, value: Action): Record<string, Action> => {
    const own = SiteRules.begin(rules, permission)
    return Object.fromEntries([...own.start, ...SiteRules.choose(own.rules, host, together(named, key), value)])
  }
  const read = rules["browser:read"]
  const keys = addresses(named, key)
  // A listed address of the site that nothing lets be read keeps it that way: it comes after what the site gets.
  const others =
    access === "read"
      ? unread(rules).filter((item) => !keys.includes(item) && keys.some((own) => Wildcard.match(item, own)))
      : []
  const reading: Record<string, Action> = {
    ...(read === undefined ? { "*": "deny" as const } : {}),
    ...Object.fromEntries(
      SiteRules.choose(
        SiteRules.read([{ "browser:read": read ?? {} }], "browser:read"),
        host,
        keys,
        access === "read" ? "allow" : "deny",
      ),
    ),
    ...Object.fromEntries(others.map((item) => [item, "deny" as const])),
  }
  return {
    browser_external: patch("browser_external", SITE[access][0]),
    browser_interact: patch("browser_interact", SITE[access][1]),
    ...(access === "read" || read !== undefined ? { "browser:read": reading } : {}),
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
