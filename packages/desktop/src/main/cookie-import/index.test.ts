import { afterAll, describe, expect, spyOn, test } from "bun:test"
import { readdir, rm } from "node:fs/promises"
import path from "node:path"
import { madeUpChrome, NOW, PASSWORD, type MadeUpCookie } from "../../../test/made-up-chrome"
import { createSigninImport, type SigninImportDeps, type SigninJar } from "."
import { ImportProblem } from "./chrome"

const homes: string[] = []
afterAll(() => Promise.all(homes.map((home) => rm(home, { recursive: true, force: true }))))

type Kept = Omit<Electron.Cookie, "sameSite"> & { sameSite: string }

// The cookies of Vector's browser as Electron keeps them, in memory. The real ones are used by
// scripts/cookie-encryption.test.ts.
function madeUpJar(refuses: (details: Electron.CookiesSetDetails) => boolean = () => false) {
  const kept = new Map<string, Kept>()
  const log: string[] = []
  const key = (domain: string, name: string, at: string) => `${domain} ${at} ${name}`
  const jar: SigninJar = {
    get: async () => [...kept.values()] as Electron.Cookie[],
    set: async (details) => {
      if (refuses(details)) throw new Error(`refused ${details.value}`)
      const domain = details.domain ?? new URL(details.url).hostname
      kept.set(key(domain, details.name!, details.path!), {
        name: details.name!,
        value: details.value!,
        domain,
        hostOnly: !details.domain,
        path: details.path,
        secure: details.secure,
        httpOnly: details.httpOnly,
        session: details.expirationDate === undefined,
        expirationDate: details.expirationDate,
        sameSite: details.sameSite!,
      })
      log.push(`set ${domain}`)
    },
    remove: async (url, name) => {
      const at = new URL(url)
      for (const domain of [at.hostname, `.${at.hostname}`]) kept.delete(key(domain, name, at.pathname))
    },
    flushStore: async () => void log.push("flush"),
  }
  const values = () => Object.fromEntries([...kept.values()].map((item) => [`${item.domain} ${item.name}`, item.value]))
  return { jar, log, values }
}

async function setup(
  cookies: MadeUpCookie[],
  change: Partial<SigninImportDeps> = {},
  jar = madeUpJar(),
  allows?: string,
) {
  const chrome = await madeUpChrome({ Default: { name: "Me", cookies } })
  homes.push(chrome.home)
  // `rules`: the sites with rules of an import's, as electron.ts notes them.
  const seen = { asked: [] as string[][], rules: new Set<string>(), record: [] as string[], questions: 0, clears: 0 }
  const signins = createSigninImport({
    platform: "darwin",
    chrome,
    password: async () => {
      seen.questions++
      return PASSWORD
    },
    remembers: () => true,
    jar: () => jar.jar,
    sealed: async () => true,
    ask: async (sites) => {
      jar.log.push(`ask ${sites}`)
      seen.asked.push([...sites])
      const added = sites.filter((site) => !seen.rules.has(site))
      added.forEach((site) => seen.rules.add(site))
      return {
        allowedBy: allows,
        undo: async (failed) =>
          added.filter((site) => failed.includes(site)).forEach((site) => seen.rules.delete(site)),
      }
    },
    unask: async (signedOut) => [...seen.rules].filter(signedOut).forEach((site) => seen.rules.delete(site)),
    unapprove: (sites) => void jar.log.push(`unapprove ${sites}`),
    reload: (sites) => void jar.log.push(`reload ${sites}`),
    // Vector's own list of sites does this (browser-data.ts), which the test in the real Electron uses.
    clear: async (sites) => {
      for (const item of await jar.jar.get({})) {
        const host = item.domain!.replace(/^\./, "")
        if (sites.some((site) => host === site || host.endsWith(`.${site}`)))
          await jar.jar.remove(`https://${host}${item.path}`, item.name)
      }
    },
    cleared: () => seen.clears,
    record: { read: () => seen.record, write: (sites) => (seen.record = sites) },
    now: () => NOW,
    ...change,
  })
  const left = () => readdir(chrome.home).then((names) => names.filter((name) => name !== "Chrome"))
  return { signins, chrome, seen, jar, left }
}

const run = (made: Awaited<ReturnType<typeof setup>>, ...sites: string[]) =>
  made.signins.importSites({ profile: "Default", sites })

