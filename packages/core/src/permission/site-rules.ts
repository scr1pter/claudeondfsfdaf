export * as SiteRules from "./site-rules"

import { Wildcard } from "../util/wildcard"
import { ConfigPermissionV1 } from "../v1/config/permission"

// How the permission rules about sites in Vector's browser work together, for the import of sign-ins (the desktop's
// main process), for Settings › Browser and for the engine's start. The engine takes the last rule in the file's order
// that matches an address, and asks where none does. A key that is in the file keeps its place, so a rule that must win
// over a later one is written again at the end, under the same pattern with a "*" before it, which matches the same
// addresses.

/** Vector's browser: opening a page of a site, and acting on it. */
export const PERMISSIONS = ["browser_external", "browser_interact"] as const

/**
 * Whether a rule is one of Vector's browser for single sites. Thousands of sites may have been imported, so the lists of
 * agents, which would say them again for each agent, leave these out: the config says them once.
 */
export const single = (permission: string, pattern: string) => pattern !== "*" && permission.startsWith("browser")

/**
 * Whether a rule may name a site in Vector's browser, imported sign-ins among them: the owner's to know. One for more
 * than the browser counts where it can fit an address.
 */
export const names = (permission: string, pattern: string) =>
  single(permission, pattern) ||
  (pattern !== "*" && address(pattern) && PERMISSIONS.some((name) => Wildcard.match(name, permission)))

const address = (pattern: string) => overlap(pattern, "http*://*")

export type Action = "ask" | "allow" | "deny"
export type Choice = readonly [pattern: string, action: Action]
type Rule = { pattern: string; action: Action; at: number; own: boolean }

const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/**
 * The rules of a config as they count: what the older tools switch on or off comes before `permission`. A tool there
 * that a later rule for more tools has the say over is left out.
 */
export function said(config: { readonly permission?: unknown; readonly tools?: unknown }): Record<string, unknown> {
  const own = (
    typeof config.permission === "string" ? { "*": config.permission } : record(config.permission)
  ) as ConfigPermissionV1.Info
  const words = Object.fromEntries(
    Object.entries(record(config.tools)).map(([tool, on]) => [tool, on ? ("allow" as const) : ("deny" as const)]),
  )
  const rules = Object.entries(ConfigPermissionV1.afterTools({ ...words, ...own }, own))
  return Object.fromEntries(
    rules.filter(
      ([key], at) =>
        Object.hasOwn(own, key) ||
        !rules
          .slice(at + 1)
          .some(
            ([later, rule]) => Wildcard.match(key, later) && (typeof rule === "string" || Object.hasOwn(rule, "*")),
          ),
    ),
  )
}

/** The host a pattern names, or undefined for one that may reach any. */
export function namedHost(pattern: string) {
  const [, star, host] = /^[a-z*]+:\/\/(\*\.)?([^/:*?]+)(?::[^/]*)?$/.exec(pattern) ?? []
  return host ? { host, star: star !== undefined } : undefined
}

/** Whether a pattern reaches addresses of the site only, a subdomain's included. */
export function within(site: string, pattern: string) {
  const host = hostIn(pattern)
  return host === site || host?.endsWith(`.${site}`) === true
}

/** The one of these sites whose addresses alone a pattern reaches, by the longest name. */
export const siteIn = (sites: ReadonlySet<string>, pattern: string) =>
  upwards(hostIn(pattern) ?? "").find((name) => sites.has(name))

const hostIn = (pattern: string) => /^[a-z*]+:\/\/([^/:]+)(?::[^/]*)?$/.exec(pattern)?.[1]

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

/**
 * A permission's rules, and what its own list has to start with where it has none yet: what other sites get today, and
 * what a wildcard permission says of single ones. A new list comes after that one in the file, and its "*" would undo it.
 */
export function begin(permissions: Record<string, unknown>, permission: string): { rules: Rules; start: Choice[] } {
  const rules = read([permissions], permission)
  if (rules.own.size > 0) return { rules, start: [] }
  const said = rules.list.slice(rules.list.findLastIndex((rule) => rule.pattern === "*") + 1)
  const start: Choice[] = [
    ["*", rules.decided("*") ?? "ask"],
    ...said
      .filter(
        (rule, at) => address(rule.pattern) && !said.slice(at + 1).some((later) => later.pattern === rule.pattern),
      )
      .map((rule): Choice => [rule.pattern, rule.action]),
  ]
  return { start, rules: read([{ ...permissions, [permission]: Object.fromEntries(start) }], permission) }
}

const decide = (rules: readonly { pattern: string; action: Action }[], address: string) =>
  rules.findLast((rule) => covers(rule.pattern, address))?.action

// Whether a pattern matches everything the other one does: it does when it matches its text, a "*" standing for a "*".
// A "?" would match a "*" too, but is one character only.
const covers = (pattern: string, other: string) =>
  pattern === other ||
  pattern === "*" ||
  (!(pattern.includes("?") && other.includes("*")) && Wildcard.match(other, pattern))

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

