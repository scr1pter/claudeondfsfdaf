import { Database } from "bun:sqlite"
import { afterAll, describe, expect, test } from "bun:test"
import { chmod, mkdir, readdir, rm, stat } from "node:fs/promises"
import path from "node:path"
import { chromeKey, holdsSealed, ImportProblem, readCookies, readProfiles, readSites, unseal, withCopy } from "./chrome"
import { madeUpChrome, NOW, open, PASSWORD, profile, type MadeUpCookie } from "../../../test/made-up-chrome"

const homes: string[] = []
const chrome = async (...input: Parameters<typeof madeUpChrome>) => {
  const made = await madeUpChrome(...input)
  homes.push(made.home)
  return made
}
const withCookies = (cookies: MadeUpCookie[], version?: number) => chrome({ Default: { name: "Me", cookies, version } })
const problem = (run: Promise<unknown>) =>
  run.then(
    () => "none",
    (error: unknown) => (error instanceof ImportProblem ? error.reason : `not one of ours: ${error}`),
  )
const gone = (folder: string) =>
  readdir(folder).then(
    () => false,
    () => true,
  )

afterAll(() => Promise.all(homes.map((home) => rm(home, { recursive: true, force: true }))))

describe("profiles", () => {
  test("lists the ones with a cookie file, by the name the person gave them", async () => {
    const made = await chrome({
      Default: { name: "Home", cookies: [] },
      "Profile 2": { name: "Work", cookies: [] },
      "Profile 3": { cookies: [] },
      "Profile 4": { name: "Never opened" },
    })
    expect(await readProfiles(made.root)).toEqual([
      { id: "Default", name: "Home" },
      { id: "Profile 2", name: "Work" },
      { id: "Profile 3", name: "Profile 3" },
    ])
  })

  test("tells two of one name apart", async () => {
    const made = await chrome({
      Default: { name: "Work", account: "one@example.test", cookies: [] },
      "Profile 2": { name: "Work", cookies: [] },
      "Profile 3": { name: "Home", account: "three@example.test", cookies: [] },
    })
    expect((await readProfiles(made.root)).map((item) => item.name)).toEqual([
      "Work (one@example.test)",
      "Work (Profile 2)",
      "Home",
    ])
  })

  test("a name that is a path, or that Chrome does not list, opens nothing", async () => {
    const made = await chrome({ Default: { cookies: [] }, "../Default": { cookies: [] } })
    await profile(made.root, "Unlisted", [])
    expect((await readProfiles(made.root)).map((item) => item.id)).toEqual(["Default"])
    for (const id of ["../Default", "Default/../Default", "Unlisted", "", "."])
      expect(await problem(readSites(made, id, NOW))).toBe("missing")
  })

  test("no Chrome, and a list that is not one", async () => {
    const made = await chrome({})
    expect(await problem(readProfiles(path.join(made.home, "None")))).toBe("missing")
    await Bun.write(path.join(made.root, "Local State"), "not a list")
    expect(await problem(readProfiles(made.root))).toBe("format")
  })
})

describe("what Chrome has not finished writing", () => {
  test("a change that is only in the log counts", async () => {
    const made = await withCookies([{ host: "github.com", value: "a" }])
    const chromes = new Database(path.join(made.root, "Default", "Cookies"))
    chromes.run("PRAGMA journal_mode = WAL")
    chromes.run("UPDATE cookies SET host_key = 'vercel.com'")
    expect((await readSites(made, "Default", NOW)).map((item) => item.site)).toEqual(["vercel.com"])
    chromes.close()
  })

  test("a change that is half written does not", async () => {
    const made = await withCookies([{ host: "github.com", value: "a" }])
    const chromes = new Database(path.join(made.root, "Default", "Cookies"))
    // With no room to hold it, the change reaches the file before it is complete.
    chromes.run("PRAGMA cache_size = 1")
    chromes.run("BEGIN")
    chromes.run(`WITH RECURSIVE n(at) AS (SELECT 1 UNION ALL SELECT at + 1 FROM n WHERE at < 5000)
      INSERT INTO cookies SELECT creation_utc, 'half' || at || '.test', top_frame_site_key, name, value, encrypted_value,
      path, expires_utc, is_secure, is_httponly, last_access_utc, has_expires, is_persistent, priority, samesite,
      source_scheme, source_port, last_update_utc, source_type, has_cross_site_ancestor FROM cookies, n`)
    expect(await Bun.file(path.join(made.root, "Default", "Cookies-journal")).exists()).toBe(true)
    expect((await readSites(made, "Default", NOW)).map((item) => item.site)).toEqual(["github.com"])
    chromes.run("ROLLBACK")
    chromes.close()
  })
})

