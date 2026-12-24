import type { PermissionRequest } from "@vectordevai/sdk/v2"
import { canAlwaysAllowPermission } from "@/context/permission-policy"

/**
 * The site a plain ask to open a page is about. Any other ask of the browser keeps today's words: one that asks every
 * time names a whole address, and "Allow always" would not remember it. Only https goes without its scheme.
 */
export function askedSite(request: PermissionRequest) {
  const site = request.patterns[0]
  if (request.permission !== "browser_external" || request.patterns.length !== 1 || !site) return
  if (request.metadata.action !== "open_url" && request.metadata.action !== "open_tab") return
  if (request.always.length !== 1 || request.always[0] !== site) return
  if (!canAlwaysAllowPermission(request.permission, request.always)) return
  if (!URL.canParse(site) || new URL(site).origin !== site) return
  return site.replace(/^https:\/\//, "")
}
