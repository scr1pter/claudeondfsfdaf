import { existsSync, readdirSync } from "node:fs"
import path from "node:path"
import { chromium, defineConfig, devices } from "@playwright/test"

// The acceptance suite drives the real app against a real engine and a scripted model server, all started by
// global-setup.ts. It is slow and stateful (one engine, one project), so it runs alone: one worker, no retries.
export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.ts",
  outputDir: "../test-results/acceptance",
  globalSetup: "./global-setup.ts",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [["html", { outputFolder: "../playwright-report/acceptance", open: "never" }], ["line"]],
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    launchOptions: {
      executablePath: chromiumPath(),
      // Loopback only, as for the engine: anything else goes to a closed port and fails at once, whatever proxy the
      // shell running the suite names.
      proxy: { server: "http://127.0.0.1:9", bypass: "127.0.0.1,localhost" },
    },
  },
  projects: [{ name: "acceptance", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
})

// Playwright's own Chromium when it is installed; otherwise the newest headless shell in the browsers folder, for a
// computer whose preinstalled browsers are a later Playwright's. VECTOR_ACCEPTANCE_CHROMIUM picks one outright.
function chromiumPath() {
  if (process.env.VECTOR_ACCEPTANCE_CHROMIUM) return process.env.VECTOR_ACCEPTANCE_CHROMIUM
  if (existsSync(chromium.executablePath())) return undefined
  const folder = process.env.PLAYWRIGHT_BROWSERS_PATH
  if (!folder || !existsSync(folder)) return undefined
  const shell = readdirSync(folder)
    .filter((name) => name.startsWith("chromium_headless_shell-"))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))
    .map((name) => path.join(folder, name, "chrome-headless-shell-linux64", "chrome-headless-shell"))
    .find((file) => existsSync(file))
  return shell
}
