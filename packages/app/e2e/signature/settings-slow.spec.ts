// A Settings page draws at once and stays, whatever is slow to answer (audit 4: 139, 140).
// Run: bunx playwright test e2e/signature/settings-slow.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/settings"
import { seedSignature } from "./flag"

async function open(
  page: Page,
  name: "agents" | "updates",
  before: () => Promise<unknown>,
  engine?: () => Promise<unknown>,
) {
  const setup = scenario({ settings: name })
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await engine?.()
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await before()
  await page.keyboard.press("F9")
}

const title = (page: Page) => page.locator('[data-vxs-settings="content"] h1')

test("Agents does not wait for the check of who owns the engine", async ({ page }) => {
  const asked: string[] = []
  const headers = { "access-control-allow-origin": "*" }
  await open(
    page,
    "agents",
    async () => {},
    async () => {
      // An engine that keeps helper limits, so the page checks who owns it, and never answers that check.
      await page.route(/\/experimental\/capabilities/, (route) =>
        route.fulfill({
          status: 200,
          headers,
          contentType: "application/json",
          body: JSON.stringify({ subagentLimits: true }),
        }),
      )
      await page.route(/\/experimental\/workflow\/saved/, (route) => void asked.push(route.request().url()))
    },
  )
  await expect.poll(() => asked.length).toBeGreaterThan(0)
  await expect(title(page)).toBeVisible()
})

test("opening the third-party notices keeps the page while the file loads", async ({ page }) => {
  const asked: string[] = []
  await open(page, "updates", () =>
    page.route(/THIRD_PARTY_NOTICES/i, (route) => void asked.push(route.request().url())),
  )
  const read = page.locator('[data-vxs-about="notices"] button').first()
  await read.click()
  await expect.poll(() => asked.length).toBeGreaterThan(0)
  await expect(title(page)).toBeVisible()
  await expect(read).toBeFocused()
})

// Audit 4: 143.
test("Usage says whose counts it shows when the server is on another machine", async ({ page }) => {
  const away = "http://build-box.local:4096"
  const setup = scenario({ settings: "usage" })
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // The other machine answers as the stand-in engine does.
  await page.route(`${away}/**`, (route) =>
    route.fetch({ url: route.request().url().replace(away, "http://127.0.0.1:4096") }).then(
      (response) => route.fulfill({ response }),
      () => route.abort(),
    ),
  )
  await seedSignature(page, {
    storage: {
      ...setup.storage,
      "vector.global.dat:server": JSON.stringify({ list: [{ type: "http", http: { url: away } }] }),
      "vector.settings.dat:defaultServerUrl": away,
    },
  })
  await page.goto("/")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(page.locator('[data-vxs-settings="content"]')).toContainText("Counted on this server.")
})
