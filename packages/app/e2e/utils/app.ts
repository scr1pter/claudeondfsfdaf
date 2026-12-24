// The places where the two designs keep the same thing under different names. Each helper finds it in whichever design
// the page is in, so one spec runs in both. Prefer a plain role and name in the spec: most of the app needs no helper.

import { expect, type Locator, type Page } from "@playwright/test"

/** The pages of the new design's Settings whose row may still open today's dialog. Built? Take the name out. */
const TODAYS = [
  "Remote",
  "Production",
  "Memory",
  "Vector Local",
  "Spend limits",
  "Default models",
  "Environment & servers",
  "Repository trust",
]

/** Whether the page is in the new design. Ask once it shows something: the design is set while the app starts. */
export async function signature(page: Page) {
  return (await page.locator('html[data-shell="signature"]').count()) > 0
}

/** Opens Settings from its button, at `tab` when given, and returns Settings. */
export async function openSettings(page: Page, tab?: string) {
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  return settingsAt(page, tab)
}

/** The open Settings, moved to `tab` when given: the old design's dialog, or the new design's page. */
export async function settingsAt(page: Page, tab?: string): Promise<Locator> {
  const dialog = page.locator(".settings-v2-workspace")
  const place = page.locator('[data-vxs-settings="root"]')
  await expect(dialog.or(place).first()).toBeVisible()
  // Today's dialog over the new design's Settings: back to those first, for another of their pages.
  if (tab && (await dialog.isVisible()) && (await place.isVisible())) {
    await dialog.getByRole("button", { name: "Back", exact: true }).click()
    await expect(dialog).toHaveCount(0)
  }
  if (await dialog.isVisible()) {
    if (tab) await dialog.getByRole("tab", { name: tab, exact: true }).click()
    return dialog
  }
  if (!tab) return place
  const row = place
    .getByRole("navigation", { name: "Settings pages" })
    .getByRole("button")
    .filter({ has: page.getByText(tab, { exact: true }) })
  await row.click()
  const own = row.and(page.locator('[aria-current="page"]'))
  await expect(TODAYS.includes(tab) ? dialog.or(own) : own).toBeVisible()
  return (await dialog.isVisible()) ? dialog : place
}

/** What opens the Settings pages, or the page named `tab`: the old design's tabs, the new design's rows. */
export function settingsRows(settings: Locator, tab?: string) {
  // The old dialog keeps the tab of a page this computer does not have, hidden.
  const rows = settings.locator('[role="tab"], [data-settings-page]').filter({ visible: true })
  return tab ? rows.filter({ has: settings.page().getByText(tab, { exact: true }) }) : rows
}

/** The word on the Hands page of Settings that says whether it is ready. */
export function handsStatus(settings: Locator) {
  return settings.locator('[data-computer-status] [role="status"], [data-vxs-hands] [data-vxs-settings="status"]')
}

/** A part of the Hands page of Settings: "working", "always", "company", "blocked" or "screenshots". */
export function handsSection(settings: Locator, name: string) {
  return settings.locator(`[data-section="${name}"], [data-section="vxs.settings.hands.${name}"]`)
}

/** The messages waiting for the running turn to end. */
export function followups(page: Page) {
  return page.locator('[data-component="session-followup-dock"], [data-vxs-composer="queue"]')
}

/** The line over the message box that says how long the turn has run and what it is doing. */
export function workLine(page: Page) {
  return page.locator(
    '[data-component="session-composer-region"] > [role="status"], [data-vxs-composer="work"] > [role="status"]',
  )
}

/** Leaves Settings. A page that still opens the old dialog leaves the new design's Settings behind it, so both close. */
export async function closeSettings(page: Page) {
  const dialog = page.locator(".settings-v2-workspace")
  const place = page.locator('[data-vxs-settings="root"]')
  await expect(dialog.or(place).first()).toBeVisible()
  if (await dialog.isVisible()) await dialog.getByRole("button", { name: "Back", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  if (await place.isVisible()) await place.getByRole("button", { name: "Close settings", exact: true }).click()
  await expect(place).toHaveCount(0)
}

/** Clicks an entry of the sidebar. The new design keeps some of them in its More menu, which this opens. */
export async function openSidebarEntry(page: Page, entry: Locator) {
  const more = page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true })
  await expect(entry.or(more).first()).toBeVisible()
  if (!(await entry.isVisible())) await more.click()
  await entry.click()
}

/** The open list of models: a dialog in the old design, a popover over its chip in the new one. */
export function modelPicker(page: Page) {
  return page.locator(".vector-select-model-dialog, .vector-model-popover, [data-vxs-picker]")
}

/** The search of the open list of models. */
export function modelSearch(page: Page) {
  return modelPicker(page).getByPlaceholder("Search models")
}

/** The headers of the open list of models that open and close their rows, or the one named `label`. */
export function modelSections(page: Page, label?: string) {
  const heads = modelPicker(page).locator('button[data-model-section-toggle], button[data-slot="head"]')
  return label ? heads.filter({ hasText: label }) : heads
}

/** A model in the open list by its accessible name, such as "Opus (latest), Claude Code". */
export function modelRow(page: Page, name: string | RegExp) {
  const named = { name, exact: typeof name === "string" }
  return modelPicker(page).getByRole("menuitemradio", named).or(modelPicker(page).getByRole("button", named))
}

/** The rows of the composer's open Mode menu (Normal, Quick, Fast, Deep research). */
export function speeds(page: Page) {
  const menu = page.locator('[data-component="prompt-mode-menu"]')
  return menu.getByRole("button").or(menu.getByRole("menuitemradio"))
}

/** Opens the composer's Mode menu and reads the names in it, a "Preview" pill included, without what they do. */
export async function openSpeeds(page: Page) {
  await page.locator('[data-action="prompt-execution-mode"]').filter({ visible: true }).first().click()
  await expect(speeds(page).first()).toBeVisible()
  return speeds(page).evaluateAll((rows) =>
    rows.map((row) => (row.querySelector('[data-slot="name"]') ?? row.querySelector("span span"))?.textContent?.trim()),
  )
}

/**
 * Opens the agent launcher with nothing asked of the agent yet, from a session. The old design has a button for it. In
 * the new one the message box offers to delegate what is written there, and the launcher opens on that text.
 */
export async function openLauncher(page: Page) {
  const button = page.getByRole("button", { name: "New workspace", exact: true })
  await expect(button.or(page.locator("[data-vxs-sidebar]")).first()).toBeVisible()
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  if (await button.isVisible()) {
    await button.click()
    await expect(launcher).toBeVisible()
    return launcher
  }
  await page.locator('[data-component="prompt-input"]').filter({ visible: true }).first().click()
  // Text left from an earlier opening stays: the same words are not offered twice.
  await page.keyboard.type("Delegate this to an agent. ")
  await page.getByRole("button", { name: "Delegate", exact: true }).click()
  await expect(launcher).toBeVisible()
  await launcher.getByLabel("Agent instructions").fill("")
  return launcher
}
