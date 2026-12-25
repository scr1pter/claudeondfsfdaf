import type { PermissionRequest } from "@vectordevai/sdk/v2"
import { canAlwaysAllowPermission } from "@/context/permission-policy"

/**
 * The site a plain ask to open a page is about. Any other ask of the browser keeps today's words: one that asks every
 * time names a whole address, and "Allow always" would not remember it. Only https goes without its scheme.
 */
export function askedSite(request: PermissionRequest) {
  if (request.permission !== "browser_external") return
  if (request.metadata.action !== "open_url" && request.metadata.action !== "open_tab") return
  return wholeSite(request)
}

/** The site an ask to act on a page is about. "Allow always" covers whatever Vector does there, reading it too. */
export function actedSite(request: PermissionRequest) {
  return request.permission === "browser_interact" ? wholeSite(request) : undefined
}

/** What the browser tool does without touching the page. The engine asks for it under the same permission as a click. */
const READING: unknown[] = ["read", "links", "find", "observe", "screenshot"]

/** Vector wants to look at a page and nothing else. An action that is not known may touch it. */
export const onlyReads = (request: PermissionRequest) =>
  request.permission === "browser_interact" && READING.includes(request.metadata.action)

/** The site an ask of the browser names, and which sentence says what Vector wants there. */
export function siteAsk(request: PermissionRequest) {
  const opened = askedSite(request)
  if (opened) return { site: opened, words: "site" as const }
  const acted = actedSite(request)
  if (acted) return { site: acted, words: onlyReads(request) ? ("read" as const) : ("act" as const) }
}

function wholeSite(request: PermissionRequest) {
  const site = request.patterns[0]
  if (request.patterns.length !== 1 || !site) return
  if (request.always.length !== 1 || request.always[0] !== site) return
  if (!canAlwaysAllowPermission(request.permission, request.always)) return
  if (!URL.canParse(site) || new URL(site).origin !== site) return
  return site.replace(/^https:\/\//, "")
}
