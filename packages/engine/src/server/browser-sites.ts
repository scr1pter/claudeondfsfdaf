export * as BrowserSites from "./browser-sites"

import { SiteRules } from "@vectordevai/core/permission/site-rules"
import { mapValues, omit, omitBy } from "remeda"

type Rules = { readonly permission?: unknown }

// Which sites the owner decided on in Vector's browser, those of imported sign-ins among them, is the owner's to know. A
// guest loads the app from these routes and cannot change them, so it gets the rest.

const without = <Value extends Rules>(value: Value): Value =>
  value.permission && typeof value.permission === "object"
    ? {
        ...value,
        // A rule for more than the browser, such as "browser_*", can name a site too.
        permission: mapValues(
          omit(value.permission as Record<string, unknown>, SiteRules.PERMISSIONS),
          (rules, permission) =>
            rules && typeof rules === "object"
              ? omitBy(rules as Record<string, unknown>, (_, pattern) => SiteRules.names(permission, pattern))
              : rules,
        ),
      }
    : value

export function hideFromGuest<
  Config extends Rules & {
    readonly agent?: Readonly<Record<string, Rules | undefined>>
    readonly mode?: Readonly<Record<string, Rules | undefined>>
  },
>(config: Config): Config {
  const agents = (list: Readonly<Record<string, Rules | undefined>>) => mapValues(list, (item) => item && without(item))
  return {
    ...without(config),
    ...(config.agent ? { agent: agents(config.agent) } : {}),
    ...(config.mode ? { mode: agents(config.mode) } : {}),
  }
}
