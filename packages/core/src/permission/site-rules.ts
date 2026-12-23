export * as SiteRules from "./site-rules"

import { Wildcard } from "../util/wildcard"

// How the permission rules about sites in Vector's browser work together, for the import of sign-ins (the desktop's
// main process), for Settings › Browser and for the engine's start. The engine takes the last rule in the file's order
// that matches an address, and asks where none does. A key that is in the file keeps its place, so a rule that must win
// over a later one is written again at the end, under the same pattern with a "*" before it, which matches the same
// addresses.

/** Vector's browser: opening a page of a site, and acting on it. */
export const PERMISSIONS = ["browser_external", "browser_interact"] as const

/** Whether a rule names what was decided for single sites, imported sign-ins among them: the owner's to know. */
export const names = (permission: string, pattern: string) =>
  pattern !== "*" && PERMISSIONS.some((name) => name === permission)

export type Action = "ask" | "allow" | "deny"
export type Choice = readonly [pattern: string, action: Action]
type Rule = { pattern: string; action: Action; at: number; own: boolean }

const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** The host a pattern names, or undefined for one that may reach any. */
export function namedHost(pattern: string) {
  const [, star, host] = /^[a-z*]+:\/\/(\*\.)?([^/:*?]+)(?::[^/]*)?$/.exec(pattern) ?? []
  return host ? { host, star: star !== undefined } : undefined
}

/** Whether a pattern names an address of the site, a subdomain's included, and no other site's. */
export function within(site: string, pattern: string) {
  const host = namedHost(pattern)?.host
  return host === site || host?.endsWith(`.${site}`) === true
}

// "a.b.c" itself, then "b.c" and "c".
const upwards = (host: string) => host.split(".").map((_, at, parts) => parts.slice(at).join("."))

/**
 * A permission's rules, a wildcard permission's included, found by site: a list of imported sites holds thousands, and
 * each site is held only against those that can reach it.
 */
export function read(permissions: readonly Record<string, unknown>[], permission: string) {
  const rules = permissions
    .flatMap((rules) =>
      Object.entries(rules)
        .filter(([key]) => Wildcard.match(permission, key))
        .flatMap(([key, value]) =>
          Object.entries(typeof value === "string" ? { "*": value } : record(value)).map(([pattern, action]) => ({
            pattern,
            action: action as Action,
            own: key === permission && typeof value !== "string",
          })),
        ),
    )
    .map((rule, at): Rule => ({ ...rule, at }))
  const loose: Rule[] = []
  // Under the host a pattern names and every one above it, and those for all subdomains of a host also under it.
  const below = new Map<string, Rule[]>()
  const above = new Map<string, Rule[]>()
  const file = (map: Map<string, Rule[]>, host: string, rule: Rule) => {
    const filed = map.get(host)
    if (filed) return void filed.push(rule)
    map.set(host, [rule])
  }
  for (const rule of rules) {
    const named = namedHost(rule.pattern)
    if (!named) {
      loose.push(rule)
      continue
    }
    upwards(named.host).forEach((host) => file(below, host, rule))
    if (named.star) file(above, named.host, rule)
  }
  const reaching = (host: string | undefined) =>
    host === undefined
      ? loose
      : [
          ...loose,
          ...(below.get(host) ?? []),
          ...upwards(host)
            .slice(1)
            .flatMap((parent) => above.get(parent) ?? []),
        ].toSorted((a, b) => a.at - b.at)
  return {
    list: rules as readonly Rule[],
    own: new Set(rules.filter((rule) => rule.own).map((rule) => rule.pattern)),
    reaching,
    /** What the engine does for an address, or for all a pattern stands for. Undefined where no rule says. */
    decided: (address: string) => decide(reaching(namedHost(address)?.host), address),
  }
}
export type Rules = ReturnType<typeof read>

const decide = (rules: readonly Rule[], address: string) =>
  rules.findLast((rule) => covers(rule.pattern, address))?.action

// Whether a pattern matches everything the other one does: it does when it matches its text, a "*" standing for a "*".
// A "?" would match a "*" too, but is one character only.
const covers = (pattern: string, other: string) =>
  (pattern.endsWith(other) && /^\*+$/.test(pattern.slice(0, -other.length) || "*")) ||
  ((!pattern.includes("?") || !other.includes("*")) && Wildcard.match(other, pattern))

// Whether some address fits both patterns.
function overlap(a: string, b: string) {
  const seen = new Set<number>()
  const walk = (i: number, j: number): boolean => {
    const place = i * (b.length + 1) + j
    if (seen.has(place)) return false
    seen.add(place)
    if (i === a.length && j === b.length) return true
    if (a[i] === "*") return walk(i + 1, j) || (j < b.length && walk(i, j + 1))
    if (b[j] === "*") return walk(i, j + 1) || (i < a.length && walk(i + 1, j))
    if (i === a.length || j === b.length) return false
    return (a[i] === b[j] || a[i] === "?" || b[j] === "?") && walk(i + 1, j + 1)
  }
  return walk(0, 0)
}

// A pattern for each scheme: "https://*" holds all of a site's https addresses, and none of its http ones.
const schemes = (pattern: string) =>
  /^\*+:\/\//.test(pattern) ? ["https", "http"].map((scheme) => scheme + bare(pattern)) : [pattern]

