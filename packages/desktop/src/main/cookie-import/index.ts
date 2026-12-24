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
  wholeSite,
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
  /**
   * Sets the sites to ask before the agent uses them. Gives the setting that allows one all the same, if any, and what
   * takes back the rules it has just added for some of them.
   */
  ask: (sites: readonly string[]) => Promise<{
    allowedBy?: string
    undo: (sites: readonly string[]) => Promise<void>
  }>
  /** Takes back the rules this import or an earlier one added for the sites that pass. */
  unask: (signedOut: (site: string) => boolean) => Promise<void>
  /** Takes back what the agent was allowed for these sites in pages that are open now. */
  unapprove: (sites: readonly string[]) => void
  /** Loads the open pages of these sites again: one could write its old sign-in back. */
  reload: (sites: readonly string[]) => void
  /** Clears all that Vector's browser keeps of these sites, as its own list of sites does. */
  clear: (sites: readonly string[]) => Promise<void>
  /** How often everything Vector's browser keeps was cleared. An import that waited meanwhile writes nothing. */
  cleared: () => number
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
        ...(error instanceof ImportProblem && error.setting ? { setting: error.setting } : {}),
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

  // The recorded sites that still have a cookie. A site cleared some other way is dropped, so that signing in to it by
  // hand later does not count as imported.
  const imported = async () => {
    const sites = deps.record.read()
    if (sites.length === 0) return sites
    const kept = await held(deps.jar())
    const still = sites.filter((site) => kept.has(site))
    if (still.length < sites.length) deps.record.write(still)
    return still
  }

  // Sets the sites to ask, then writes their cookies. Returns the ones Vector's browser took.
  const write = async (ready: { site: string; cookies: Opened[] }[], cleared: number) => {
    if (ready.length === 0) return new Set<string>()
    const names = ready.map((item) => item.site)
    const asked = await deps.ask(names).catch(() => {
      throw new ImportProblem("rules")
    })
    return writeAsked(names, ready, cleared, asked.allowedBy).finally(() => {
      // Only this import's own rules: an earlier one's may stand before a sign-in made by hand since. A rule that
      // cannot be taken back only goes on asking.
      const record = new Set(deps.record.read())
      return asked.undo(names.filter((site) => !record.has(site))).catch(() => undefined)
    })
  }
  const writeAsked = async (
    names: string[],
    ready: { site: string; cookies: Opened[] }[],
    cleared: number,
    allowedBy: string | undefined,
  ) => {
    if (allowedBy !== undefined) throw new ImportProblem("rules", allowedBy)
    const before = await imported()
    if (deps.cleared() !== cleared) throw new ImportProblem("cleared")
    deps.unapprove(names)
    // Named before they are written, so Remove still finds them if Vector stops halfway.
    deps.record.write([...new Set([...before, ...names])])
    const jar = deps.jar()
    const written = await replace(jar, ready)
    await jar.flushStore()
    // Cleared while it wrote: what it put there goes as well.
    if (deps.cleared() !== cleared) {
      await deps.clear(names)
      await imported()
      throw new ImportProblem("cleared")
    }
    deps.record.write([...new Set([...before, ...written])])
    deps.reload(names)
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
      const cleared = deps.cleared()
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
        const opened = openAll(sites, cookies, key)
        const written = await write(
          opened.flatMap((item) => (item.cookies ? [{ ...item, cookies: item.cookies }] : [])),
          cleared,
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
        const sites = deps.record.read()
        await deps.clear(sites)
        const kept = await held(deps.jar())
        const left = sites.filter((site) => kept.has(site))
        deps.record.write(left)
        // Also for sites cleared some other way since. One that is signed in to again goes on asking.
        await deps.unask((site) => !kept.has(site)).catch(() => undefined)
        if (left.length > 0) throw new ImportProblem("failed")
        return { removed: sites.length }
      }),
  }
}

// The sites' cookies, opened, with the key wiped after it, also when opening fails.
function openAll(sites: readonly string[], cookies: ReadonlyMap<string, SealedCookie[]>, key: Buffer | undefined) {
  try {
    return sites.map((site) => ({ site, cookies: key && open(cookies.get(site) ?? [], key) }))
  } finally {
    key?.fill(0)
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

// Puts the sites' cookies in place of the ones Vector's browser had, so two accounts never mix. When one a sign-in may
// need is refused, the site gets back what it had. Returns the sites that took. The browser gives all its cookies at
// once or those of one address, so they are read once before and once after, however many sites there are.
async function replace(jar: SigninJar, ready: readonly { site: string; cookies: readonly Opened[] }[]) {
  const before = await held(jar)
  const taken = new Set<string>()
  for (const item of ready) {
    await remove(jar, before.get(item.site))
    const kept = await Promise.all(item.cookies.map((cookie) => put(jar, cookie).then((ok) => ok || !cookie.httpOnly)))
    if (kept.every(Boolean)) taken.add(item.site)
  }
  const after = await held(jar)
  const written = new Set([...taken].filter((site) => after.has(site)))
  for (const { site } of ready) {
    if (written.has(site)) continue
    await remove(jar, after.get(site))
    await Promise.all((before.get(site) ?? []).map((cookie) => put(jar, asOpened(cookie))))
  }
  return written
}

const asOpened = (cookie: Electron.Cookie): Opened => ({
  host: bare(cookie.domain),
  subdomains: !cookie.hostOnly,
  name: cookie.name,
  value: cookie.value,
  path: cookie.path ?? "/",
  secure: cookie.secure === true,
  httpOnly: cookie.httpOnly === true,
  sameSite: cookie.sameSite,
  ...(cookie.expirationDate === undefined ? {} : { expires: cookie.expirationDate }),
})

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

// Each site's own cookies, its subdomains' included. Electron's domain filter gives what one address would be sent,
// which leaves out the subdomains' own and adds the ones of a name it shares.
const held = async (jar: SigninJar): Promise<ReadonlyMap<string, Electron.Cookie[]>> =>
  Map.groupBy(await jar.get({}), (cookie) => siteOf(bare(cookie.domain)))

const remove = (jar: SigninJar, cookies: readonly Electron.Cookie[] = []) =>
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
  if (!value.every((site): site is string => typeof site === "string" && site !== "" && wholeSite(site)))
    throw new ImportProblem("failed")
  return [...new Set(value)]
}
