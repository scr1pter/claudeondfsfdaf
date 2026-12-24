import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cp, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { madeUpChrome, PASSWORD } from "../test/made-up-chrome"

// Cookie encryption in the real Electron: the pinned one, and a copy with the fuse a release turns on. Linux only, with
// Chromium's built-in key instead of a keyring and a display of its own, so no real profile, keychain or keyring is
// ever opened. A real Mac also shows the Keychain's questions, which this cannot.
const runs = process.platform === "linux" && Bun.which("xvfb-run") !== null && Bun.which("openssl") !== null

type Shown = { read: Record<string, string>; stored: Record<string, { value: string; sealed: boolean }> }

describe.skipIf(!runs)("cookies across an update", () => {
  const place = { root: "" }
  const require = createRequire(import.meta.url)
  const electron = path.join(path.dirname(require.resolve("electron/package.json")), "dist")

  beforeAll(async () => {
    place.root = await mkdtemp(path.join(tmpdir(), "vector-cookie-encryption-"))
    const update = path.join(place.root, "update")
    await mkdir(update)
    for (const name of await readdir(electron))
      if (name !== "electron") await symlink(path.join(electron, name), path.join(update, name))
    await cp(path.join(electron, "electron"), path.join(update, "electron"))
    const config = (await import("../electron-builder.config.ts?cookie-encryption")).releaseElectronFuses
    const builder = createRequire(require.resolve("electron-builder/package.json"))
    const library = createRequire(builder.resolve("app-builder-lib/package.json"))
    const fuses = library("@electron/fuses")
    await fuses.flipFuses(path.join(update, "electron"), {
      version: fuses.FuseVersion.V1,
      [fuses.FuseV1Options.EnableCookieEncryption]: config.enableCookieEncryption,
    })
    // In a process of its own: Bun.build here at times fails to find modules this test has loaded itself.
    const names = ["cookie-encryption-electron.ts", "cookie-import-electron.ts"]
    const built = Bun.spawnSync(
      [
        process.execPath,
        "build",
        ...names.map((name) => path.join(import.meta.dir, name)),
        "--target=node",
        "--external=electron",
        `--outdir=${place.root}`,
        "--entry-naming=[name].mjs",
      ],
      { cwd: path.dirname(import.meta.dir), stdout: "ignore", stderr: "pipe" },
    )
    if (!built.success) throw new Error(`The cookie checks did not bundle: ${built.stderr}`)
    // For a server on this computer that stands in for the imported site, and gone with the folder.
    const made = Bun.spawnSync(
      [
        ...["openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
        ...["-days", "2", "-subj", "/CN=made-up", "-keyout", "key.pem", "-out", "certificate.pem"],
      ],
      { cwd: place.root, stdout: "ignore", stderr: "pipe" },
    )
    if (!made.success) throw new Error(`The made-up site has no certificate: ${made.stderr}`)
  })

  afterAll(() => rm(place.root, { recursive: true, force: true }))

  const run = async (version: "published" | "update", script: string, word: string, args: string[]) => {
    const child = Bun.spawn(
      [
        "xvfb-run",
        "-a",
        path.join(version === "update" ? path.join(place.root, "update") : electron, "electron"),
        "--no-sandbox",
        "--password-store=basic",
        path.join(place.root, `${script}.mjs`),
        ...args,
      ],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 25_000 },
    )
    const [out, errors] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    const line = out.split("\n").find((item) => item.startsWith(`${word} `))
    if (!line) throw new Error(`Electron printed no ${word}: ${errors}`)
    return JSON.parse(line.slice(word.length + 1))
  }
  const open = (version: "published" | "update", profile: string, ...set: string[]): Promise<Shown> =>
    run(version, "cookie-encryption-electron", "cookies", [path.join(place.root, profile), set.join(",") || "none"])

  test("an update keeps the sign-ins a person has, and seals what it writes", async () => {
    const before = await open("published", "kept", "old", "renewed")
    expect(before.stored.old).toEqual({ value: "made-up-old", sealed: false })

    const after = await open("update", "kept", "renewed", "new")
    expect(after.read).toEqual({ old: "made-up-old", renewed: "made-up-renewed", new: "made-up-new" })
    expect(after.stored).toEqual({
      // Sealed once the site next renews it.
      old: { value: "made-up-old", sealed: false },
      renewed: { value: "", sealed: true },
      new: { value: "", sealed: true },
    })
    expect((await open("update", "kept")).read).toEqual(after.read)
  })

  test("going back to a version without it deletes a site's sign-ins, so it is never turned off again", async () => {
    await open("published", "back", "old")
    await open("update", "back", "new")
    // One sealed cookie it cannot open takes the site's others with it.
    expect((await open("published", "back")).read).toEqual({})
    expect((await open("update", "back")).read).toEqual({})
  })

  test("an import reaches the real browser sealed, and leaves with Remove", async () => {
    const expires = Math.floor(Date.now() / 1000) + 86_400
    const chrome = await madeUpChrome({
      Default: {
        cookies: [
          { host: ".github.com", name: "a", value: "made-up-secret-a", sameSite: 1, expires: expires * 1000 },
          { host: ".github.com", name: "n", value: "made-up-secret-n", sameSite: 0, expires: expires * 1000 },
          { host: "github.com", name: "__Host-b", value: "made-up-secret-b", sameSite: 2, expires: expires * 1000 },
          { host: "gist.github.com", name: "c", value: "made-up-secret-c", path: "/a", sameSite: 0, expires: null },
          { host: "unknown.test", name: "d", value: "made-up-secret-d", prefix: "v20", expires: expires * 1000 },
        ],
      },
    })
    const [sealed, open] = await Promise.all(
      (["update", "published"] as const).map((version) =>
        run(version, "cookie-import-electron", "import", [
          path.join(place.root, `import-${version}`),
          chrome.root,
          PASSWORD,
          place.root,
        ]),
      ),
    ).finally(() => rm(chrome.home, { recursive: true, force: true }))

    expect(sealed.imported).toEqual({
      ok: true,
      sites: [
        { site: "github.com", ok: true },
        { site: "unknown.test", ok: false, reason: "unreadable" },
      ],
    })
    const shared = { secure: true, httpOnly: true }
    expect(sealed.cookies).toMatchObject([
      { ...shared, name: "__Host-b", value: "made-up-secret-b", hostOnly: true, sameSite: "strict", path: "/" },
      {
        ...shared,
        name: "a",
        value: "made-up-secret-a",
        domain: ".github.com",
        sameSite: "lax",
        expirationDate: expires,
      },
      { ...shared, name: "c", value: "made-up-secret-c", path: "/a", sameSite: "no_restriction", session: true },
      { ...shared, name: "n", value: "made-up-secret-n", sameSite: "no_restriction" },
    ])
    expect(sealed).toMatchObject({
      asked: ["github.com"],
      clear: false,
      names: { ok: true, sites: ["github.com"] },
      // The page that was open: signed in as before, then loaded again with the import.
      before: ["/: before", "/script: before", "/: __Host-b a n", "/script: __Host-b a n"],
      kept: "made-up-secret-a",
      removed: { ok: true, removed: 1 },
      left: [],
      scratch: false,
    })

    // One that answered a form is opened again, and the form is not sent twice.
    expect(sealed.posted).toEqual(["sent to /form: ", "/form: a"])

    // A page of another site gets the site signed out, and cannot change its sign-in.
    expect(sealed.elsewhere.toSorted()).toEqual(["/frame: ", "/script: "])

    // Nor does it show what the site's own pages stored, and after Remove none of that is left.
    expect(sealed.stored.map((names: string[]) => names.toSorted())).toEqual([
      ["/inbox: __Host-b a n", "/picture: __Host-b a n", "/stored: __Host-b a n"],
      ["/inbox: ", "/picture: "],
      ["/inbox: ", "/picture: ", "/stored: "],
    ])

    // An address the agent opens does not lead to the site unasked, though its page there is open.
    expect(sealed.moves).toMatchObject({
      opened: true,
      pages: ["/plain: a", "/plain: __Host-b a n"],
      led: false,
      own: ["/plain: __Host-b a n"],
    })
    expect(sealed.moves.error).toContain("is not approved for this task")
    // Nor does its Back, or a page the panel opened by itself. The user's own address does.
    expect(sealed.steps).toMatchObject({ back: false, auto: false, seen: [] })
    expect(sealed.steps.local.toSorted()).toEqual(["/frame: ", "/script: "])
    expect(sealed.steps.error).toContain("not approved for this task")
    expect(sealed.added.from).toEndWith("/plain?own")
    expect(sealed.added.ok).toBe(true)
    expect(sealed.added.url).toStartWith("http://localhost:")
    expect(sealed.added.seen.filter((item: string) => item.startsWith("/plain"))).toEqual([])
    expect(sealed.entered.ok).toBe(true)
    expect(sealed.entered.seen).toHaveLength(1)
    expect(sealed.entered.seen[0]).toStartWith("/plain: ")

    expect(sealed.race).toEqual({
      done: { ok: true, sites: [{ site: "github.com", ok: true }] },
      named: { ok: true, sites: ["github.com"] },
      late: { ok: false, reason: "cleared" },
      names: { ok: true, sites: [] },
      left: 0,
    })

    // A build that does not seal its cookies, such as a development one, takes none.
    expect(open.imported).toEqual({ ok: false, reason: "unsealed" })
    expect(open.cookies).toMatchObject([{ name: "before", value: "made-up-before" }])
    expect(open).toMatchObject({ asked: [], clear: false, scratch: false })
  })
})
