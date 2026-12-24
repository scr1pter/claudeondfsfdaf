// The header's Live pill, the rail's Live button and ⌘⇧L (audit 1: 38, 45, 49, 50): what opens the list and what does
// not, a list that keeps the focus while sessions change, and where the shortcut goes on a page without the header.
// Run: bunx playwright test e2e/signature/live.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { installScenario, projects, WARN_ID } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

/** The app with the sidebar in this mode. The page's connection to the server tells it what works, over and over. */
async function open(page: Page, input: { mode: "rail" | "hidden"; mac?: boolean; working?: string[]; asks?: boolean }) {
  const setup = scenario()
  const states = new Map<string, "busy" | "idle">()
  if (input.mac) await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }))
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(
    page,
    {
      ...setup,
      mock: {
        ...setup.mock,
        sessionStatus: Object.fromEntries((input.working ?? ["ses_recheck"]).map((id) => [id, { type: "busy" }])),
        permissions: input.asks ? setup.mock.permissions : [],
        eventRetry: 200,
        events: () =>
          [...states].map(([sessionID, type]) => ({
            directory: projects[0]!.directory,
            payload: { type: "session.status", properties: { sessionID, status: { type } } },
          })),
      },
    },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  await seedSignature(page, {
    on: true,
    storage: { ...setup.storage, "vector.global.dat:shell.sidebar": JSON.stringify({ mode: input.mode }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return { status: (id: string, type: "busy" | "idle") => void states.set(id, type) }
}

const pill = (page: Page) => page.locator('[data-vxs-part="live-pill"]')
const popover = (page: Page) => page.locator("[data-vxs-live-popover]")
const railPopover = (page: Page) => page.locator("[data-vxs-rail-live]")
const row = (page: Page, title: string) => popover(page).getByRole("button", { name: title })
const editor = (page: Page) => page.locator('[data-component="prompt-input"]')

/** Settings takes the whole window: its own first row has the pill, and Escape closes the list before the page. */
async function listInSettings(page: Page) {
  await expect(page).toHaveURL(/\/place\/settings/)
  await expect(page.locator('[data-vxs-settings="root"]').locator('[data-vxs-part="live-pill"]')).toBeVisible()
  await expect(pill(page)).toHaveCount(1)
  await page.keyboard.press("Meta+Shift+L")
  await expect(popover(page)).toHaveCount(1)
  await expect(row(page, "Recheck keyboard focus")).toBeVisible()
  await expect(railPopover(page)).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(popover(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/place\/settings/)
  await page.keyboard.press("Escape")
  await expect(page).toHaveURL(/ses_/)
}

test("the list does not come back by itself when a session starts after the last one ended", async ({ page }) => {
  const feed = await open(page, { mode: "rail" })
  await pill(page).click()
  await expect(popover(page)).toBeVisible()
  feed.status("ses_recheck", "idle")
  await expect(pill(page)).toHaveCount(0)
  await expect(popover(page)).toHaveCount(0)

  await editor(page).click()
  await page.keyboard.type("Fix the ")
  feed.status("ses_installer", "busy")
  await expect(pill(page)).toBeVisible()
  await page.keyboard.type("tests")
  await expect(popover(page)).toHaveCount(0)
  await expect(editor(page)).toHaveText("Fix the tests")
})

for (const from of ["pill", "rail"] as const)
  test(`a session that starts leaves the focus on a row of the list the ${from} opened`, async ({ page }) => {
    const feed = await open(page, { mode: "rail" })
    if (from === "pill") await pill(page).click()
    if (from === "rail") await page.locator('[data-rail="live"]').click()
    await row(page, "Recheck keyboard focus").focus()
    feed.status("ses_installer", "busy")
    await expect(popover(page).locator('[data-vxs-part="live-row"]')).toHaveCount(2)
    await expect(row(page, "Recheck keyboard focus")).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(/ses_recheck/)
  })

test("⌘⇧L opens one list beside a rail: the pill's, in a session and in Settings", async ({ page }) => {
  await open(page, { mode: "rail", mac: true })
  await expect(pill(page)).toBeVisible()
  await page.keyboard.press("Meta+Shift+L")
  await expect(popover(page)).toHaveCount(1)
  await expect(railPopover(page)).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(popover(page)).toHaveCount(0)

  await page.locator('[data-rail="settings"]').click()
  await listInSettings(page)
  await expect(page.locator('[data-rail="settings"]')).toBeVisible()
})

test("⌘⇧L with the sidebar hidden: the pill's list in a session and in Settings, and it stays hidden", async ({
  page,
}) => {
  await open(page, { mode: "hidden", mac: true })
  await expect(pill(page)).toBeVisible()
  await page.keyboard.press("Meta+Shift+L")
  await expect(popover(page)).toBeVisible()
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(popover(page)).toHaveCount(0)

  await page.keyboard.press("Meta+Comma")
  await listInSettings(page)
  await expect(page.locator("[data-vxs-sidebar]")).toHaveCount(0)
})

for (const mac of [true, false])
  test(`the pill's tooltip shows the keys of ${mac ? "a Mac" : "the other systems"}`, async ({ page }) => {
    await open(page, { mode: "rail", mac })
    await expect(pill(page)).toHaveAttribute("title", mac ? "Live  ⌘⇧L" : "Live  Ctrl+Shift+L")
  })