describe("importing", () => {
  test("puts the ticked sites' cookies in Vector's browser, and no other site's", async () => {
    const made = await setup([
      { host: ".github.com", value: "secret-a" },
      { host: "gist.github.com", name: "gist", value: "secret-b", expires: null },
      { host: "vercel.com", value: "secret-c" },
      { host: "bank.test", value: "secret-d" },
    ])
    expect(await run(made, "github.com", "vercel.com")).toEqual({
      ok: true,
      sites: [
        { site: "github.com", ok: true },
        { site: "vercel.com", ok: true },
      ],
    })
    expect(made.jar.values()).toEqual({
      ".github.com session": "secret-a",
      "gist.github.com gist": "secret-b",
      "vercel.com session": "secret-c",
    })
    expect(await made.signins.imported()).toEqual({ ok: true, sites: ["github.com", "vercel.com"] })
    expect(await made.left()).toEqual([])
  })

  test("each site is set to ask before one cookie is written", async () => {
    const made = await setup([{ host: "github.com", value: "secret-a" }])
    await run(made, "github.com")
    expect(made.jar.log).toEqual([
      "ask github.com",
      "unapprove github.com",
      "set github.com",
      "flush",
      "reload github.com",
    ])
  })

  test("nothing is written when a site cannot be set to ask", async () => {
    const cookies = [{ host: "github.com", value: "secret-a" }]
    const setting = "agent.build.permission"
    const refused = { ask: () => Promise.reject(new Error("made up")) }
    for (const [made, reply] of [
      [await setup(cookies, {}, madeUpJar(), setting), { setting }],
      [await setup(cookies, refused), {}],
    ] as const) {
      expect(await run(made, "github.com")).toEqual({ ok: false, reason: "rules", ...reply })
      expect(made.jar.values()).toEqual({})
      expect(made.seen).toMatchObject({ record: [], rules: new Set() })
    }
  })

  test("takes the place of the sign-in Vector's browser had, so two accounts never mix", async () => {
    const made = await setup([{ host: "github.com", value: "secret-a" }])
    await made.jar.jar.set({ url: "https://github.com/", name: "before", value: "x", path: "/" })
    await made.jar.jar.set({ url: "https://other.test/", name: "before", value: "y", path: "/" })
    await run(made, "github.com")
    expect(made.jar.values()).toEqual({ "github.com session": "secret-a", "other.test before": "y" })
  })
})

test("a name others share is no site to pick, and each site under it is its own", async () => {
  const made = await setup([
    { host: "github.io", value: "secret-a" },
    { host: "somebody.github.io", value: "secret-b" },
  ])
  await made.jar.jar.set({ url: "https://other.github.io/", name: "own", value: "kept", path: "/" })
  expect(await made.signins.listSites("Default")).toMatchObject({ sites: [{ site: "somebody.github.io" }] })
  expect(await run(made, "github.io")).toEqual({ ok: false, reason: "failed" })
  await run(made, "somebody.github.io")
  expect(made.jar.values()).toEqual({ "somebody.github.io session": "secret-b", "other.github.io own": "kept" })
  await made.signins.removeImported()
  expect(made.jar.values()).toEqual({ "other.github.io own": "kept" })
})

test("an address no site has does not stop the others", async () => {
  const made = await setup([
    { host: "[2001:db8::1]", value: "secret-a" },
    { host: "192.0.2.7", value: "secret-b" },
    { host: "github.com", value: "secret-c" },
  ])
  const listed = await made.signins.listSites("Default")
  const sites = listed.ok ? listed.sites.map((item) => item.site) : []
  expect(sites).toEqual(["192.0.2.7", "github.com"])
  expect(await run(made, ...sites)).toMatchObject({ ok: true, sites: [{ ok: true }, { ok: true }] })
})

