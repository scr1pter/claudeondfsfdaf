// What the agent browser keeps on this computer: which sites have cookies, clearing one or all of them, and whether
// sign-ins outlive Vector. Only Vector's own browser profile is ever read or cleared here.
import { ResearchDomain } from "@vectordevai/core/research/domain"
import { app, session, webContents, type Session } from "electron"
import { getStore } from "./store"

const PARTITION = "persist:vector-browser"
const REMEMBER_KEY = "browserRememberSignIns"
/** The origins whose pages were opened. A page's storage is kept by origin, and Electron cannot list which have any. */
const ORIGINS_KEY = "browserOrigins"
const ORIGINS_KEPT = 2000

/** The one session of Vector's browser. */
export const browserSession = () => session.fromPartition(PARTITION)

const host = (domain: string | undefined) => (domain ?? "").replace(/^\./, "").toLowerCase()

/** Whether a cookie's domain is the site itself or a host of it. */
export function belongs(site: string, domain: string | undefined) {
  const name = host(domain)
  return name === site || name.endsWith(`.${site}`)
}

/** Each site once: a host whose parent has cookies too is listed under the parent, since both are cleared together. */
export function siteList(domains: readonly (string | undefined)[]) {
  const names = [...new Set(domains.map(host).filter(Boolean))].sort()
  return names.filter((name) => !names.some((other) => other !== name && belongs(other, name)))
}

const origins = () => {
  const kept = getStore().get(ORIGINS_KEY)
  return Array.isArray(kept) ? kept.filter((item): item is string => typeof item === "string") : []
}

/** Notes which origins this browser's pages and frames open, so one site can be cleared whole. Call once, at startup. */
export function watchOrigins() {
  app.on("web-contents-created", (_event, contents) => {
    if (contents.session !== session.fromPartition(PARTITION)) return
    contents.on("did-frame-navigate", (_navigated, url) => {
      if (!/^https?:/.test(url) || !URL.canParse(url)) return
      const origin = new URL(url).origin
      const kept = origins()
      if (kept.includes(origin)) return
      getStore().set(ORIGINS_KEY, [...kept, origin].slice(-ORIGINS_KEPT))
    })
  })
}

/** Whether a cookie's domain is part of a whole site: github.io's own is, and someone.github.io is a site apart. */
export const ofSite = (site: string, domain: string | undefined) => ResearchDomain.site(host(domain)) === site

/** Loads the open pages of these sites again, such as after their sign-ins were imported. */
export function reloadSites(sites: readonly string[]) {
  reloadPages(browserSession(), (host) => sites.some((site) => ofSite(site, host)))
}

const reloads: { heard?: (contents: Electron.WebContents) => void } = {}

/** Hears of each page Vector is about to load again here, so that it is not taken for a navigation of the agent's. */
export function onReload(heard: (contents: Electron.WebContents) => void) {
  reloads.heard = heard
}

/**
 * An open page still holds its sign-in and would write it back, so the pages of what was cleared load again. One that
 * answered a form is not reloaded, since that would send the form again: its address is opened anew.
 */
function reloadPages(target: Session, matches: (host: string) => boolean) {
  webContents
    .getAllWebContents()
    .filter((contents) => contents.session === target && !contents.isDestroyed())
    .filter((contents) => /^https?:/.test(contents.getURL()) && matches(new URL(contents.getURL()).hostname))
    .forEach((contents) => {
      reloads.heard?.(contents)
      contents.stop()
      contents.reload()
      if (contents.isWaitingForResponse()) return
      void contents.loadURL(contents.getURL().replace(/#.*$/, "")).catch(() => undefined)
    })
}

export function rememberSignIns() {
  return getStore().get(REMEMBER_KEY) !== false
}

export async function browserSites() {
  const cookies = await session.fromPartition(PARTITION).cookies.get({})
  return { sites: siteList(cookies.map((cookie) => cookie.domain)), remember: rememberSignIns() }
}

export async function setRememberSignIns(remember: boolean) {
  getStore().set(REMEMBER_KEY, remember === true)
  return browserSites()
}

/** Clears one site's cookies and stored data, or, with no site, everything the browser keeps. */
export async function clearBrowserData(site?: string) {
  const target = session.fromPartition(PARTITION)
  if (site === undefined) {
    await target.clearStorageData()
    await target.clearCache()
    await target.clearAuthCache()
    getStore().delete(ORIGINS_KEY)
    reloadPages(target, () => true)
    return browserSites()
  }
  const name = site.trim().toLowerCase()
  const cookies = (await target.cookies.get({})).filter((cookie) => belongs(name, cookie.domain))
  // Never by a name the list did not show: a slip must not clear another site.
  if (cookies.length === 0) throw new Error("Vector's browser keeps nothing for that site.")
  await clearSite(target, cookies, (domain) => belongs(name, domain))
  // Stored pages and pictures cannot be cleared by site.
  await target.clearCache()
  reloadPages(target, (host) => belongs(name, host))
  return browserSites()
}

/** Clears several whole sites, for Remove imported sign-ins. */
export async function clearBrowserSites(sites: readonly string[]) {
  const target = browserSession()
  const cookies = await target.cookies.get({})
  for (const site of sites) {
    const own = cookies.filter((cookie) => ofSite(site, cookie.domain))
    // Also without a cookie left: what its pages stored may hold a sign-in too.
    await clearSite(target, own, (domain) => ofSite(site, domain))
  }
  await target.clearCache()
  reloadSites(sites)
}

async function clearSite(target: Session, cookies: Electron.Cookie[], belongs: (domain: string) => boolean) {
  const urls = cookies.map((cookie) => ({
    name: cookie.name,
    url: `${cookie.secure ? "https" : "http"}://${host(cookie.domain)}${cookie.path ?? "/"}`,
  }))
  await Promise.all(urls.map((cookie) => target.cookies.remove(cookie.url, cookie.name)))
  // A page's other storage is kept by origin, with its port: those a cookie names, and those that were opened.
  const opened = origins().filter((origin) => belongs(new URL(origin).hostname))
  const named = cookies.flatMap((cookie) => [`https://${host(cookie.domain)}`, `http://${host(cookie.domain)}`])
  await Promise.all([...new Set([...named, ...opened])].map((origin) => target.clearStorageData({ origin })))
  // Read again: pages went on opening meanwhile.
  getStore().set(
    ORIGINS_KEY,
    origins().filter((origin) => !opened.includes(origin)),
  )
  await target.cookies.flushStore()
}

/** At startup, before any page loads: with "Remember sign-ins" off, what the last run left is cleared. */
export async function forgetSignIns() {
  if (rememberSignIns()) return
  await session.fromPartition(PARTITION).clearStorageData()
  getStore().delete(ORIGINS_KEY)
}
