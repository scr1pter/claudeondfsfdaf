import { expect, test, type Page } from "../utils/test"
import { openSettings } from "../utils/app"
import { setup } from "../utils/multiagent"

/** The app of an owner whose engine offers one release, with what its library was asked to install. */
async function library(page: Page) {
  const app = await setup(page, { capabilities: { subagentLimits: true, backgroundSubagents: true, workflows: true } })
  let installed = false
  const writes: unknown[] = []
  await page.route(/\/experimental\/workflow\/playbooks(?:\/install)?(?:\?|$)/, async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": route.request().headers()["access-control-request-headers"] ?? "*",
    }
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers })
    if (route.request().method() === "POST") {
      writes.push(route.request().postDataJSON())
      installed = true
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers,
        body: JSON.stringify({ name: "vector-check", version: "1.0.0" }),
      })
    }
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers,
      body: JSON.stringify([
        { name: "vector-check", version: "1.0.0", sha256: "a".repeat(64), installed, current: installed },
      ]),
    })
  })
  await app.open()
  return { app, writes }
}

test.describe("the old design", () => {
  test.use({ design: "old" })

  test("owner Settings installs only the selected release and starts no workflow", async ({ page }) => {
    const { app, writes } = await library(page)
    const settings = await openSettings(page, "Agents")
    const playbooks = settings.locator('[data-component="settings-playbooks"]')
    await expect(playbooks).toContainText("vector-check")
    await expect(playbooks).toContainText("Version 1.0.0")
    expect(writes).toEqual([])
    await playbooks.getByRole("button", { name: "Install", exact: true }).click()
    await expect(playbooks.getByRole("button", { name: "Installed", exact: true })).toBeDisabled()
    expect(writes).toEqual([{ name: "vector-check", version: "1.0.0", sha256: "a".repeat(64), replace: false }])
    expect(app.capture.workflow).toEqual([])
  })
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("owner Settings installs only the selected release and starts no workflow", async ({ page }) => {
    const { app, writes } = await library(page)
    const settings = await openSettings(page, "Agents")
    await settings
      .getByRole("region", { name: "Workflows", exact: true })
      .getByRole("button", { name: "Open", exact: true })
      .click()
    await expect(page).toHaveURL(/\/place\/settings\/playbooks$/)
    const release = settings.getByRole("list", { name: "Vector Playbooks", exact: true }).getByRole("listitem")
    await expect(release).toHaveCount(1)
    await expect(release).toContainText("vector-check")
    await expect(release).toContainText("Version 1.0.0")
    await expect(release).not.toContainText("Installed")
    expect(writes).toEqual([])
    await release.getByRole("button", { name: "Install vector-check", exact: true }).click()
    // Installed is a word, not a button: nothing is left to press.
    await expect(release).toContainText("Installed")
    await expect(release.getByRole("button")).toHaveCount(0)
    expect(writes).toEqual([{ name: "vector-check", version: "1.0.0", sha256: "a".repeat(64), replace: false }])
    expect(app.capture.workflow).toEqual([])
  })
})
