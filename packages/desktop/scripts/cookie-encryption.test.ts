import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cp, mkdir, mkdtemp, readdir, rm, symlink } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"

// Cookie encryption in the real Electron: the pinned one, and a copy with the fuse a release turns on. Linux only, with
// Chromium's built-in key instead of a keyring and a display of its own, so no real profile, keychain or keyring is
// ever opened. A real Mac also shows the Keychain's questions, which this cannot.
const runs = process.platform === "linux" && Bun.which("xvfb-run") !== null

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
    const built = await Bun.build({
      entrypoints: [path.join(import.meta.dir, "cookie-encryption-electron.ts")],
      target: "node",
      format: "esm",
      outdir: place.root,
      naming: "[name].mjs",
      external: ["electron"],
    })
    if (!built.success) throw new AggregateError(built.logs, "The cookie check did not bundle")
  })

  afterAll(() => rm(place.root, { recursive: true, force: true }))

  const open = async (version: "published" | "update", profile: string, ...set: string[]): Promise<Shown> => {
    const child = Bun.spawn(
      [
        "xvfb-run",
        "-a",
        path.join(version === "update" ? path.join(place.root, "update") : electron, "electron"),
        "--no-sandbox",
        "--password-store=basic",
        path.join(place.root, "cookie-encryption-electron.mjs"),
        path.join(place.root, profile),
        set.join(",") || "none",
      ],
      { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: 25_000 },
    )
    const [out, errors] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    const line = out.split("\n").find((item) => item.startsWith("cookies "))
    if (!line) throw new Error(`Electron printed no cookies: ${errors}`)
    return JSON.parse(line.slice("cookies ".length))
  }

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
})
