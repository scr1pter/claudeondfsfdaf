// Run inside Electron by cookie-encryption.test.ts, with a made-up Chrome folder, password and engine: imports into the
// real session of Vector's browser, then removes it again, and prints what each step replied and left behind.
import { app, session } from "electron"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { electronSigninImport } from "../src/main/cookie-import/electron"

const [userData, root, password] = process.argv.slice(-3)
if (!userData || !root || !password) throw new Error("Expected a user data folder, a Chrome folder and its password")
app.setPath("userData", userData)

// Not awaited: Electron is ready only once this module has loaded.
app
  .whenReady()
  .then(async () => {
    const scratch = path.join(userData, "import-signins")
    const open = process.getBuiltinModule("node:sqlite").DatabaseSync
    const asked: string[] = []
    const signins = electronSigninImport(
      { scratch, engine: () => Promise.reject(new Error("There is no engine here")) },
      {
        platform: "darwin",
        chrome: { root, scratch, open: (file) => new open(file) },
        password: async () => password,
        ask: async (sites) => {
          asked.push(...sites)
          return true
        },
      },
    )
    const browser = session.fromPartition("persist:vector-browser")
    const jar = async () =>
      (await browser.cookies.get({}))
        .map((item) => ({ ...item, expirationDate: item.expirationDate && Math.round(item.expirationDate) }))
        .toSorted((a, b) => a.name.localeCompare(b.name))
    await browser.cookies.set({ url: "https://github.com/", name: "before", value: "made-up-before", secure: true })
    const listed = await signins.listSites("Default")
    const imported = await signins.importSites({ profile: "Default", sites: ["github.com", "unknown.test"] })
    const cookies = await jar()
    // Every byte Vector's own folder holds, to look for a value in the clear.
    const bytes = readdirSync(userData, { recursive: true, withFileTypes: true })
      .filter((item) => item.isFile())
      .map((item) => readFileSync(path.join(item.parentPath, item.name), "latin1"))
      .join("\n")
    const names = await signins.imported()
    const removed = await signins.removeImported()
    console.log(
      `import ${JSON.stringify({ listed, imported, asked, cookies, clear: bytes.includes("made-up-secret"), names, removed, left: await jar(), scratch: existsSync(scratch) })}`,
    )
    app.exit(0)
  })
  .catch((error: unknown) => {
    console.error(error)
    app.exit(1)
  })
