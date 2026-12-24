import { siteOf } from "./chrome"

type Request = {
  url: string
  resourceType: string
  referrer: string
  frame?: { isDestroyed(): boolean; top: { url: string } | null } | null
}
type Headers<Value> = Record<string, Value>

/**
 * The Chromium feature that keeps the stored web files of each site's pages apart. Without it a frame or a picture in
 * another site's page comes from what the imported site's own pages stored, signed in, with no request to hold back.
 */
export const SPLIT_CACHE = "SplitCacheByNetworkIsolationKey"

const siteAt = (url: string | undefined) => (url && URL.canParse(url) ? siteOf(new URL(url).hostname) : undefined)

/** Whether a page of another site makes this request to an imported one: a frame in it, a script's fetch, a picture. */
export function fromElsewhere(request: Request, imported: ReadonlySet<string>) {
  if (request.resourceType === "mainFrame") return false
  const site = siteAt(request.url)
  if (!site || !imported.has(site)) return false
  // A worker has no frame, and names its own script as the referrer. A page that is gone, such as one that sends a last
  // word as it closes, has none that can be read.
  const page = request.frame && !request.frame.isDestroyed() ? request.frame.top?.url : undefined
  return siteAt(page || request.referrer) !== site
}

const without = <Value>(headers: Headers<Value>, name: string) =>
  Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== name))

/**
 * An imported sign-in counts on its own site's pages only. Vector asks before the agent opens such a page, and nothing
 * asks about a frame or a request inside another one, which the agent may have written itself. The answer's cookies are
 * left out too: a copy that is signed out would otherwise take the sign-in's place. This covers requests. A frame's own
 * script still sees the site's cookies that are neither httpOnly nor SameSite, which are rarely the sign-in, as in any
 * browser; the page around it does not.
 */
export function keepToOwnPages(browser: Pick<Electron.Session, "webRequest">, imported: ReadonlySet<string>) {
  // With nothing imported, Vector's browser loads every page as it did before.
  if (imported.size === 0) {
    browser.webRequest.onBeforeSendHeaders(null)
    browser.webRequest.onHeadersReceived(null)
    return
  }
  browser.webRequest.onBeforeSendHeaders((details, callback) =>
    callback(fromElsewhere(details, imported) ? { requestHeaders: without(details.requestHeaders, "cookie") } : {}),
  )
  browser.webRequest.onHeadersReceived((details, callback) =>
    callback(
      details.responseHeaders && fromElsewhere(details, imported)
        ? { responseHeaders: without(details.responseHeaders, "set-cookie") }
        : {},
    ),
  )
}
