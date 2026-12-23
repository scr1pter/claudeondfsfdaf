import { app, session, type IpcMainInvokeEvent } from "electron"
import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { rm } from "node:fs/promises"
import path from "node:path"
import { createSigninImport } from "."
import type { ServerReadyData } from "../../preload/types"
import { closeAllBrowsers } from "../browser-agent"
import { remembersSignIns, SAVED_PARTITION } from "../browser-profile"
import { getStore } from "../store"
import { IMPORTED_SIGNINS_KEY } from "../store-keys"
import { setToAsk } from "./ask"
import { holdsSealed, type OpenDatabase } from "./chrome"
import { chromePassword } from "./keychain"

type Handle = <T extends unknown[], R>(channel: string, listener: (event: IpcMainInvokeEvent, ...args: T) => R) => void

/** The import's calls for Vector's own windows. `handle` refuses any other page (ipc.ts, assertTrustedRenderer). */
export function registerSigninImport(handle: Handle, engine: () => Promise<ServerReadyData>) {
  const scratch = path.join(app.getPath("userData"), "import-signins")
  // What a crash during an import left behind.
  void rm(scratch, { recursive: true, force: true }).catch(() => undefined)
  const signins = electronSigninImport({ scratch, engine })
  handle("import-signins-imported", () => signins.imported())
  handle("import-signins-profiles", () => signins.listProfiles())
  handle("import-signins-sites", (_event, profile: string) => signins.listSites(profile))
  handle("import-signins-import", (_event, input: { profile: string; sites: string[] }) => signins.importSites(input))
  handle("import-signins-remove", () => signins.removeImported())
}

/** Drops the names of the imported sites. Clear browsing data does this as it removes their cookies. */
export const forgetImported = () => getStore().delete(IMPORTED_SIGNINS_KEY)

/** The import on Electron's own session, SQLite and the Mac's Keychain. The smoke test replaces the last three parts. */
export function electronSigninImport(
  input: { scratch: string; engine: () => Promise<ServerReadyData> },
  parts: Partial<Parameters<typeof createSigninImport>[0]> = {},
) {
  // Asked for when it is needed: Bun, which runs the unit tests, has no node:sqlite.
  const open: OpenDatabase = (file) => new (process.getBuiltinModule("node:sqlite").DatabaseSync)(file)
  const browser = () => session.fromPartition(SAVED_PARTITION)
  return createSigninImport({
    platform: process.platform,
    chrome: { root: path.join(app.getPath("appData"), "Google", "Chrome"), scratch: input.scratch, open },
    password: () => chromePassword(),
    remembers: remembersSignIns,
    jar: () => browser().cookies,
    sealed: () => sealsCookies(browser(), input.scratch, open),
    ask: async (sites) => setToAsk(await input.engine(), sites),
    close: closeAllBrowsers,
    clear: (origins) =>
      browser().clearData({
        origins,
        dataTypes: ["cache", "fileSystems", "indexedDB", "localStorage", "serviceWorkers", "webSQL"],
      }),
    record: {
      read: () => {
        const sites = getStore().get(IMPORTED_SIGNINS_KEY)
        return Array.isArray(sites) ? sites.filter((site) => typeof site === "string") : []
      },
      write: (sites) => getStore().set(IMPORTED_SIGNINS_KEY, sites),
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
