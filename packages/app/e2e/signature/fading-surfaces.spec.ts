// A surface that is closing fades out for a tenth of a second. It is gone for the person by then: an Escape pressed in
// that time is meant for the page below. Each test holds the surface in its fade, so the second key always comes then.
// Run: bunx playwright test e2e/signature/fading-surfaces.spec.ts
import { expect, test, type Page } from "@playwright/test"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { fakeScheduler, nightly } from "../tools/signature-scenarios/automations"
import { seedSignature } from "./flag"
import { open } from "./vectorscope-fixture"

const place = (page: Page, id: string) => page.locator(`[data-vxs-place="${id}"]`)
const verb = (page: Page, name: string) =>
  page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: new RegExp(`^${name}`) })
const fading = (page: Page, surface: string) => page.locator(`[data-vxs="${surface}"][data-closed]`)

/** Every fade stands still from now on. */
async function hold(page: Page) {
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.addStyleTag({
    content: `html[data-shell="signature"] [data-vxs][data-closed] { animation-play-state: paused !important }`,
  })
}
async function start(page: Page) {
  const { from } = await open(page, { review: true })
  await page.keyboard.press("Escape")
  await expect(place(page, "vectorscope")).toHaveCount(0)
  await hold(page)
  return from
}
async function settings(page: Page, name: string) {
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
  await place(page, "settings").getByRole("button", { name, exact: true }).click()
}

test("a list of Settings that fades out leaves Escape to Settings", async ({ page }) => {
  const from = await start(page)
  await settings(page, "Appearance")
  await page.getByRole("button", { name: "When the sidebar is hidden" }).click()
  await expect(page.getByRole("menuitemradio", { name: "Hide completely" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(fading(page, "menu")).toHaveCount(1)
  await expect(place(page, "settings")).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(place(page, "settings")).toHaveCount(0)
  expect(page.url()).toBe(from)
})

test("a popover that fades out leaves Escape to the page", async ({ page }) => {
  const setup = scenario()
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await fakeScheduler(page, [nightly])
  // With the sidebar hidden the page's header says what is live.
  const sidebar = JSON.stringify({ mode: "hidden", width: 383, collapsed: "hidden" })
  await seedSignature(page, { storage: { ...setup.storage, [SIDEBAR_KEY]: sidebar } })
  await page.goto("/place/automations")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await hold(page)
  await place(page, "automations")
    .getByRole("button", { name: /^Live: / })
    .click()
  await expect(page.locator('[data-vxs="popover"]')).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(fading(page, "popover")).toHaveCount(1)
  await expect(place(page, "automations")).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(place(page, "automations")).toHaveCount(0)
})

test("a dialog that fades out leaves Escape to the page", async ({ page }) => {
  const from = await start(page)
  await verb(page, "More").click()
  await page.getByRole("menuitem", { name: /^MCP/ }).click()
  const dialog = page.getByRole("dialog", { name: "MCPs" })
  await expect(dialog).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(fading(page, "dialog")).toHaveCount(1)
  await expect(place(page, "connections")).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(place(page, "connections")).toHaveCount(0)
  expect(page.url()).toBe(from)
})