describe("one site failing leaves the others", () => {
  test("a cookie that does not open, one that expired since, and one Vector's browser refuses", async () => {
    const made = await setup(
      [
        { host: "github.com", value: "secret-a" },
        { host: "unknown.test", value: "secret-b", prefix: "v20" },
        { host: "expired.test", value: "secret-c", expires: NOW - 1000 },
        { host: "refused.test", value: "secret-d" },
        // Not the sign-in: a page's own script can read it.
        { host: "github.com", name: "theme", value: "secret-e", httpOnly: false, prefix: "v20" },
      ],
      {},
      madeUpJar((details) => details.value === "secret-d"),
    )
    await made.jar.jar.set({ url: "https://refused.test/", name: "before", value: "kept", path: "/" })
    expect(await run(made, "github.com", "unknown.test", "expired.test", "refused.test")).toEqual({
      ok: true,
      sites: [
        { site: "github.com", ok: true },
        { site: "unknown.test", ok: false, reason: "unreadable" },
        { site: "expired.test", ok: false, reason: "gone" },
        { site: "refused.test", ok: false, reason: "refused" },
      ],
    })
    expect(made.jar.values()).toEqual({ "github.com session": "secret-a", "refused.test before": "kept" })
    expect(made.seen.record).toEqual(["github.com"])
    // What was not imported does not keep a rule for it either.
    expect([...made.seen.rules]).toEqual(["github.com"])
  })

  test("a site signed in to by hand goes on asking, whether a later import fails or others are removed", async () => {
    const refuses = { on: false }
    const made = await setup(
      [
        { host: "github.com", value: "secret-a" },
        { host: "vercel.com", value: "secret-b" },
      ],
      {},
      madeUpJar((details) => refuses.on && details.value === "secret-a"),
    )
    await run(made, "github.com", "vercel.com")
    // Cleared on its own, then signed in to by hand.
    await made.jar.jar.remove("https://github.com/", "session")
    expect(await made.signins.imported()).toEqual({ ok: true, sites: ["vercel.com"] })
    await made.jar.jar.set({ url: "https://github.com/", name: "own", value: "by-hand", path: "/", httpOnly: true })
    refuses.on = true
    expect(await run(made, "github.com")).toMatchObject({ sites: [{ ok: false, reason: "refused" }] })
    expect(made.jar.values()).toMatchObject({ "github.com own": "by-hand" })
    expect([...made.seen.rules]).toEqual(["github.com", "vercel.com"])
    await made.signins.removeImported()
    expect([...made.seen.rules]).toEqual(["github.com"])
    // Without a sign-in, the next Remove takes the rules of an earlier import back too.
    await made.jar.jar.remove("https://github.com/", "own")
    await made.signins.removeImported()
    expect([...made.seen.rules]).toEqual([])
  })

  test("macOS is not asked when no ticked site has a cookie left", async () => {
    const made = await setup([{ host: "expired.test", value: "secret-c", expires: NOW - 1000 }])
    expect(await run(made, "expired.test")).toMatchObject({ ok: true, sites: [{ ok: false, reason: "gone" }] })
    expect(made.seen).toMatchObject({ questions: 0, asked: [] })
  })
})

describe("what stops an import", () => {
  test("a refused keychain, and the copy is gone", async () => {
    const made = await setup([{ host: "github.com", value: "secret-a" }], {
      password: () => Promise.reject(new ImportProblem("refused")),
    })
    expect(await run(made, "github.com")).toEqual({ ok: false, reason: "refused" })
    expect(made.jar.values()).toEqual({})
    expect(await made.left()).toEqual([])
  })

  test("another computer, a browser that forgets, and one that would not seal", async () => {
    const cookies = [{ host: "github.com", value: "secret-a" }]
    for (const [change, reason] of [
      [{ platform: "win32" }, "unsupported"],
      [{ platform: "linux" }, "unsupported"],
      [{ remembers: () => false }, "temporary"],
      [{ sealed: async () => false }, "unsealed"],
      [{ sealed: () => Promise.reject(new Error("made up")) }, "failed"],
    ] satisfies [Partial<SigninImportDeps>, string][]) {
      const made = await setup(cookies, change)
      expect(await run(made, "github.com")).toEqual({ ok: false, reason: reason as "failed" })
      expect(made.jar.values()).toEqual({})
      expect(made.seen.questions).toBe(0)
    }
  })

  test("a missing file and one that is not Chrome's", async () => {
    const made = await setup([{ host: "github.com", value: "secret-a" }])
    const file = path.join(made.chrome.root, "Default", "Cookies")
    await Bun.write(file, "something else".repeat(500))
    expect(await run(made, "github.com")).toEqual({ ok: false, reason: "format" })
    await rm(file)
    expect(await run(made, "github.com")).toEqual({ ok: false, reason: "missing" })
    expect(await made.left()).toEqual([])
  })

  test("a request that names no whole site", async () => {
    const made = await setup([{ host: "github.com", value: "secret-a" }])
    for (const sites of [[], ["gist.github.com"], [""], [1], "github.com", undefined])
      expect(await made.signins.importSites({ profile: "Default", sites: sites as string[] })).toEqual({
        ok: false,
        reason: "failed",
      })
    expect(await made.signins.importSites(undefined as never)).toEqual({ ok: false, reason: "failed" })
    expect(made.seen.questions).toBe(0)
  })

  test("Clear browsing data while macOS still asks", async () => {
    const question = Promise.withResolvers<string>()
    const made = await setup([{ host: "github.com", value: "secret-a" }], { password: () => question.promise })
    const waiting = run(made, "github.com")
    made.seen.clears++
    question.resolve(PASSWORD)
    expect(await waiting).toEqual({ ok: false, reason: "cleared" })
    expect(made.jar.values()).toEqual({})
    expect(made.seen.record).toEqual([])
    expect(await run(made, "github.com")).toMatchObject({ ok: true })
  })

  test("a second one while macOS still asks", async () => {
    const question = Promise.withResolvers<string>()
    const made = await setup([{ host: "github.com", value: "secret-a" }], { password: () => question.promise })
    const first = run(made, "github.com")
    expect(await run(made, "github.com")).toEqual({ ok: false, reason: "busy" })
    question.resolve(PASSWORD)
    expect(await first).toMatchObject({ ok: true })
    expect(await run(made, "github.com")).toMatchObject({ ok: true })
  })
})

