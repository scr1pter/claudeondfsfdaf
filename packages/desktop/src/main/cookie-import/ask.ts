import { Wildcard } from "@vectordevai/core/util/wildcard"
import { siteAddresses } from "../../../../app/src/features/browser-agent/import-signins"
import type { ServerReadyData } from "../../preload/types"
import { siteOf, wholeSite } from "./chrome"

// Being signed in is not permission. Before a site's cookies are written, the local engine's own config sets the site
// to "ask", whatever New sites says, and the engine takes back what was answered for it earlier (Permission.settle).
// Nothing is ever loosened: a site the person blocked stays blocked.

const PERMISSIONS = ["browser_external", "browser_interact"] as const
type Action = "ask" | "allow" | "deny"
type Rules = Record<string, unknown>

// One address of each kind, to see what the rules in force say about it.
const samples = (site: string) =>
  ["", "www.", "vector-check."].flatMap((name) => [
    `https://${name}${site}`,
    `http://${name}${site}`,
    `https://${name}${site}:8443`,
  ])

type Rule = { pattern: string; action: Action }

const entries = (rules: Rules, permission: string): Rule[] =>
  Object.entries(rules)
    .filter(([key]) => Wildcard.match(permission, key))
    .flatMap(([, value]) =>
      typeof value === "string"
        ? [{ pattern: "*", action: value as Action }]
        : Object.entries(record(value)).map(([pattern, action]) => ({ pattern, action: action as Action })),
    )

// The one site whose addresses a pattern names, or undefined for one that may reach others too.
function named(pattern: string) {
  const [, star, host] = /^[a-z*]+:\/\/(\*\.)?([^/:*?]+)(?::[^/]*)?$/.exec(pattern) ?? []
  if (!host) return
  const site = siteOf(host)
  return star && !wholeSite(site) ? undefined : site
}

// What rules do for one address of a site: the last that matches wins, and the engine asks where none does. Each site
// is held against the rules that can reach it, since a list of imported sites names thousands of others.
function decider(rules: readonly Rule[]) {
  const listed = rules.map((rule, at) => ({ ...rule, at }))
  const bySite = Map.groupBy(listed, (rule) => named(rule.pattern))
  const reaching = (site: string) =>
    [...(bySite.get(undefined) ?? []), ...(bySite.get(site) ?? [])].toSorted((a, b) => a.at - b.at)
  return {
    reaching,
    action: (site: string, address: string) =>
      reaching(site).findLast((rule) => Wildcard.match(address, rule.pattern))?.action ?? "ask",
  }
}

/**
 * The change that makes these sites ask. A list of its own starts with what other sites get today. It names every rule,
 * those that stand already too: the engine takes back earlier answers for what the change names.
 */
export function askPatch(rules: Rules, sites: readonly string[]) {
  return Object.fromEntries(
    PERMISSIONS.map((permission) => {
      const all = entries(rules, permission)
      const own = record(rules[permission])
      const decides = decider(all)
      return [
        permission,
        {
          ...(Object.keys(own).length === 0
            ? { "*": all.findLast((rule) => rule.pattern === "*")?.action ?? "ask" }
            : {}),
          ...Object.fromEntries(
            sites.flatMap((site) => {
              // What the person wrote for one address of the site asks from now on too, unless it refuses.
              const addresses = siteAddresses(site)
              const written = decides
                .reaching(site)
                .map((rule) => rule.pattern)
                .filter((pattern) => pattern in own && covers(site, pattern))
              const says = (pattern: string) => (decides.action(site, pattern) === "deny" ? "deny" : "ask")
              // A refusal the site's own patterns would win over is repeated after them: the last rule that matches
              // does, and a key keeps its place in the file.
              const repeated = written.filter(
                (pattern) =>
                  says(pattern) === "deny" &&
                  !pattern.startsWith("*") &&
                  addresses.some((address) => address !== pattern && Wildcard.match(pattern, address)),
              )
              return [
                ...[...new Set([...addresses, ...written])].map((pattern) => [pattern, says(pattern)]),
                ...repeated.map((pattern) => [`*${pattern}`, "deny"]),
              ]
            }),
          ),
        },
      ]
    }),
  ) as Record<(typeof PERMISSIONS)[number], Record<string, Action>>
}

/** Whether every address of these sites asks or is refused, for the agent and for each agent with rules of its own. */
export function allAsk(config: { permission?: unknown; agent?: unknown; mode?: unknown }, sites: readonly string[]) {
  const agents = [...Object.values(record(config.agent)), ...Object.values(record(config.mode))]
  return [[], ...agents.map((agent) => [record(agent).permission])].every((own) =>
    PERMISSIONS.every((permission) => {
      const decides = decider([config.permission, ...own].map(rulesOf).flatMap((rules) => entries(rules, permission)))
      return sites.every((site) => samples(site).every((address) => decides.action(site, address) !== "allow"))
    }),
  )
}

/** Sets the sites to ask in the local engine. False when they would not all ask afterwards. */
export async function setToAsk(engine: ServerReadyData, sites: readonly string[]) {
  const call = async (init?: RequestInit) => {
    const response = await fetch(new URL("/global/config", engine.url), {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(engine.password
          ? {
              authorization: `Basic ${Buffer.from(`${engine.username ?? "vector"}:${engine.password}`).toString("base64")}`,
            }
          : {}),
      },
      signal: AbortSignal.timeout(20_000),
    })
    // A company lock on these rules answers with an error: the import then stops.
    if (!response.ok) throw new Error(`The engine did not take the browser rules (${response.status}).`)
    return record(await response.json())
  }
  const change = (patch: object) => call({ method: "PATCH", body: JSON.stringify(patch) })
  // The engine keeps the rules it read earlier. An empty change makes it read its file again, where someone may have
  // blocked a site by hand since.
  const permission = askPatch(rulesOf((await change({})).permission), sites)
  await change({ permission })
  return allAsk(await call(), sites)
}

// Whether a rule's pattern names an address of the site, a subdomain's included.
function covers(site: string, pattern: string) {
  const host = /^[a-z*]+:\/\/([^/:]+)(?::[^/]*)?$/.exec(pattern)?.[1]
  return host === site || host?.endsWith(`.${site}`) === true
}

const rulesOf = (value: unknown): Rules => (typeof value === "string" ? { "*": value } : record(value))
const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
