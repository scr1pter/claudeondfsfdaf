import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { _electron, expect, test } from "@playwright/test"

// The built dev app (out/), started for real in a home folder of its own. VECTOR_COMPUTER_TEST_ISOLATED=1 says that the
// machine may be used for it, as in computer.e2e.ts.
const directory = fileURLToPath(new URL("../", import.meta.url))
const DAMAGED = {
  "cloud-provider-connections": '{"records":[{"provider":"verc',
  "cloud-projects": "",
  "cloud-provider-links": "\0".repeat(256),
  "cloud-deployments": '{"a":',
}

test("Vector opens when its saved accounts and links are damaged, and keeps the files beside", async () => {
  if (process.env.CI !== "true" && process.env.VECTOR_COMPUTER_TEST_ISOLATED !== "1")
    throw new Error("Desktop e2e requires an explicitly isolated test environment.")
  const root = await mkdtemp(path.join(tmpdir(), "vector-damaged-e2e-"))
  const folder = (name: string) => path.join(root, name)
  await Promise.all(["home", "data", "config", "cache", "state", "tmp"].map((name) => mkdir(folder(name))))
  const start = async () => {
    const app = await _electron.launch({
      executablePath: createRequire(import.meta.url)("electron") as string,
      args: [directory, ...(process.env.VECTOR_COMPUTER_E2E_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])],
      cwd: folder("home"),
      env: {
        PATH: process.env.PATH ?? "",
        DISPLAY: process.env.DISPLAY ?? "",
        ...(process.env.XAUTHORITY ? { XAUTHORITY: process.env.XAUTHORITY } : {}),
        SystemRoot: process.env.SystemRoot ?? "",
        HOME: folder("home"),
        USERPROFILE: folder("home"),
        APPDATA: folder("config"),
        LOCALAPPDATA: folder("data"),
        XDG_DATA_HOME: folder("data"),
        XDG_CONFIG_HOME: folder("config"),
        XDG_CACHE_HOME: folder("cache"),
        XDG_STATE_HOME: folder("state"),
        TMPDIR: folder("tmp"),
        TEMP: folder("tmp"),
        TMP: folder("tmp"),
        VECTOR_DISABLE_DEFAULT_PLUGINS: "true",
      },
    })
    const userData = await app.evaluate((electron) => electron.app.getPath("userData"))
    expect(userData.startsWith(root)).toBe(true)
    return { app, userData }
  }
  try {
    const first = await start()
    await first.app.firstWindow()
    await first.app.close()
    await Promise.all(Object.entries(DAMAGED).map(([name, text]) => writeFile(path.join(first.userData, name), text)))

    const again = await start()
    const page = await again.app.firstWindow({ timeout: 30_000 })
    await expect(page.locator("#root > *").first()).toBeAttached()
    await again.app.close()
    const files = await readdir(again.userData)
    for (const name of Object.keys(DAMAGED))
      expect(files.filter((file) => file.startsWith(`${name}.damaged-`))).toHaveLength(1)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
})
