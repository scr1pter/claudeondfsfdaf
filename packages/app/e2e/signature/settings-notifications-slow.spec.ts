// Settings > Notifications draws at once, whatever vectordev.ai takes to say what the plan is (audit 4: 137).
// Run: bunx playwright test e2e/signature/settings-notifications-slow.spec.ts (CI only).
import { expect, test } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/settings"
import { seedSignature } from "./flag"

test("the page does not wait for the plan", async ({ page }) => {
  const setup = scenario({ settings: "notify" })
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // A desktop whose account stops answering about the plan once the app is up.
  await page.addInitScript(() => {
    const vectorAccount = {
      status: async () => ({ authenticated: true, pending: false }),
      codium: () => (document.documentElement.dataset.hang ? new Promise(() => {}) : Promise.resolve(undefined)),
      onChange: () => () => {},
    }
    Object.defineProperty(Object.prototype, "vectorAccount", {
      configurable: true,
      get() {
        return this && this.platform === "web" && typeof this.openLink === "function" ? vectorAccount : undefined
      },
      set(value) {
        Object.defineProperty(this, "vectorAccount", { configurable: true, enumerable: true, writable: true, value })
      },
    })
  })
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.evaluate(() => (document.documentElement.dataset.hang = "1"))
  await page.keyboard.press("F9")
  await expect(page.locator('[data-vxs-settings="content"] h1')).toBeVisible()
  await expect(page.locator('[data-vxs-settings="content"]').getByRole("switch").first()).toBeAttached()
})
