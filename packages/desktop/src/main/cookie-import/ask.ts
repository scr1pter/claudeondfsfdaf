import { SiteRules } from "@vectordevai/core/permission/site-rules"
import { siteAddresses } from "../../../../app/src/features/browser-agent/import-signins"
import type { ServerReadyData } from "../../preload/types"

// Being signed in is not permission. Before a site's cookies are written, the local engine's own config sets the site
// to "ask", whatever New sites says, and the engine takes back what was answered for it earlier (Permission.settle).
// Nothing is ever loosened: a site the person blocked stays blocked.

const PERMISSIONS = ["browser_external", "browser_interact"] as const
type Rules = Record<string, unknown>

/** What each address of a site falls under. Those of one scheme each say what a rule such as "https://*" refuses. */
const parts = (site: string) => [
  ...["https", "http"].flatMap((scheme) => [`${scheme}://${site}:*`, `${scheme}://*.${site}:*`]),
  ...siteAddresses(site),
]

/**
 * The change that makes these sites ask. A list of its own starts with what other sites get today. It names every rule,
 * those that stand already too: the engine takes back earlier answers for what the change names.
 */
export function askPatch(permissions: Rules, sites: readonly string[]) {
  return Object.fromEntries(
    PERMISSIONS.map((permission) => {
      const rules = SiteRules.read([permissions], permission)
      const answer = (pattern: string): SiteRules.Choice => [
        pattern,
        rules.decided(pattern) === "deny" ? "deny" : "ask",
      ]
      return [
        permission,
        Object.fromEntries([
          ...(rules.own.size === 0 ? [["*", rules.decided("*") ?? "ask"]] : []),
          ...sites.flatMap((site) =>
            SiteRules.change(
              rules,
              site,
              [
                // What the person allowed for one address of the site asks from now on too.
                ...rules
                  .reaching(site)
                  .filter((rule) => rule.action === "allow" && SiteRules.within(site, rule.pattern))
                  .map((rule) => answer(rule.pattern)),
                ...siteAddresses(site).map(answer),
              ],
              // What they refused for a part of it stays refused.
              (rule) => SiteRules.forSite(site, parts(site), rule),
            ),
          ),
        ]),
      ]
    }),
  ) as Record<(typeof PERMISSIONS)[number], Record<string, SiteRules.Action>>
}

/** Whether every address of these sites asks or is refused, for the agent and for each agent with rules of its own. */
export function allAsk(config: { permission?: unknown; agent?: unknown; mode?: unknown }, sites: readonly string[]) {
  const agents = [...Object.values(record(config.agent)), ...Object.values(record(config.mode))]
  return [[], ...agents.map((agent) => [record(agent).permission])].every((own) =>
    PERMISSIONS.every((permission) => {
      const rules = SiteRules.read([config.permission, ...own].map(rulesOf), permission)
      return sites.every((site) => !SiteRules.allows(rules, site, siteAddresses(site)))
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

const rulesOf = (value: unknown): Rules => (typeof value === "string" ? { "*": value } : record(value))
const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
