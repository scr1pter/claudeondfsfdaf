import type {
  ImportedSite,
  ImportSigninsAPI,
  ImportSigninsProblem,
  ImportSigninsReply,
} from "../../../../app/src/features/browser-agent/import-signins"
import {
  chromeKey,
  ImportProblem,
  readCookies,
  readProfiles,
  readSites,
  siteOf,
  unseal,
  type ChromeFiles,
  type SealedCookie,
} from "./chrome"

// Importing sign-ins from Chrome into Vector's own browser, on a Mac: cookies only, only the sites a person ticked, once
// per press of Import. Cookie values never leave this process: a reply holds profile and site names, counts and a word
// for what went wrong, and nothing here is logged. The engine's browser bridge has no command for any of it.

export type SigninJar = Pick<Electron.Cookies, "get" | "set" | "remove" | "flushStore">

export type SigninImportDeps = {
  platform: NodeJS.Platform
  chrome: ChromeFiles
  /** Chrome's password from the Keychain. macOS asks the person first. */
  password: () => Promise<string>
  /** The cookies of Vector's own browser. */
  jar: () => SigninJar
  /** Whether Vector's browser is set to remember sign-ins. */
  remembers: () => boolean
  /** Whether Vector's browser seals the cookies it saves. Without that, nothing is imported. */
  sealed: () => Promise<boolean>
  /** Sets the sites to ask before the agent uses them. False when that did not take. */
  ask: (sites: readonly string[]) => Promise<boolean>
  /** Closes the pages Vector's browser has open, one of which could write its sign-in back. */
  close: () => void
  /** Deletes what else these addresses keep in Vector's browser, such as local storage. */
  clear: (origins: string[]) => Promise<void>
  /** The names of the imported sites. */
  record: { read: () => string[]; write: (sites: string[]) => void }
  now?: () => number
}

type Opened = Omit<SealedCookie, "plain" | "sealed" | "bound"> & { value: string }

export function createSigninImport(deps: SigninImportDeps): Omit<ImportSigninsAPI, "supported"> {
  const state: { importing: boolean; queue: Promise<unknown> } = { importing: false, queue: Promise.resolve() }
  const now = () => deps.now?.() ?? Date.now()

  // One at a time: each read has the scratch folder to itself. A failure becomes a word, and its own text goes nowhere.
  const reply = <T extends object>(run: () => Promise<T>): Promise<ImportSigninsReply<T>> => {
    const turn = state.queue.then(run).then(
      (value) => ({ ok: true as const, ...value }),
      (error: unknown) => ({
        ok: false as const,
        reason: error instanceof ImportProblem ? error.reason : ("failed" as ImportSigninsProblem),
      }),
    )
    state.queue = turn
    return turn
  }
  const onChrome = <T extends object>(run: () => Promise<T>) =>
    reply(async () => {
      if (deps.platform !== "darwin") throw new ImportProblem("unsupported")
      if (!deps.remembers()) throw new ImportProblem("temporary")
      return run()
    })

  // The recorded sites that still have a cookie: a site signed out or cleared by any other way is no longer listed.
  const imported = async () => {
    const jar = deps.jar()
    const listed = await Promise.all(
      deps.record.read().map(async (site) => ((await held(jar, site)).length > 0 ? [site] : [])),
    )
    return listed.flat()
  }

  // Sets the sites to ask, then writes their cookies. Returns the ones Vector's browser took.
  const write = async (ready: { site: string; cookies: Opened[] }[]) => {
    const written = new Set<string>()
    if (ready.length === 0) return written
    const names = ready.map((item) => item.site)
    if (!(await deps.ask(names).catch(() => false))) throw new ImportProblem("rules")
    // Named before they are written, so Remove still finds them if Vector stops halfway.
    const before = await imported()
    deps.record.write([...new Set([...before, ...names])])
    const jar = deps.jar()
    for (const item of ready) if (await replace(jar, item.site, item.cookies)) written.add(item.site)
    await jar.flushStore()
    deps.record.write([...new Set([...before, ...written])])
    return written
  }

  return {
    imported: () => reply(async () => ({ sites: await imported() })),
    listProfiles: () => onChrome(async () => ({ profiles: await readProfiles(deps.chrome.root) })),
    listSites: (profile) =>
      onChrome(async () => ({ sites: await readSites(deps.chrome, requireText(profile), now()) })),
    importSites: async (input) => {
      if (state.importing) return { ok: false, reason: "busy" }
      state.importing = true
      return onChrome(async () => {
        const profile = requireText(input?.profile)
        const sites = requireSites(input?.sites)
        // Checked by looking at what the browser really writes, so an unencrypted build can never take a sign-in in.
        if (!(await deps.sealed())) throw new ImportProblem("unsealed")
        const cookies = Map.groupBy(await readCookies(deps.chrome, profile, sites, now()), (cookie) =>
          siteOf(cookie.host),
        )
        // With nothing to open, macOS has nothing to ask.
        const key = cookies.size > 0 ? chromeKey(await deps.password()) : undefined
        const opened = sites.map((site) => ({ site, cookies: key && open(cookies.get(site) ?? [], key) }))
        key?.fill(0)
        const written = await write(
          opened.flatMap((item) => (item.cookies ? [{ ...item, cookies: item.cookies }] : [])),
        )
        return {
          sites: opened.map((item): ImportedSite => {
            if (written.has(item.site)) return { site: item.site, ok: true }
            if (item.cookies) return { site: item.site, ok: false, reason: "refused" }
            return { site: item.site, ok: false, reason: cookies.has(item.site) ? "unreadable" : "gone" }
          }),
        }
      }).finally(() => {
        state.importing = false
      })
    },
    removeImported: () =>
      reply(async () => {
        const jar = deps.jar()
        const sites = deps.record.read()
        deps.close()
        const left: string[] = []
        for (const site of sites) {
          const cookies = await held(jar, site)
          await remove(jar, cookies)
          const hosts = new Set([site, `www.${site}`, ...cookies.map((cookie) => bare(cookie.domain))])
          await deps.clear([...hosts].flatMap((host) => [`https://${host}`, `http://${host}`]))
          if ((await held(jar, site)).length > 0) left.push(site)
        }
        await jar.flushStore()
        deps.record.write(left)
        if (left.length > 0) throw new ImportProblem("failed")
        return { removed: sites.length }
      }),
  }
}