describe("removing", () => {
  test("signs out of the imported sites only", async () => {
    const made = await setup([
      { host: ".github.com", value: "secret-a" },
      { host: "gist.github.com", value: "secret-c" },
      { host: "vercel.com", value: "secret-b" },
    ])
    await made.jar.jar.set({ url: "https://signed-in-by-hand.test/", name: "own", value: "z", path: "/" })
    await run(made, "github.com", "vercel.com")
    expect(await made.signins.removeImported()).toEqual({ ok: true, removed: 2 })
    expect(made.jar.values()).toEqual({ "signed-in-by-hand.test own": "z" })
    expect(made.seen).toMatchObject({ record: [], rules: new Set() })
    expect(await made.signins.imported()).toEqual({ ok: true, sites: [] })
  })

  test("still signs out when the rules cannot be taken back", async () => {
    const unask = () => Promise.reject(new Error("made up"))
    const made = await setup([{ host: "github.com", value: "secret-a" }], { unask })
    await run(made, "github.com")
    expect(await made.signins.removeImported()).toEqual({ ok: true, removed: 1 })
    expect(made.jar.values()).toEqual({})
  })

  test("a site cleared some other way is no longer listed", async () => {
    const made = await setup([{ host: "github.com", value: "secret-a" }])
    await run(made, "github.com")
    await made.jar.jar.remove("https://github.com/", "session")
    expect(await made.signins.imported()).toEqual({ ok: true, sites: [] })
  })
})

test("no cookie value, password or key is in any reply or printed line", async () => {
  const printed: unknown[] = []
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
    spyOn(console, name).mockImplementation((...line) => void printed.push(...line)),
  )
  const cookies = [
    { host: "github.com", value: "secret-a" },
    { host: "refused.test", value: "secret-b" },
    { host: "unknown.test", value: "secret-c", prefix: "v20" },
  ]
  const sites = cookies.map((cookie) => cookie.host)
  const replies = []
  const throws = () => {
    throw new Error("secret-a")
  }
  for (const change of [
    {},
    { password: () => Promise.reject(new Error(PASSWORD)) },
    { ask: () => Promise.reject(new Error("secret-a")) },
    { record: { read: () => [], write: throws } },
  ] satisfies Partial<SigninImportDeps>[]) {
    const made = await setup(
      cookies,
      change,
      madeUpJar((details) => details.value === "secret-b"),
    )
    replies.push(
      await made.signins.listProfiles(),
      await made.signins.listSites("Default"),
      await run(made, ...sites),
      await made.signins.imported(),
      await made.signins.removeImported(),
    )
    expect(await made.left()).toEqual([])
  }
  spies.forEach((spy) => spy.mockRestore())
  const text = JSON.stringify([replies, printed])
  expect(text).toContain("github.com")
  for (const secret of ["secret-", PASSWORD]) expect(text).not.toContain(secret)
})
