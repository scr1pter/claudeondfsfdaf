/**
 * Importing sign-ins from Chrome into Vector's browser, as the desktop app offers it (window.api.importSignins). The
 * main process does the work; a reply holds names, counts and a word for what went wrong, never a cookie.
 */
export type ImportSigninsAPI = {
  /** On a Mac only. Elsewhere Chrome's cookies are locked to Chrome (Windows), or this comes later (Linux). */
  supported: boolean
  /** The imported sites that are still signed in or hold a cookie. Reads nothing of Chrome's. */
  imported: () => Promise<ImportSigninsReply<{ sites: string[] }>>
  listProfiles: () => Promise<ImportSigninsReply<{ profiles: ChromeProfile[] }>>
  listSites: (profile: string) => Promise<ImportSigninsReply<{ sites: ChromeSite[] }>>
  /** Only from a click or a key press. macOS asks for "Chrome Safe Storage" while it runs. */
  importSites: (input: { profile: string; sites: string[] }) => Promise<ImportSigninsReply<{ sites: ImportedSite[] }>>
  /** Signs Vector's browser out of every imported site, and takes back the rules the import set for them. */
  removeImported: () => Promise<ImportSigninsReply<{ removed: number }>>
}

/** `setting` comes with "rules" where a setting of the person's own is in the way, such as agent.build.permission. */
export type ImportSigninsReply<T> = ({ ok: true } & T) | { ok: false; reason: ImportSigninsProblem; setting?: string }

export type ChromeProfile = { id: string; name: string }

export type ChromeSite = {
  site: string
  cookies: number
  /** One of Google's own, which may stop accepting an imported sign-in soon. */
  mayAskAgain: boolean
}

export type ImportedSite =
  | { site: string; ok: true }
  /**
   * gone: Chrome no longer has a cookie for it that counts. unreadable: a cookie did not open. refused: Vector's
   * browser did not take one. The site keeps what it had in Vector's browser.
   */
  | { site: string; ok: false; reason: "gone" | "unreadable" | "refused" }

/**
 * Why nothing was done. unsupported: not a Mac. missing: no Chrome, no such profile, or no key of Chrome's in the
 * Keychain. locked: the system does not let Vector read Chrome's file. format: the file is not one Vector knows.
 * refused: the person or macOS said no in the Keychain. temporary: Vector's browser is set not to remember sign-ins.
 * unsealed: this build does not encrypt its cookies. rules: the sites could not be set to ask first. cleared: the
 * browsing data was cleared while the import waited. busy: another import is running.
 */
export type ImportSigninsProblem =
  | "unsupported"
  | "missing"
  | "locked"
  | "format"
  | "refused"
  | "temporary"
  | "unsealed"
  | "rules"
  | "cleared"
  | "busy"
  | "failed"

/** The import, where this window has one: the desktop app of this version or later. */
export const importSigninsApi = () =>
  (globalThis.window as unknown as { api?: { importSignins?: ImportSigninsAPI } } | undefined)?.api?.importSignins

/**
 * Every address a site's cookies can go to, as the patterns of its browser rules: the site and its subdomains, over
 * http too, and on other ports. The first is the site itself.
 */
export const siteAddresses = (site: string) => [
  `https://${site}`,
  `https://*.${site}`,
  `http://${site}`,
  `http://*.${site}`,
  `*://${site}:*`,
  `*://*.${site}:*`,
]
