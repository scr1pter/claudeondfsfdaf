// Settings > Browser: saving reloads the engine, which stops what is running, so it asks first (audit 4: 135).
// Run: bunx playwright test e2e/signature/settings-browser-stop.spec.ts (CI only).
import { expect, test } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/settings"
import { seedSignature } from "./flag"

test("a Browser setting asks before it stops running work, and saves only on yes", async ({ page }) => {
  const patches: unknown[] = []
  const setup = scenario({ settings: "browser", board: "general" })
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "*",
    "access-control-allow-headers": "*",
  }
  await page.route(/\/global\/config(?:\?|$)/, (route) => {
    if (route.request().method() === "PATCH") patches.push(route.request().postDataJSON())
    return route.fulfill({ status: 200, headers, contentType: "application/json", body: "{}" })
  })
  await page.route(/\/session\/status(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      headers,
      contentType: "application/json",
      body: JSON.stringify({ ses_warn: { type: "busy" } }),
    }),
  )
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  const use = page.getByRole("switch", { name: "Vector can use the browser" })
  await use.locator("xpath=..").click()
  const question = page.getByRole("alertdialog")
  await expect(question).toBeVisible()
  expect(patches).toEqual([])
  await question.getByRole("button", { name: "Cancel" }).click()
  await expect(question).toHaveCount(0)
  expect(patches).toEqual([])
  await use.locator("xpath=..").click()
  await question.getByRole("button").last().click()
  await expect.poll(() => patches.length).toBe(1)
})
