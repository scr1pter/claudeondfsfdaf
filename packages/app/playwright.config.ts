import { fileURLToPath } from "node:url"
import { defineConfig, devices } from "@playwright/test"

const port = Number(process.env.PLAYWRIGHT_PORT ?? 3000)
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${port}`
const serverHost = process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"
const serverPort = process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"
const command =
  process.env.PLAYWRIGHT_PREVIEW === "1"
    ? `bunx vite preview --config e2e/vite.config.ts --outDir dist-e2e --host 127.0.0.1 --port ${port}`
    : `bun run dev -- --host 0.0.0.0 --port ${port}`
const reuse = !process.env.CI
const workers = Number(process.env.PLAYWRIGHT_WORKERS ?? (process.env.CI ? 5 : 0)) || undefined
export default defineConfig({
  testDir: "./e2e",
  testIgnore: [
    process.env.VECTOR_PERFORMANCE === "1" ? "performance/**/*.test.ts" : "performance/**",
    "**/public-share-viewer.spec.ts",
    // The acceptance suite starts a real engine and app of its own: e2e/acceptance/acceptance.playwright.config.ts.
    "acceptance/**",
  ],
  globalSetup: fileURLToPath(new URL("./e2e/utils/prepare-server.ts", import.meta.url)),
  outputDir: "./e2e/test-results",
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: process.env.PLAYWRIGHT_FULLY_PARALLEL === "1",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers,
  reporter: [["html", { outputFolder: "e2e/playwright-report", open: "never" }], ["line"]],
  webServer: {
    command,
    url: baseURL,
    reuseExistingServer: reuse,
    timeout: 120_000,
    env: {
      VITE_VECTOR_SERVER_HOST: serverHost,
      VITE_VECTOR_SERVER_PORT: serverPort,
    },
  },
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
})