// Every cookie of a site, or undefined when one a sign-in may need does not open. Cookies a page's own script may read
// (not httpOnly) are rarely the sign-in, so one of those that does not open is left out.
function open(cookies: readonly SealedCookie[], key: Buffer) {
  const opened = cookies.map((cookie) => ({ cookie, value: unseal(cookie, key) }))
  if (opened.some((item) => item.value === undefined && item.cookie.httpOnly)) return
  const read = opened.flatMap(({ cookie, value }): Opened[] => (value === undefined ? [] : [{ ...cookie, value }]))
  return read.length > 0 ? read : undefined
}

// Puts a site's cookies in place of the ones Vector's browser had, so two accounts never mix. When one a sign-in may
// need is refused, the site gets back what it had.
async function replace(jar: SigninJar, site: string, cookies: readonly Opened[]) {
  const before = await held(jar, site)
  await remove(jar, before)
  const kept = await Promise.all(cookies.map((cookie) => put(jar, cookie).then((ok) => ok || !cookie.httpOnly)))
  if (kept.every(Boolean) && (await held(jar, site)).length > 0) return true
  await remove(jar, await held(jar, site))
  await Promise.all(
    before.map((cookie) =>
      put(jar, {
        host: bare(cookie.domain),
        subdomains: !cookie.hostOnly,
        name: cookie.name,
        value: cookie.value,
        path: cookie.path ?? "/",
        secure: cookie.secure === true,
        httpOnly: cookie.httpOnly === true,
        sameSite: cookie.sameSite,
        ...(cookie.expirationDate === undefined ? {} : { expires: cookie.expirationDate }),
      }),
    ),
  )
  return false
}

const put = (jar: SigninJar, cookie: Opened) =>
  jar
    .set({
      url: `https://${cookie.host}/`,
      name: cookie.name,
      value: cookie.value,
      path: cookie.path,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      sameSite: cookie.sameSite,
      ...(cookie.subdomains ? { domain: `.${cookie.host}` } : {}),
      ...(cookie.expires === undefined ? {} : { expirationDate: cookie.expires }),
    })
    .then(
      () => true,
      () => false,
    )

// A site's own cookies, its subdomains' included. Electron's domain filter gives what one address would be sent, which
// leaves out the subdomains' own and adds the ones of a name it shares.
const held = async (jar: SigninJar, site: string) =>
  (await jar.get({})).filter((cookie) => siteOf(bare(cookie.domain)) === site)

const remove = (jar: SigninJar, cookies: readonly Electron.Cookie[]) =>
  Promise.all(
    cookies.map((cookie) =>
      jar.remove(`${cookie.secure ? "https" : "http"}://${bare(cookie.domain)}${cookie.path ?? "/"}`, cookie.name),
    ),
  )

const bare = (domain: string | undefined) => (domain ?? "").replace(/^\./, "")

function requireText(value: unknown) {
  if (typeof value !== "string" || !value) throw new ImportProblem("failed")
  return value
}

// What the window sends: site names, each its own whole site, so no word such as "com" can stand for many.
function requireSites(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) throw new ImportProblem("failed")
  if (!value.every((site): site is string => typeof site === "string" && site !== "" && siteOf(site) === site))
    throw new ImportProblem("failed")
  return [...new Set(value)]
}