describe("sites", () => {
  test("counts what still counts, by site", async () => {
    const made = await withCookies([
      { host: "github.com", value: "a" },
      { host: ".github.com", name: "two", value: "b" },
      { host: "gist.github.com", value: "c", expires: null },
      { host: "old.test", value: "d", expires: NOW - 1000 },
      { host: ".google.com", value: "e" },
      { host: "accounts.youtube.com", value: "f" },
      { host: "shop.example.co.uk", value: "g" },
      { host: "localhost", value: "h" },
      { host: "127.0.0.1", value: "i" },
      { host: "app.localhost", value: "j" },
      { host: ".embedded.test", value: "k", within: "https://other.test" },
      { host: "not a host", value: "l" },
    ])
    expect(await readSites(made, "Default", NOW)).toEqual([
      { site: "example.co.uk", cookies: 1, mayAskAgain: false },
      { site: "github.com", cookies: 3, mayAskAgain: false },
      { site: "google.com", cookies: 1, mayAskAgain: true },
      { site: "youtube.com", cookies: 1, mayAskAgain: true },
    ])
  })

  test("a file that is locked, missing or not Chrome's", async () => {
    const missing = await withCookies([])
    await rm(path.join(missing.root, "Default", "Cookies"))
    expect(await problem(readSites(missing, "Default", NOW))).toBe("missing")

    const other = await withCookies([])
    await Bun.write(path.join(other.root, "Default", "Cookies"), "a file of something else".repeat(100))
    expect(await problem(readSites(other, "Default", NOW))).toBe("format")

    const changed = await withCookies([])
    const database = open(path.join(changed.root, "Default", "Cookies"))
    database.prepare("ALTER TABLE cookies RENAME COLUMN host_key TO host").all()
    database.close()
    expect(await problem(readSites(changed, "Default", NOW))).toBe("format")
    for (const made of [missing, other, changed]) expect(await gone(made.scratch)).toBe(true)
  })

  // Root reads any file, so there the refusal is a folder where the file should be.
  test("a file the system does not let Vector read", async () => {
    const made = await withCookies([])
    const file = path.join(made.root, "Default", "Cookies")
    await chmod(file, 0)
    if (process.getuid?.() === 0) {
      await rm(file)
      await mkdir(file)
    }
    expect(await problem(readSites(made, "Default", NOW))).toBe("locked")
    expect(await gone(made.scratch)).toBe(true)
  })
})

describe("the private copy", () => {
  test("only this user can read it, and it is gone afterwards, also after an error and a crash", async () => {
    const made = await withCookies([{ host: "github.com", value: "a" }])
    await mkdir(path.join(made.scratch, "left-by-a-crash"), { recursive: true })
    const file = path.join(made.root, "Default", "Cookies")
    const seen = await withCopy(file, made.scratch, (copy) => ({ copy, folder: path.dirname(copy) }))
    expect(seen.copy.startsWith(made.scratch)).toBe(true)
    expect(await gone(made.scratch)).toBe(true)

    const modes = await withCopy(file, made.scratch, (copy) =>
      Promise.all([stat(path.dirname(copy)), stat(copy)]).then((items) => items.map((item) => item.mode & 0o777)),
    )
    if (process.platform !== "win32") expect(modes).toEqual([0o700, 0o600])

    expect(
      await withCopy(file, made.scratch, () => {
        throw new Error("made up")
      }).catch((error: Error) => error.message),
    ).toBe("made up")
    expect(await gone(made.scratch)).toBe(true)
  })

  test("Chrome's own file is not changed", async () => {
    const made = await withCookies([{ host: "github.com", value: "a" }])
    const file = path.join(made.root, "Default", "Cookies")
    const before = await Bun.file(file).bytes()
    await readSites(made, "Default", NOW)
    await readCookies(made, "Default", ["github.com"], NOW)
    expect(await Bun.file(file).bytes()).toEqual(before)
    expect(await readdir(path.join(made.root, "Default"))).toEqual(["Cookies"])
  })
})