/**
 * A pattern for each scheme it reaches: "https://*" holds all of a site's https addresses, and none of its http ones.
 * Nothing comes before an address's scheme, so a "*" there is a rule's second place in the file and no part of it.
 */
export const schemes = (pattern: string) =>
  /^\*+:\/\//.test(pattern)
    ? ["https", "http"].map((scheme) => scheme + pattern.replace(/^\*+/, ""))
    : [pattern.replace(/^\*+(?=https?:\/\/)/, "")]

/**
 * What a rule says for a part of a site, in patterns of the site's own. `part` is one of the site's patterns, with a "*"
 * for any subdomain, port or scheme.
 */
function common(pattern: string, part: string): string[] {
  // A "*" anywhere among some "?" says the same, and more than one no more than one: each would give its own answer.
  const rule = pattern.replace(/[*?]*\*[*?]*/g, (row) => `${row.replaceAll("*", "")}*`)
  if (covers(rule, part)) return [part]
  if (!part.includes("*")) return []
  if (part.startsWith("*")) return schemes(part).flatMap((item) => common(rule, item))
  const [start, ...rest] = part.split("*")
  // Most rules name something else, and that shows at an end.
  if (!alike(rule, part)) return []
  const fits = (at: number, letter: string) => rule[at] === letter || rule[at] === "?"
  const step = (at: number, letter: string) => {
    if (rule[at] !== "*") return fits(at, letter) ? [at + 1] : []
    return fits(at + 1, letter) ? [at, at + 2] : [at]
  }
  // Where in the rule a text can end that starts at `from`.
  const after = (from: number, text: string) =>
    [...text].reduce(
      (places, letter) => {
        const next = places.flatMap((place) => step(place, letter))
        return next.length > 1 ? next.filter((place, at) => next.indexOf(place) === at) : next
      },
      [from],
    )
  const fill = (from: number, done: string, texts: readonly string[]): string[] => {
    const [text, ...more] = texts
    if (text === undefined) return /^\**$/.test(rule.slice(from)) ? [done] : []
    // The last "*" after a colon is a port, and any other is a name.
    const room = (done.endsWith(":") ? /^[\d*?]*/ : /^[^/:]*/).exec(rule.slice(from))![0].length
    return Array.from({ length: room + 1 }, (_, length) => from + length)
      .filter((to) => (to > from || rule[to] === "*") && (to === from || rule[to - 1] !== "*"))
      .flatMap((to) => {
        const places = after(to, text)
        const filled = done + rule.slice(from, to) + (rule[to] === "*" ? "*" : "") + text
        return places.flatMap((place) => fill(place, filled, more))
      })
  }
  const found = [...new Set([...after(0, start!)].flatMap((place) => fill(place, start!, rest)))]
  return found.filter((item) => !found.some((other) => other !== item && covers(other, item)))
}

// Whether two patterns can start, or end, alike: letter by letter, up to the first "*" of either.
function alike(a: string, b: string) {
  const length = Math.min(a.length, b.length)
  const same = (one: string, other: string) => one === other || one === "?" || other === "?"
  for (const [first, second] of [
    [(at: number) => a[at]!, (at: number) => b[at]!],
    [(at: number) => a[a.length - 1 - at]!, (at: number) => b[b.length - 1 - at]!],
  ] as const)
    for (let at = 0; at < length && first(at) !== "*" && second(at) !== "*"; at++)
      if (!same(first(at), second(at))) return false
  return true
}

type Said = { pattern: string; action: Action }

/** What the rules say for a part of a site, in order, from the last one that speaks for all of it. */
const saidFor = (near: readonly Said[], part: string): Said[] => {
  const from = near.findLastIndex((rule) => covers(rule.pattern, part))
  return near
    .slice(Math.max(from, 0))
    .flatMap((rule) => common(rule.pattern, part).map((pattern) => ({ pattern, action: rule.action })))
}

/**
 * What to write so that these sites ask, each given with its patterns. What is refused for any part of a site stays
 * refused, and no other site changes. A list that asks already gets the same words again.
 */
