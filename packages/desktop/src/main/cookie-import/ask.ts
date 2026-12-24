import { SiteRules } from "@vectordevai/core/permission/site-rules"
import { siteAddresses } from "../../../../app/src/features/browser-agent/import-signins"
import type { ServerReadyData } from "../../preload/types"

// Being signed in is not permission. Before a site's cookies are written, the local engine's own config sets the site
// to "ask", whatever New sites says, and the engine takes back what was answered for it earlier (Permission.settle).
// Nothing is ever loosened: a site the person blocked stays blocked.

const PERMISSIONS = SiteRules.PERMISSIONS
type Rules = Record<string, unknown>

/**
 * The change that makes these sites ask. A list of its own starts with what other sites get today. It names every rule,
 * those that stand already too: the engine takes back earlier answers for what the change names.
 */
export function askPatch(permissions: Rules, sites: readonly string[]) {
  return changes(permissions, sites, (choices) => choices)
}

/**
 * The rules of that change that were not there, which Remove takes back. Only those that ask: a refusal stays, and so
 * does what a new list starts with.
 */
export function askAdded(permissions: Rules, sites: readonly string[]) {
  return changes(permissions, sites, (choices, before) =>
    choices.filter(([pattern, action]) => action === "ask" && !before.has(pattern)),
  )
}
export type Added = ReturnType<typeof askAdded>

function changes(
  permissions: Rules,
  sites: readonly string[],
  pick: (choices: SiteRules.Choice[], before: ReadonlySet<string>) => SiteRules.Choice[],
) {
  return Object.fromEntries(
    PERMISSIONS.map((permission) => {
      const { rules, start } = SiteRules.begin(permissions, permission)
      const asks = SiteRules.ask(
        rules,
        sites.map((site) => ({ site, parts: siteAddresses(site) })),
      )
      return [permission, Object.fromEntries(pick([...start, ...asks], rules.own))]
    }),
  ) as Record<(typeof PERMISSIONS)[number], Record<string, SiteRules.Action>>
}

/**
 * The setting that allows an address of these sites, for the agent or for one with rules of its own. Undefined when
 * every address asks or is refused.
 */
export function allowedBy(config: { permission?: unknown; agent?: unknown; mode?: unknown }, sites: readonly string[]) {
  const agents = (["agent", "mode"] as const).flatMap((kind) =>
    Object.entries(record(config[kind])).map(([name, agent]) => ({
      setting: `${kind}.${name}.permission`,
      own: [record(agent).permission],
    })),
  )
  return [{ setting: "permission", own: [] }, ...agents].find((item) =>
    PERMISSIONS.some((permission) => {
      const rules = SiteRules.read([config.permission, ...item.own].map(rulesOf), permission)
      return sites.some((site) => SiteRules.allows(rules, site, siteAddresses(site)))
    }),
  )?.setting
}

/** Sets the sites to ask in the local engine, and says which rules it added and what still allows a site. */
export async function setToAsk(engine: ServerReadyData, sites: readonly string[]) {
  const change = (patch: object) => call(engine, "/global/config", { method: "PATCH", body: JSON.stringify(patch) })
  // The engine keeps the rules it read earlier. An empty change makes it read its file again, where someone may have
  // blocked a site by hand since.
  const before = rulesOf(record(await change({})).permission)
  await change({ permission: askPatch(before, sites) })
  return { added: askAdded(before, sites), allowedBy: allowedBy(record(await call(engine, "/global/config")), sites) }
}

/** Takes rules out of the local engine's config again. One that says something else by now stays. */
export const takeBack = (engine: ServerReadyData, permission: Added) =>
  call(engine, "/global/config/forget", { method: "POST", body: JSON.stringify({ permission }) })

async function call(engine: ServerReadyData, route: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(new URL(route, engine.url), {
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
  return response.json()
}

/** Rules in two parts: those for addresses of these sites, and the others. */
export function split(rules: Added, sites: readonly string[]) {
  const part = (own: boolean) =>
    Object.fromEntries(
      PERMISSIONS.map((permission) => [
        permission,
        Object.fromEntries(
          Object.entries(record(rules[permission])).filter(
            ([pattern]) => sites.some((site) => SiteRules.within(site, pattern)) === own,
          ),
        ),
      ]),
    ) as Added
  return { own: part(true), others: part(false) }
}

const rulesOf = (value: unknown): Rules => (typeof value === "string" ? { "*": value } : record(value))
const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