describe("cookies", () => {
  test("only the ticked sites, as Chrome had them, and nothing opened", async () => {
    const made = await withCookies([
      { host: ".github.com", value: "secret-a", sameSite: 1, expires: NOW + 60_000 },
      {
        host: "gist.github.com",
        name: "gist",
        value: "secret-b",
        path: "/a",
        secure: false,
        httpOnly: false,
        expires: null,
      },
      { host: "github.com", name: "old", value: "secret-c", expires: NOW - 1 },
      { host: "notgithub.com", value: "secret-d" },
    ])
    const cookies = await readCookies(made, "Default", ["github.com"], NOW)
    expect(cookies.map(({ sealed: _, ...cookie }) => cookie)).toEqual([
      {
        host: "github.com",
        subdomains: true,
        name: "session",
        path: "/",
        expires: NOW / 1000 + 60,
        secure: true,
        httpOnly: true,
        sameSite: "lax",
        plain: "",
        bound: true,
      },
      {
        host: "gist.github.com",
        subdomains: false,
        name: "gist",
        path: "/a",
        secure: false,
        httpOnly: false,
        sameSite: "unspecified",
        plain: "",
        bound: true,
      },
    ])
    expect(cookies.map((cookie) => unseal(cookie, chromeKey(PASSWORD)))).toEqual(["secret-a", "secret-b"])
  })

  test("a value opens only with its own key, format and host", async () => {
    const values = async (cookie: Partial<MadeUpCookie>, version?: number, key = PASSWORD) => {
      const made = await withCookies([{ host: "github.com", value: "naïve ✓", ...cookie }], version)
      const cookies = await readCookies(made, "Default", ["github.com"], NOW)
      return cookies.map((item) => unseal(item, chromeKey(key)))
    }
    expect(await values({})).toEqual(["naïve ✓"])
    expect(await values({ value: "" })).toEqual([""])
    // Before Chrome 130 the host was not part of it.
    expect(await values({}, 23)).toEqual(["naïve ✓"])
    expect(await values({ plain: true })).toEqual(["naïve ✓"])
    expect(await values({}, 24, "another")).toEqual([undefined])
    expect(await values({ prefix: "v11" })).toEqual([undefined])
    expect(await values({ prefix: "v20" })).toEqual([undefined])

    const made = await withCookies([{ host: "github.com", value: "a" }])
    const [cookie] = await readCookies(made, "Default", ["github.com"], NOW)
    expect(unseal({ ...cookie!, host: "evil.test" }, chromeKey(PASSWORD))).toBeUndefined()
    expect(unseal({ ...cookie!, sealed: cookie!.sealed.subarray(0, 12) }, chromeKey(PASSWORD))).toBeUndefined()
  })
})

test("whether a browser seals what it saves is read from its file", async () => {
  const made = await withCookies([
    { host: "check.test", name: "sealed", value: "a" },
    { host: "check.test", name: "plain", value: "a", plain: true },
  ])
  const holds = (name: string) => holdsSealed(path.join(made.root, "Default", "Cookies"), made.scratch, open, name)
  expect(await holds("sealed")).toBe(true)
  expect(await holds("plain")).toBe(false)
  expect(await holds("never written")).toBe(false)
})
