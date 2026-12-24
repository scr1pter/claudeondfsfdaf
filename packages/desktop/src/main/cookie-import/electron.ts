import { app, type IpcMainInvokeEvent } from "electron"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { rm } from "node:fs/promises"
import path from "node:path"
import { createSigninImport } from "."
import type { ServerReadyData } from "../../preload/types"
import { forgetApprovals, loadsAgain } from "../browser-agent"
import {
  belongs,
  browserSession,
  clearBrowserSites,
  ofSite,
  onReload,
  reloadSites,
  rememberSignIns,
} from "../browser-data"
import { getStore } from "../store"
import { IMPORTED_SIGNINS_KEY, IMPORTED_SIGNINS_STORE } from "../store-keys"
import { setToAsk, split, takeBack, type Added } from "./ask"
import { holdsSealed, type OpenDatabase } from "./chrome"
import { chromePassword } from "./keychain"
import { keepToOwnPages } from "./own-pages"

const savedSites = () => {
  const saved = getStore().get(IMPORTED_SIGNINS_KEY)
  return Array.isArray(saved) ? saved.filter((site): site is string => typeof site === "string") : []
}

/** Saves the imported sites' names, and holds Vector's browser to them from its next request on. */
function saveSites(sites: readonly string[]) {
  getStore().set(IMPORTED_SIGNINS_KEY, sites)
  keepToOwnPages(browserSession(), new Set(sites))
}

// The rules earlier imports added and none took back since. A file of its own, since it can hold thousands.
const savedRules = () => split((getStore(IMPORTED_SIGNINS_STORE).get("rules") ?? {}) as Added, []).others
const saveRules = (rules: Added) => getStore(IMPORTED_SIGNINS_STORE).set("rules", rules)

// `cleared` changes when Clear browsing data starts and when it is done, `written` when an import names its sites.
const state = { cleared: 0, written: 0 }

type Handle = <T extends unknown[], R>(channel: string, listener: (event: IpcMainInvokeEvent, ...args: T) => R) => void

/** The import's calls for Vector's own windows. `handle` refuses any other page (ipc.ts, assertTrustedRenderer). */
export function registerSigninImport(handle: Handle, engine: () => Promise<ServerReadyData>) {
  const scratch = path.join(app.getPath("userData"), "import-signins")
  // What a crash during an import left behind.
  void rm(scratch, { recursive: true, force: true }).catch(() => undefined)
  onReload(loadsAgain)
  const signins = electronSigninImport({ scratch, engine })
  handle("import-signins-imported", () => signins.imported())
  handle("import-signins-profiles", () => signins.listProfiles())
  handle("import-signins-sites", (_event, profile: string) => signins.listSites(profile))
  handle("import-signins-import", (_event, input: { profile: string; sites: string[] }) => signins.importSites(input))
  handle("import-signins-remove", () => signins.removeImported())
}

/**
 * Clear browsing data also drops the names of the imported sites it signs out of, and clearing one site drops that
 * one's. It counts before it starts and when it is done: an import that waits or begins meanwhile keeps nothing.
 */
export async function clearWithImported<T>(clear: () => Promise<T>, site?: string) {
  const { written } = state
  state.cleared += 1
  const before = await browserSession().cookies.get({})
  const kept = await clear()
  state.cleared += 1
  // Not by what is there now: the pages that load again get cookies anew, without the sign-in. Only an import that was
  // done meanwhile is known by its cookies.
  const cookies =
    state.written === written
      ? before.filter((cookie) => site !== undefined && !belongs(site.trim().toLowerCase(), cookie.domain))
      : await browserSession().cookies.get({})
  saveSites(savedSites().filter((name) => cookies.some((cookie) => ofSite(name, cookie.domain))))
  return kept
}

/** The import on Electron's own session, SQLite and the Mac's Keychain. The smoke test replaces the last three parts. */
export function electronSigninImport(
  input: { scratch: string; engine: () => Promise<ServerReadyData> },
  parts: Partial<Parameters<typeof createSigninImport>[0]> = {},
) {
  // Asked for when it is needed: Bun, which runs the unit tests, has no node:sqlite.
  const open: OpenDatabase = (file) => new (process.getBuiltinModule("node:sqlite").DatabaseSync)(file)
  // Before a page of Vector's browser can load.
  keepToOwnPages(browserSession(), new Set(savedSites()))
  return createSigninImport({
    platform: process.platform,
    chrome: { root: path.join(app.getPath("appData"), "Google", "Chrome"), scratch: input.scratch, open },
    password: () => chromePassword(),
    remembers: rememberSignIns,
    jar: () => browserSession().cookies,
    sealed: () => sealsCookies(browserSession(), input.scratch, open),
    ask: async (sites) => {
      const result = await setToAsk(await input.engine(), sites)
      const saved = savedRules()
      saveRules({
        browser_external: { ...saved.browser_external, ...result.added.browser_external },
        browser_interact: { ...saved.browser_interact, ...result.added.browser_interact },
      })
      return result.allowedBy
    },
    unask: async (sites) => {
      const rules = split(savedRules(), sites)
      if (Object.values(rules.own).every((own) => Object.keys(own).length === 0)) return
      await takeBack(await input.engine(), rules.own)
      saveRules(rules.others)
    },
    unapprove: (sites) => forgetApprovals((host) => sites.some((site) => ofSite(site, host))),
    reload: reloadSites,
    clear: clearBrowserSites,
    cleared: () => state.cleared,
    record: {
      read: savedSites,
      write: (sites) => {
        state.written += 1
        saveSites(sites)
      },
    },
    ...parts,
  })
}

// Writes a made-up cookie and looks at what reached the disk, since Electron has no way to ask whether its cookies are
// sealed: a development build's are not.
async function sealsCookies(browser: Electron.Session, scratch: string, open: OpenDatabase) {
  const name = `vector-check-${randomUUID()}`
  const url = "https://check.vector.invalid/"
  await browser.cookies.set({ url, name, value: "check", secure: true, expirationDate: Date.now() / 1000 + 3600 })
  try {
    await browser.cookies.flushStore()
    const folder = browser.getStoragePath()
    const file = folder
      ? [path.join(folder, "Network", "Cookies"), path.join(folder, "Cookies")].find((item) => existsSync(item))
      : undefined
    return file ? await holdsSealed(file, scratch, open, name) : false
  } finally {
    await browser.cookies.remove(url, name)
  }
}
