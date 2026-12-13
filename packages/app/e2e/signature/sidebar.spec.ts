// The sidebar's top and footer (U08) with the flag on: the six verbs, the hooks and names kept from today's sidebar
// (TESTS 2.9), and the More and Help menus by keyboard alone (FRAME 3.2: Esc hands focus back to the row).
// Run: bunx playwright test e2e/signature/sidebar.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

async function open(page: Page) {
  const setup = scenario()
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const verbs = (page: Page) => page.locator('[data-vxs-part="sidebar-verbs"]')
const footer = (page: Page) => page.locator("[data-vector-nav-footer]")

test("six verbs, with On-call fourth", async ({ page }) => {
  await open(page)
  await expect(verbs(page).locator('[data-component="vxs-row"] [data-slot="label"]')).toHaveText([
    "New session",
    "Search",
    "Automations",
    "On-call",
    "Vectorscope",
    "More",
  ])
})

test("today's hooks and names stay on the parts that play the same role", async ({ page }) => {
  await open(page)
  await expect(page.locator("[data-vector-mode-switch]").getByRole("button", { name: "editor" })).toHaveAttribute(
    "aria-pressed",
    "false",
  )
  await expect(page.locator("[data-vector-mode-switch] button:last-child")).toHaveAccessibleName("Editor")
  await expect(verbs(page).locator('[data-tour="nav-pull-requests"]')).toContainText("Vectorscope")
  await expect(footer(page).getByRole("button", { name: "Settings", exact: true })).toHaveAttribute(
    "data-vector-settings",
  )
  await expect(footer(page).getByRole("button", { name: "Help", exact: true })).toHaveAttribute(
    "data-tour",
    "nav-getting-started",
  )
  // No update is waiting in this scenario, so there is no Update button.
  await expect(footer(page).locator("[data-vector-update]")).toHaveCount(0)
})

test("the More menu works by keyboard and hands focus back to its row", async ({ page }) => {
  await open(page)
  // By its popup, not its role: the rest of the page is hidden from assistive technology while the menu is open.
  const more = verbs(page).locator("[aria-haspopup]")
  await expect(more).toHaveAccessibleName("More")
  await more.focus()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: "More" })
  await expect(menu.getByRole("menuitem", { name: "Agent Dashboard" })).toBeFocused()
  await expect(more).toHaveAttribute("aria-expanded", "true")
  await expect(menu.locator('[data-tour="nav-agent-dashboard"]')).toHaveCount(1)
  await expect(menu.locator('[data-tour="nav-mcp"]')).toHaveText("MCP")
  await expect(menu.locator('[data-tour="nav-plugins"]')).toHaveText("Plugins")
  // The Help button alone carries its tour anchor, also while the menu with Getting started is open.
  await expect(page.locator('[data-tour="nav-getting-started"]')).toHaveCount(1)
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("menuitem", { name: "MCP" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(more).toBeFocused()
})

test("the Help menu starts with Take the tour and hands focus back to Help", async ({ page }) => {
  await open(page)
  const help = footer(page).locator("[aria-haspopup]")
  await expect(help).toHaveAccessibleName("Help")
  await help.focus()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: "Help" })
  await expect(menu.getByRole("menuitem").first()).toHaveText("Take the tour")
  await expect(menu.getByRole("menuitem", { name: "Take the tour" })).toBeFocused()
  await expect(menu.getByRole("menuitem")).toContainText([
    "Take the tour",
    "Docs",
    "Best practices",
    "Changelog",
    "Send feedback",
    "Diagnostics",
  ])
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(help).toBeFocused()
})
