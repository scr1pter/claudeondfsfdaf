// What the agent browser keeps on this computer: which sites have cookies, clearing one or all of them, and whether
// sign-ins outlive Vector. Only Vector's own browser profile is ever read or cleared here.
import { session, type Session } from "electron"
import { getStore } from "./store"

const PARTITION = "persist:vector-browser"
const REMEMBER_KEY = "browserRememberSignIns"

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
    return browserSites()
  }
  const name = site.trim().toLowerCase()
  const cookies = (await target.cookies.get({})).filter((cookie) => belongs(name, cookie.domain))
  // Never by a name the list did not show: a slip must not clear another site.
  if (cookies.length === 0) throw new Error("Vector's browser keeps nothing for that site.")
  await clearSite(target, cookies)
  return browserSites()
}

async function clearSite(target: Session, cookies: Electron.Cookie[]) {
  const urls = cookies.map((cookie) => ({
    name: cookie.name,
    url: `${cookie.secure ? "https" : "http"}://${host(cookie.domain)}${cookie.path ?? "/"}`,
  }))
  await Promise.all(urls.map((cookie) => target.cookies.remove(cookie.url, cookie.name)))
  // A page's other storage is kept by origin, which a cookie names only up to its port.
  const origins = [...new Set(cookies.map((cookie) => host(cookie.domain)))].flatMap((name) => [
    `https://${name}`,
    `http://${name}`,
  ])
  await Promise.all(origins.map((origin) => target.clearStorageData({ origin })))
  await target.cookies.flushStore()
}

/** At startup, before any page loads: with "Remember sign-ins" off, what the last run left is cleared. */
export async function forgetSignIns() {
  if (rememberSignIns()) return
  await session.fromPartition(PARTITION).clearStorageData()
}
