// The dot on today's status button says how the server is: one color at a time.
import { expect, test } from "@playwright/test"
import { seedSignature } from "../signature/flag"
import scenario, { installScenario } from "../tools/signature-scenarios/base"

test("a reachable server gets no bad color, and an unreachable one gets no good one", async ({ page }) => {
  const setup = scenario()
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: false, storage: setup.storage, settings: { general: { showStatus: true } } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const colors = () =>
    page
      .getByRole("button", { name: "Status", exact: true })
      .locator("div.rounded-full")
      .evaluate((dot) => [...dot.classList].filter((name) => name.startsWith("bg-")))
  await expect.poll(colors).toEqual(["bg-icon-success-base"])
  await page.route(/\/global\/(health|event)/, (route) => route.abort())
  await expect.poll(colors, { timeout: 40_000 }).toEqual(["bg-icon-critical-base"])
})
