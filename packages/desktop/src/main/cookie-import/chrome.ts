import { ResearchDomain } from "@vectordevai/core/research/domain"
import { createDecipheriv, createHash, pbkdf2Sync, randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { chmod, copyFile, mkdir, readFile, rm } from "node:fs/promises"
import { isIP } from "node:net"
import path from "node:path"
import type { ImportSigninsProblem } from "../../../../app/src/features/browser-agent/import-signins"
import { isLocalBrowserUrl } from "../browser-navigation-policy"

// Reads Google Chrome's profiles and cookies on a Mac. Chrome's own files are never opened: each read takes a private
// copy, which is gone when the read ends. Values stay sealed until `unseal`, and no error here carries one.

/** Why nothing could be read or imported. It holds a word for the window and nothing else. */
export class ImportProblem extends Error {
  constructor(
    readonly reason: ImportSigninsProblem,
    /** The name of the setting that stands in the way, where one does. */
    readonly setting?: string,
  ) {
    super(`Import stopped: ${reason}`)
  }
}

/** What reading needs of a SQLite library: Node's in the app, Bun's in tests. */
export type Database = {
  prepare(sql: string): { all(...params: string[]): unknown[] }
  close(): void
}
export type OpenDatabase = (file: string) => Database

/** One cookie as Chrome stores it, its value still sealed. */
export type SealedCookie = {
  /** Without the leading dot. */
  host: string
  /** Sent to the host's subdomains too. */
  subdomains: boolean
  name: string
  path: string
  /** Seconds since 1970; undefined for one that ends with the browser. */
  expires?: number
  secure: boolean
  httpOnly: boolean
  sameSite: "unspecified" | "no_restriction" | "lax" | "strict"
  plain: string
  sealed: Uint8Array
  /** The host is part of what was sealed (Chrome 130 and later). */
  bound: boolean
}

const COLUMNS = ["host_key", "name", "value", "encrypted_value", "path", "expires_utc", "has_expires", "is_secure"]
const SAME_SITE = { 0: "no_restriction", 1: "lax", 2: "strict" } as const
// Chrome counts from 1601.
const EPOCH = 11_644_473_600
// The first cookie file version whose sealed values start with a hash of their host.
const BOUND_VERSION = 24
// Chrome may write while its file is copied, so a copy that does not open is taken again.
const COPIES = 3
const GOOGLE = new Set(["youtube.com", "gmail.com", "googlemail.com", "blogger.com", "android.com", "withgoogle.com"])

/** The site a cookie's host belongs to, as the list names it: github.com for gist.github.com. */
export const siteOf = (host: string) => ResearchDomain.site(host)

/**
 * Whether a name stands for one whole site: not a part of one, nor a name whose parts belong to different people, such
 * as github.io or com.
 */
export const wholeSite = (site: string) => siteOf(site) === site && (isIP(site) === 4 || siteOf(`www.${site}`) === site)

/** Google ties its sign-ins to one browser first, so an imported one may stop working soon. */
export const mayAskAgain = (site: string) => GOOGLE.has(site) || /^google\.[a-z.]+$/.test(site)

/** Chrome's profiles, by the name the person gave them. Ids are folder names Chrome lists, never a path. */
export async function readProfiles(root: string) {
  const text = await readFile(path.join(root, "Local State"), "utf8").catch((error: unknown) => {
    throw new ImportProblem(unreachable(error))
  })
  const state = parse(text)
  const listed = record(record(record(state).profile).info_cache)
  const found = Object.entries(listed)
    .filter(([id]) => /^[A-Za-z0-9][A-Za-z0-9 _-]*$/.test(id) && cookieFile(root, id))
    .map(([id, info]) => ({ id, name: words(record(info).name) || id, account: words(record(info).user_name) }))
  // Two profiles of one name are told apart by their account, or by Chrome's own name for the folder.
  return found.map((item) => ({
    id: item.id,
    name: found.some((other) => other !== item && other.name === item.name)
      ? `${item.name} (${item.account || item.id})`
      : item.name,
  }))
}

const cookieFile = (root: string, profile: string) =>
  [path.join(root, profile, "Network", "Cookies"), path.join(root, profile, "Cookies")].find((file) => existsSync(file))

/** Runs `use` on a private copy of a cookie file. The copy is deleted when it ends, however it ends. */
export async function withCopy<T>(file: string, scratch: string, use: (copy: string) => T | Promise<T>): Promise<T> {
  // What a crash left behind goes too: nothing else keeps files here.
  await rm(scratch, { recursive: true, force: true })
  try {
    const folder = path.join(scratch, randomUUID())
    await mkdir(folder, { recursive: true, mode: 0o700 })
    const copy = path.join(folder, "Cookies")
    // The two side files hold a change Chrome has not finished writing, and are usually absent.
    for (const suffix of ["", "-journal", "-wal"]) {
      if (suffix && !existsSync(file + suffix)) continue
      await copyFile(file + suffix, copy + suffix).catch((error: unknown) => {
        if (suffix && code(error) === "ENOENT") return
        throw new ImportProblem(unreachable(error))
      })
      if (existsSync(copy + suffix)) await chmod(copy + suffix, 0o600)
    }
    return await use(copy)
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

export type ChromeFiles = { root: string; scratch: string; open: OpenDatabase }

/** The sites with a cookie that still counts, and how many each has. Nothing is unsealed. */
export function readSites(files: ChromeFiles, profile: string, now: number) {
  return read(files, profile, (database, columns) => {
    const counts = new Map<string, number>()
    for (const row of rows(
      database,
      `SELECT host_key, count(*) AS cookies FROM cookies WHERE ${live(columns, now)} GROUP BY host_key`,
    )) {
      const site = importable(words(row.host_key))
      if (site) counts.set(site, (counts.get(site) ?? 0) + Number(row.cookies))
    }
    return [...counts]
      .map(([site, cookies]) => ({ site, cookies, mayAskAgain: mayAskAgain(site) }))
      .sort((a, b) => a.site.localeCompare(b.site))
  })
}

/** The cookies of the chosen sites that still count, sealed. No other site's row leaves the file. */
export function readCookies(files: ChromeFiles, profile: string, sites: readonly string[], now: number) {
  const chosen = new Set(sites)
  return read(files, profile, (database, columns) => {
    const bound = Number(rows(database, "SELECT value FROM meta WHERE key = 'version'")[0]?.value ?? 0) >= BOUND_VERSION
    const optional = (name: string) => (columns.has(name) ? name : `NULL AS ${name}`)
    return rows(database, "SELECT DISTINCT host_key FROM cookies")
      .map((row) => words(row.host_key))
      .filter((host) => chosen.has(importable(host) ?? ""))
      .flatMap((host) =>
        rows(
          database,
          `SELECT name, value, encrypted_value, path, expires_utc / 1000000 AS expires, has_expires, is_secure,
             ${optional("is_httponly")}, ${optional("samesite")}
           FROM cookies WHERE host_key = ? AND ${live(columns, now)}`,
          host,
        ).map(
          (row): SealedCookie => ({
            host: host.replace(/^\./, ""),
            subdomains: host.startsWith("."),
            name: words(row.name),
            path: words(row.path) || "/",
            ...(Number(row.has_expires) ? { expires: Number(row.expires) - EPOCH } : {}),
            secure: Number(row.is_secure) === 1,
            httpOnly: Number(row.is_httponly) === 1,
            sameSite: SAME_SITE[Number(row.samesite ?? -1) as keyof typeof SAME_SITE] ?? "unspecified",
            plain: words(row.value),
            sealed: row.encrypted_value instanceof Uint8Array ? row.encrypted_value : new Uint8Array(),
            bound,
          }),
        ),
      )
  })
}

/** Whether a cookie file holds this cookie sealed, with nothing readable beside it. */
export const holdsSealed = (file: string, scratch: string, open: OpenDatabase, name: string) =>
  withCopy(file, scratch, (copy) => {
    const database = open(copy)
    try {
      const [row] = rows(database, "SELECT value, length(encrypted_value) AS sealed FROM cookies WHERE name = ?", name)
      return row !== undefined && row.value === "" && Number(row.sealed) > 0
    } finally {
      database.close()
    }
  })

/** The key Chrome seals its cookies with on a Mac, from its password in the Keychain. */
export const chromeKey = (password: string) => pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1")

/** A cookie's value, or undefined when this key or this format does not open it. */
export function unseal(cookie: SealedCookie, key: Buffer) {
  if (cookie.sealed.length === 0) return cookie.plain
  const sealed = Buffer.from(cookie.sealed)
  // "v10" is the only format Chrome writes on a Mac. Another one is not guessed at.
  if (sealed.subarray(0, 3).toString("latin1") !== "v10") return
  const opened = open(sealed.subarray(3), key)
  if (!opened) return
  const host = createHash("sha256")
    .update(cookie.subdomains ? `.${cookie.host}` : cookie.host)
    .digest()
  if (cookie.bound && !opened.subarray(0, host.length).equals(host)) return
  const value = cookie.bound ? opened.subarray(host.length) : opened
  const text = value.toString("utf8")
  return Buffer.from(text).equals(value) ? text : undefined
}

function open(sealed: Buffer, key: Buffer) {
  if (sealed.length === 0 || sealed.length % 16 !== 0) return
  const decipher = createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, " "))
  try {
    return Buffer.concat([decipher.update(sealed), decipher.final()])
  } catch {
    // A wrong key shows as bad padding.
    return
  }
}

// Opens a fresh copy, again when Chrome was writing as it was made.
async function read<T>(
  files: ChromeFiles,
  profile: string,
  use: (database: Database, columns: ReadonlySet<string>) => T,
): Promise<T> {
  if (!(await readProfiles(files.root)).some((item) => item.id === profile)) throw new ImportProblem("missing")
  for (let copies = 1; ; copies++) {
    const file = cookieFile(files.root, profile)
    if (!file) throw new ImportProblem("missing")
    const result = await withCopy(file, files.scratch, (copy) => {
      try {
        const database = files.open(copy)
        try {
          const columns = new Set(rows(database, "PRAGMA table_info(cookies)").map((row) => words(row.name)))
          if (!COLUMNS.every((name) => columns.has(name))) throw new ImportProblem("format")
          return { value: use(database, columns) }
        } finally {
          database.close()
        }
      } catch (error) {
        if (error instanceof ImportProblem) throw error
        // The library's own words may quote the file, so they go no further.
        return
      }
    })
    if (result) return result.value
    if (copies === COPIES) throw new ImportProblem("format")
  }
}

const rows = (database: Database, sql: string, ...params: string[]) =>
  database.prepare(sql).all(...params) as Record<string, unknown>[]

// Not expired, and not a cookie another site's page holds about this one (those cannot be written, and sign nobody in).
const live = (columns: ReadonlySet<string>, now: number) =>
  [
    `(has_expires = 0 OR expires_utc / 1000000 > ${Math.floor(now / 1000) + EPOCH})`,
    ...(columns.has("top_frame_site_key") ? ["top_frame_site_key = ''"] : []),
  ].join(" AND ")

// The site of a cookie's host, or undefined for this computer's own addresses, which the agent opens without asking,
// for a name that stands for no single site, and for a host no address could have.
function importable(key: string) {
  const host = key.replace(/^\./, "")
  if (!URL.canParse(`https://${host}/`) || new URL(`https://${host}/`).hostname !== host) return
  if (isLocalBrowserUrl(`https://${host}/`)) return
  const site = siteOf(host)
  return wholeSite(site) ? site : undefined
}

const words = (value: unknown) => (typeof value === "string" ? value : "")
const record = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {})
const code = (error: unknown) => words(record(error).code)
const unreachable = (error: unknown): ImportSigninsProblem => (code(error) === "ENOENT" ? "missing" : "locked")

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new ImportProblem("format")
  }
}