export function ask(rules: Rules, sites: readonly { site: string; parts: readonly string[] }[]): Choice[] {
  const used = new Set(rules.own)
  const strict = (action: Action): Action => (action === "deny" ? "deny" : "ask")
  const changes = sites.map((item) => {
    // What the person allowed for one address of the site asks from now on, in its own place.
    const near = rules
      .reaching(item.site)
      .map((rule) => (rule.own && within(item.site, rule.pattern) ? { ...rule, action: strict(rule.action) } : rule))
    const named = near.filter((rule, at) => rule.own && rule.action !== rules.reaching(item.site)[at]!.action)
    const added = item.parts.flatMap((part): Choice[] => {
      const said = saidFor(near, part)
      const whole = said.findLastIndex((rule) => rule.pattern === part)
      const kept = near.find((rule) => rule.own && rule.pattern === part)
      if (kept && !said.slice(whole).some((rule) => rule.action === "allow")) return [[part, strict(kept.action)]]
      // The part asks, or is refused where it is now, and then the rest of what was said for it follows, in its order.
      const first: Said[] = [{ pattern: part, action: strict(said[whole]?.action ?? "ask") }]
      const list = said.slice(whole + 1).reduce((list, rule) => {
        const action = strict(rule.action)
        return list.some((other) => other.action !== action && overlap(other.pattern, rule.pattern))
          ? [...list, { pattern: rule.pattern, action }]
          : list
      }, first)
      return list
        .filter((rule, at) => at === 0 || !list.slice(at + 1).some((later) => covers(later.pattern, rule.pattern)))
        .map((rule): Choice => {
          const key = fresh(rule.pattern, used)
          used.add(key)
          return [key, rule.action]
        })
    })
    return [...named.map((rule): Choice => [rule.pattern, rule.action]), ...added]
  })
  return changes.flat()
}

/** Whether an "allow" is left for an address of a site, given with its patterns. */
export const allows = (rules: Rules, site: string, parts: readonly string[]) =>
  parts.some((part) => {
    const said = saidFor(rules.reaching(site), part)
    return said.some(
      (rule, at) =>
        rule.action === "allow" &&
        !said.slice(at + 1).some((later) => later.action !== "allow" && covers(later.pattern, rule.pattern)),
    )
  })

const STRICTNESS: Record<string, number> = { allow: 0, ask: 1, deny: 2 }
export const stricter = (action: Action, than: Action) => STRICTNESS[action]! > STRICTNESS[than]!

/**
 * What to write so that a choice for these patterns of a host holds, whatever the rules after them say. What the list
 * says for a narrower part of the host goes on holding: it is a choice of its own.
 */
export function choose(rules: Rules, host: string | undefined, patterns: readonly string[], action: Action): Choice[] {
  const near = host ? rules.reaching(host) : rules.list
  const chosen = new Set(patterns)
  const now = near.map((rule) => (rule.own && chosen.has(rule.pattern) ? { ...rule, action } : rule))
  const meets = (rule: string, pattern: string) =>
    schemes(rule).some((a) => schemes(pattern).some((b) => overlap(a, b)))
  const first: Said[] = patterns
    .filter((pattern) => {
      const last = now.findLastIndex((rule) => covers(rule.pattern, pattern))
      if (!rules.own.has(pattern) || now[last]?.action !== action) return true
      return now
        .slice(last + 1)
        .some(
          (rule) =>
            stricter(action, rule.action) && !(host && within(host, rule.pattern)) && meets(rule.pattern, pattern),
        )
    })
    .map((pattern) => ({ pattern, action }))
  const added = [...first]
  const kept = new Set(host ? near.filter((rule) => !chosen.has(rule.pattern) && within(host, rule.pattern)) : [])
  const changed = near.filter((rule, at) => now[at] !== rule)
  const again = new Map<Rule, Said[]>()
  for (const rule of kept) {
    // Only what can reach the same host: a row for every ".com" stands over thousands.
    const named = namedHost(rule.pattern)
    const beside = named ? rules.reaching(named.host) : near
    if (beside.some((later) => later.at > rule.at && kept.has(later) && covers(later.pattern, rule.pattern))) continue
    if (patterns.some((item) => schemes(item).some((a) => schemes(rule.pattern).some((b) => covers(b, a))))) continue
    // Where a later rule already said something else, this one said nothing any more.
    const held = schemes(rule.pattern).filter((item) => decide(beside, item) === rule.action)
    const parts = held.length === schemes(rule.pattern).length ? [rule.pattern] : held
    const over: Said[] = [
      ...changed
        .filter((item) => item.at > rule.at && item.action === rule.action)
        .map((item) => ({ pattern: item.pattern, action })),
      ...first,
      ...beside.flatMap((item) => again.get(item) ?? []),
    ].filter((item) => item.action !== rule.action)
    const lost = parts
      .filter((pattern) => over.some((item) => meets(item.pattern, pattern)))
      .map((pattern) => ({ pattern, action: rule.action }))
    again.set(rule, lost)
    added.push(...lost)
  }
  const used = new Set(rules.own)
  return [
    ...patterns.filter((pattern) => rules.own.has(pattern)).map((pattern): Choice => [pattern, action]),
    ...added
      // One that a later one says in full is left out. A choice stays: its pattern has to be in the file from now on.
      .filter(
        (item, at) =>
          (chosen.has(item.pattern) && !rules.own.has(item.pattern)) ||
          !added.slice(at + 1).some((later) => covers(later.pattern, item.pattern)),
      )
      .map((item): Choice => {
        const key = fresh(item.pattern, used)
        used.add(key)
        return [key, item.action]
      }),
  ]
}

const fresh = (pattern: string, used: ReadonlySet<string>): string =>
  used.has(pattern) ? fresh(`*${pattern}`, used) : pattern
