import { Wildcard } from "@vectordevai/core/util/wildcard"
import type { ServerReadyData } from "../../preload/types"

// Being signed in is not permission. Before a site's cookies are written, the local engine's own config sets the site
// to "ask", whatever New sites says, and the engine takes back what was answered for it earlier (Permission.settle).
// Nothing is ever loosened: a site the person blocked stays blocked.

const PERMISSIONS = ["browser_external", "browser_interact"] as const
type Action = "ask" | "allow" | "deny"
type Rules = Record<string, unknown>

/** Every address a site's cookies can go to: the site and its subdomains, over http too, and on other ports. */
export const addresses = (site: string) => [
  `https://${site}`,
  `https://*.${site}`,
  `http://${site}`,
  `http://*.${site}`,
  `*://${site}:*`,
  `*://*.${site}:*`,
]

// One address of each kind, to see what the rules in force say about it.
const samples = (site: string) =>
  ["", "www.", "vector-check."].flatMap((name) => [
    `https://${name}${site}`,
    `http://${name}${site}`,
    `https://${name}${site}:8443`,
  ])

const entries = (rules: Rules, permission: string) =>
  Object.entries(rules)
    .filter(([key]) => Wildcard.match(permission, key))
    .flatMap(([, value]) =>
      typeof value === "string"
        ? [{ pattern: "*", action: value as Action }]
        : Object.entries(record(value)).map(([pattern, action]) => ({ pattern, action: action as Action })),
    )

/** What the engine does for one address: the last rule that matches wins, and it asks where none does. */
const decided = (rules: Rules, permission: string, address: string) =>
  entries(rules, permission).findLast((entry) => Wildcard.match(address, entry.pattern))?.action ?? "ask"

/** The change that makes these sites ask. A list of its own starts with what other sites get today. */
export function askPatch(rules: Rules, sites: readonly string[]) {
  return Object.fromEntries(
    PERMISSIONS.map((permission) => {
      const own = rules[permission]
      const listed = Object.entries(record(own))
      const first = entries(rules, permission).findLast((entry) => entry.pattern === "*")?.action ?? "ask"
      return [
        permission,
        {
          ...(listed.length === 0 ? { "*": first } : {}),
          ...Object.fromEntries(
            sites.flatMap((site) => {
              // What the person wrote for one address of the site asks from now on too, unless it refuses. A refusal
              // is repeated after the site's own patterns, which would win over it: the last rule that matches does,
              // and a key keeps its place in the file.
              const written = listed.map(([pattern]) => pattern).filter((pattern) => covers(site, pattern))
              const refused = written.filter((pattern) => decided(rules, permission, pattern) === "deny")
              return [
                ...[...new Set([...addresses(site), ...written])].map((pattern) => [
                  pattern,
                  decided(rules, permission, pattern) === "deny" ? "deny" : "ask",
                ]),
                ...refused.filter((pattern) => !pattern.startsWith("*")).map((pattern) => [`*${pattern}`, "deny"]),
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
    PERMISSIONS.every((permission) =>
      sites.every((site) =>
        samples(site).every((address) => {
          const answers = [config.permission, ...own]
            .map(rulesOf)
            .flatMap((rules) => entries(rules, permission))
            .findLast((entry) => Wildcard.match(address, entry.pattern))
          return answers?.action !== "allow"
        }),
      ),
    ),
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
  const permission = askPatch(rulesOf((await call()).permission), sites)
  await call({ method: "PATCH", body: JSON.stringify({ permission }) })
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