/** Whether a rule reaches an address one of `schemes` stands for. A port is a number: "https://*.com" reaches none. */
const reaches = (rule: string, item: string) =>
  item.endsWith(":*")
    ? ["0", ...(rule.match(/\d+/g) ?? [])].some((port) => overlap(rule, item.slice(0, -1) + port))
    : overlap(rule, item)

const reachesAny = (rule: string, pattern: string) => schemes(pattern).some((item) => reaches(rule, item))

const STRICTNESS: Record<string, number> = { allow: 0, ask: 1, deny: 2 }

/**
 * What to write so that each of these choices holds. `kept` names what an earlier rule says for this site that must go
 * on holding: where a choice would now win over it, it is written again after the choice, in the file's order.
 */
export function change(
  rules: Rules,
  host: string | undefined,
  choices: readonly Choice[],
  kept: (rule: { pattern: string; action: Action }) => readonly Choice[],
): Choice[] {
  const near = rules.reaching(host)
  const chosen = new Map(choices)
  const inPlace = near.flatMap((rule) => {
    const action = rule.own ? chosen.get(rule.pattern) : undefined
    return action ? [{ ...rule, action, was: rule.action }] : []
  })
  // At the end: a choice the file does not have yet, and one that a later rule wins over or loosens for a part.
  const added = [...chosen]
    .filter(([pattern, action]) => {
      if (!inPlace.some((choice) => choice.pattern === pattern)) return true
      const last = near.findLast((rule) => covers(rule.pattern, pattern))!
      if ((chosen.get(last.pattern) ?? last.action) !== action) return true
      return near.some(
        (rule) =>
          rule.at > last.at &&
          STRICTNESS[rule.action]! < STRICTNESS[action]! &&
          !(host && within(host, rule.pattern)) &&
          reachesAny(rule.pattern, pattern),
      )
    })
    .map(([pattern, action]) => ({ pattern, action }))
  for (const rule of near) {
    if (chosen.has(rule.pattern)) continue
    // What a choice of the same word stood for until now counts as said by this rule.
    const changed = inPlace.filter((choice) => choice.at > rule.at && choice.was === rule.action)
    for (const [pattern, action] of kept(rule)) {
      const replaced = near.some(
        (later) =>
          later.at > rule.at &&
          covers(later.pattern, pattern) &&
          (later.action !== rule.action || !chosen.has(later.pattern)),
      )
      const undone = [...changed, ...added].some(
        (choice) => choice.action !== action && reachesAny(pattern, choice.pattern),
      )
      if (undone && !replaced) added.push({ pattern, action })
    }
  }
  const used = new Set([...rules.own, ...inPlace.map((choice) => choice.pattern)])
  return [
    ...inPlace.map((choice): Choice => [choice.pattern, choice.action]),
    ...added
      // One that a later one says in full is left out. A choice stays: its pattern has to be in the file from now on.
      .filter(
        (choice, index) =>
          !added
            .slice(index + 1)
            .some((later) =>
              chosen.has(choice.pattern) && !rules.own.has(choice.pattern)
                ? later.pattern === choice.pattern
                : covers(later.pattern, choice.pattern),
            ),
      )
      .map((choice): Choice => {
        const key = fresh(choice.pattern, used)
        used.add(key)
        return [key, choice.action]
      }),
  ]
}

/**
 * What a rule says for a site, in patterns of the site's own: `parts` are the site's patterns, the narrow ones first. A
 * refusal that fits none of them is named as it is.
 */
export function forSite(site: string, parts: readonly string[], rule: { pattern: string; action: Action }): Choice[] {
  const action = rule.action === "deny" ? "deny" : "ask"
  if (within(site, rule.pattern)) return [[rule.pattern, action]]
  const [, scheme, port] = /^([a-z*]+:\/\/)\*(:[^/]*)$/.exec(rule.pattern) ?? []
  if (scheme) return [site, `*.${site}`].map((host): Choice => [scheme + host + port, action])
  const whole = parts.filter((part) => covers(rule.pattern, part))
  const beside =
    action === "deny" && parts.some((part) => !covers(rule.pattern, part) && reachesAny(rule.pattern, part))
  return [...(beside ? [[rule.pattern, action] as const] : []), ...whole.map((part): Choice => [part, action])]
}

// A pattern without the "*" that a second place in the list puts before it.
const bare = (pattern: string) => pattern.replace(/^\*+/, "")

const fresh = (pattern: string, used: ReadonlySet<string>): string =>
  used.has(pattern) ? fresh(`*${pattern}`, used) : pattern

/** Whether an "allow" reaches an address of the site: one that no later rule takes back for all it reaches there. */
export const allows = (rules: Rules, site: string, patterns: readonly string[]) => {
  const near = rules.reaching(site)
  return near.some(
    (rule) =>
      rule.action === "allow" &&
      patterns
        .flatMap(schemes)
        .some(
          (item) =>
            reaches(rule.pattern, item) &&
            !near.some(
              (later) =>
                later.at > rule.at &&
                later.action !== "allow" &&
                (covers(later.pattern, item) || covers(later.pattern, rule.pattern)),
            ),
        ),
  )
}
