// The GitHub and GitLab dialogs with Vector Local on: each says what is off and offers to allow it, in both designs.
// Fakes only: the bridge, the policy and the repositories are answered by the test, and nothing reaches GitHub.
import { expect, test, type Page } from "@playwright/test"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { installScenario } from "../tools/signature-scenarios/base"
import onboarding from "../tools/signature-scenarios/onboarding"
import sessionDialogs from "../tools/signature-scenarios/session-dialogs"
import { seedSignature } from "../signature/flag"

const LOCAL = {
  policy: { ...LocalPolicy.OFF, enabled: true },
  locked: [],
  log: { directory: "/Users/you/.local/share/vector/local", retain_days: 30 },
  agent: false,
  sources: LocalSources.SOURCES,
}

async function open(page: Page, setup: ReturnType<typeof sessionDialogs>, on: boolean, path: string) {
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/\/local(?:\?|$)/, (route) =>
    ["fetch", "xhr"].includes(route.request().resourceType())
      ? route.fulfill({ json: LOCAL, headers: { "access-control-allow-origin": "*" } })
      : route.fallback(),
  )
  await seedSignature(page, { on, storage: setup.storage })
  await page.goto(path)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

async function expectOff(page: Page, name: string, service: string) {
  const dialog = page.getByRole("dialog", { name })
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-component="local-off"]')).toHaveCount(2)
  const off = dialog.locator(`[data-component="local-off"][data-source="${service}"]`)
  await expect(off).toContainText("Off in Vector Local")
  await expect(dialog.locator('[data-component="local-off"][data-source="git-remote"]')).toContainText(
    "Vector's own git fetches and pushes",
  )
  await off.getByRole("button", { name: "Allow…" }).click()
  await expect(page.locator(".vector-local-allow-dialog")).toBeVisible()
}

const push = (page: Page, on: boolean) => {
  const setup = sessionDialogs({ github: { state: "repos" }, gitlab: true })
  return open(page, setup, on, on ? setup.paths.session : "/")
}
const clone = (page: Page, on: boolean) => {
  const setup = onboarding({ desktop: { github: "in" } })
  return open(page, setup, on, on ? setup.paths["new-session"] : "/")
}

test.describe("the new design", () => {
  for (const host of ["GitHub", "GitLab"]) {
    test(`Push to ${host} says it is off in Vector Local`, async ({ page }) => {
      await push(page, true)
      await expect(page.locator('[data-vxs-part="session-menu-trigger"]')).toBeVisible()
      await page.keyboard.press("Meta+k")
      const search = page.getByRole("dialog", { name: "Search" })
      await search.getByRole("combobox").fill(`Push to ${host}…`)
      await search.getByRole("option", { name: `Push to ${host}…` }).click()
      await expectOff(page, `Push to ${host}`, host.toLowerCase())
    })
  }

  test("Open from GitHub says it is off in Vector Local", async ({ page }) => {
    await clone(page, true)
    const setup = page.getByRole("region", { name: "Get set up" })
    await setup.getByRole("button", { name: "Clone from GitHub…" }).click()
    await expectOff(page, "Open from GitHub", "github")
  })
})

test.describe("the old design", () => {
  // Its push dialogs open from Vector Cloud's connections.
  for (const host of ["GitHub", "GitLab"]) {
    test(`Push to ${host} says it is off in Vector Local`, async ({ page }) => {
      await push(page, false)
      await page.getByRole("button", { name: "Vector Cloud", exact: true }).click()
      await page.getByRole("button", { name: "Connections", exact: true }).click()
      await page.getByRole("button", { name: `Push to ${host}` }).click()
      await expectOff(page, `Push to ${host}`, host.toLowerCase())
    })
  }

  test("Open from GitHub says it is off in Vector Local", async ({ page }) => {
    await clone(page, false)
    await page.locator('[data-action$="open-github"]').first().click()
    await expectOff(page, "Open from GitHub", "github")
  })
})
