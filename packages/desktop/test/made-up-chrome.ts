// A made-up Chrome for the tests: a folder with a "Local State" file and cookie files laid out as Chrome 130 and later
// writes them, sealed with a made-up password. No test opens a real profile or keychain, on any computer.
import { Database } from "bun:sqlite"
import { createCipheriv, createHash, pbkdf2Sync } from "node:crypto"
import { mkdir, mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { OpenDatabase } from "../src/main/cookie-import/chrome"

export const PASSWORD = "made-up-password"
export const NOW = Date.UTC(2027, 0, 1)
export const open: OpenDatabase = (file) => new Database(file)

export type MadeUpCookie = {
  host: string
  name?: string
  value: string
  path?: string
  /** Milliseconds since 1970; null for one that ends with the browser. */
  expires?: number | null
  secure?: boolean
  httpOnly?: boolean
  sameSite?: number
  /** The site whose page holds it, for a partitioned one. */
  within?: string
  password?: string
  prefix?: string
  plain?: boolean
}

const HASHED = 24

function seal(cookie: MadeUpCookie, version: number) {
  const cipher = createCipheriv(
    "aes-128-cbc",
    pbkdf2Sync(cookie.password ?? PASSWORD, "saltysalt", 1003, 16, "sha1"),
    Buffer.alloc(16, " "),
  )
  const host = version >= HASHED ? createHash("sha256").update(cookie.host).digest() : Buffer.alloc(0)
  return Buffer.concat([
    Buffer.from(cookie.prefix ?? "v10"),
    cipher.update(Buffer.concat([host, Buffer.from(cookie.value)])),
    cipher.final(),
  ])
}

const chromeTime = (time: number) => (BigInt(Math.floor(time / 1000)) + 11_644_473_600n) * 1_000_000n

export async function profile(root: string, id: string, cookies: MadeUpCookie[], version = 24) {
  await mkdir(path.join(root, id), { recursive: true })
  const database = new Database(path.join(root, id, "Cookies"))
  database.run("CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR)")
  database.run("INSERT INTO meta VALUES ('version', ?)", [String(version)])
  database.run(`CREATE TABLE cookies(creation_utc INTEGER NOT NULL, host_key TEXT NOT NULL, top_frame_site_key TEXT NOT NULL,
    name TEXT NOT NULL, value TEXT NOT NULL, encrypted_value BLOB NOT NULL, path TEXT NOT NULL, expires_utc INTEGER NOT NULL,
    is_secure INTEGER NOT NULL, is_httponly INTEGER NOT NULL, last_access_utc INTEGER NOT NULL, has_expires INTEGER NOT NULL,
    is_persistent INTEGER NOT NULL, priority INTEGER NOT NULL, samesite INTEGER NOT NULL, source_scheme INTEGER NOT NULL,
    source_port INTEGER NOT NULL, last_update_utc INTEGER NOT NULL, source_type INTEGER NOT NULL,
    has_cross_site_ancestor INTEGER NOT NULL)`)
  const insert = database.prepare(
    `INSERT INTO cookies VALUES (0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 1, 1, ?, 2, 443, 0, 0, 0)`,
  )
  for (const cookie of cookies) {
    const expires = cookie.expires === undefined ? NOW + 86_400_000 : cookie.expires
    insert.run(
      cookie.host,
      cookie.within ?? "",
      cookie.name ?? "session",
      cookie.plain ? cookie.value : "",
      cookie.plain ? Buffer.alloc(0) : seal(cookie, version),
      cookie.path ?? "/",
      expires === null ? 0n : chromeTime(expires),
      cookie.secure === false ? 0 : 1,
      cookie.httpOnly === false ? 0 : 1,
      expires === null ? 0 : 1,
      cookie.sameSite ?? -1,
    )
  }
  database.close()
}

/** A Chrome folder with these profiles, by folder name, and an empty scratch place beside it. */
export async function madeUpChrome(
  profiles: Record<string, { name?: string; account?: string; cookies?: MadeUpCookie[]; version?: number }>,
) {
  const home = await mkdtemp(path.join(tmpdir(), "vector-made-up-chrome-"))
  const root = path.join(home, "Chrome")
  await mkdir(root)
  await Bun.write(
    path.join(root, "Local State"),
    JSON.stringify({
      profile: {
        info_cache: Object.fromEntries(
          Object.entries(profiles).map(([id, item]) => [id, { name: item.name, user_name: item.account }]),
        ),
      },
    }),
  )
  await Promise.all(
    Object.entries(profiles).map(([id, item]) => item.cookies && profile(root, id, item.cookies, item.version)),
  )
  return { home, root, scratch: path.join(home, "scratch"), open }
}
