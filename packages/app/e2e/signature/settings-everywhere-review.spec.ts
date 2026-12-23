// Settings > Vector everywhere and Settings > Review in the Signature shell (U42B). No board draws them. Vector
// everywhere's switch is off, so its row is not in the navigation; its body is checked in a fixture with a desktop
// stand-in (e2e/fixtures/signature-everywhere.tsx). The engine is faked: no job and no review is run.
// Run: bunx playwright test e2e/signature/settings-everywhere-review.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import agents, { type AgentsOptions } from "../tools/signature-scenarios/agents"
import { installScenario } from "../tools/signature-scenarios/base"
import { mockVectorServer } from "../utils/mock-server"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function openSettings(page: Page, id: string, input: AgentsOptions & { sidebar?: number } = {}) {
  const setup = agents({ ...input, settings: id })
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
}

const review = (page: Page) => page.locator('[data-vxs-review="page"]')

test("review: turning reviews off saves today's patch", async ({ page }) => {
  await openSettings(page, "review")
  const view = review(page)
  const save = view.getByRole("button", { name: "Save Vectorscope settings" })
  await expect(save).toBeDisabled()
  await view.getByRole("switch", { name: "Enable reviews" }).click()
  const request = page.waitForRequest(
    (next) => next.method() === "PATCH" && next.url().includes("/global/config"),
  )
  await save.click()
  const anyway = page.getByRole("button", { name: "Save anyway" })
  await anyway
    .waitFor({ timeout: 5_000 })
    .then(() => anyway.click())
    .catch(() => {})
  expect((await request).postDataJSON()).toEqual({
    agent: { vectorscope: { model: "", variant: "", disable: true } },
  })
  await expect(view.getByText("Vectorscope settings saved.")).toBeVisible()
})

test("review: discard puts the saved value back, and a guest sees no form", async ({ page }) => {
  await openSettings(page, "review")
  const toggle = review(page).getByRole("switch", { name: "Enable reviews" })
  await toggle.click()
  await review(page).getByRole("button", { name: "Discard changes" }).click()
  await expect(toggle).toBeChecked()

  await openSettings(page, "review", { engine: "guest" })
  await expect(review(page).getByText("These settings are for the server's owner")).toBeVisible()
  await expect(review(page).getByRole("switch")).toHaveCount(0)
})

test("review fits with the sidebar at 228 and 460, and everywhere has no row while it is off", async ({ page }) => {
  for (const sidebar of [228, 460]) {
    await openSettings(page, "review", { sidebar })
    await review(page).getByRole("switch", { name: "Enable reviews" }).waitFor()
    expect(await review(page).evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  }
  await expect(page.getByRole("link", { name: "Vector everywhere" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Vector everywhere" })).toHaveCount(0)
})

test("everywhere: a desktop's settings are changed with today's requests", async ({ page }) => {
  const directory = "/vector/fixture"
  await mockVectorServer(page, {
    directory,
    project: { id: "fixture", worktree: directory, vcs: "git", name: "Fixture" },
    provider: { all: [], connected: [], default: {} },
    pageMessages: () => ({ items: [] }),
    globalConfig: { everywhere: { enabled: true } },
  })
  await page.route(/\/experimental\/session(?:\?|$)/, (route) => route.fulfill({ json: [] }))
  await page.route(/\/experimental\/shell\/unattended(?:\?|$)/, (route) => route.fulfill({ json: {} }))
  await page.route(/\/local(?:\?|$)/, (route) => route.fulfill({ json: { policy: { enabled: false } } }))
  await page.setViewportSize({ width: 800, height: 900 })
  await page.goto("/e2e/fixtures/signature-everywhere.html")
  const view = page.locator('[data-vxs-everywhere="page"]')
  const enable = view.getByRole("button", { name: "Allow this computer to take jobs" })
  const disable = view.getByRole("button", { name: "Stop taking jobs" })
  // The fixture answers the first write with "cancelled", which changes nothing and says nothing.
  await enable.click()
  await expect(enable).toBeEnabled()
  await enable.click()
  await expect(disable).toBeEnabled()
  await view.getByRole("textbox", { name: "Minutes per job" }).fill("45")
  await view.getByRole("button", { name: "Save settings" }).click()
  await view.getByRole("button", { name: "Choose a folder" }).click()
  await view.getByRole("textbox", { name: "GitHub repository" }).fill("acme/widgets")
  await view.getByRole("button", { name: "Allow this folder" }).click()
  await expect(view.getByText("acme/widgets", { exact: true })).toBeVisible()
  await view.getByRole("button", { name: "Refresh, Jobs on this computer" }).click()
  await expect(view.getByText("No jobs have run on this computer.")).toBeVisible()
  await view.getByRole("button", { name: "Remove folder, acme/widgets" }).click()
  await expect(view.getByText("No folders are listed.")).toBeVisible()
  await disable.click()
  await expect(enable).toBeEnabled()
  const writes = await page.evaluate(
    () =>
      (window as unknown as { everywherePreferenceFixture: { writes: { settings: Record<string, unknown> }[] } })
        .everywherePreferenceFixture.writes,
  )
  expect(writes.map((write) => write.settings.enabled)).toEqual([true, true, true, true, true, false])
  expect(writes[2]!.settings.minutes).toBe(45)
})
