// The places where the two designs keep the same thing under different names. Each helper finds it in whichever design
// the page is in, so one spec runs in both. Prefer a plain role and name in the spec: most of the app needs no helper.

import { expect, type Locator, type Page } from "@playwright/test"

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
  // A page the new design does not have yet opens the old dialog at that page, and its row is not selected.
  await expect(dialog.or(row.and(page.locator('[aria-current="page"]')))).toBeVisible()
  return (await dialog.isVisible()) ? dialog : place
}

/** What opens the Settings pages, or the page named `tab`: the old design's tabs, the new design's rows. */
export function settingsRows(settings: Locator, tab?: string) {
  const rows = settings.locator('[role="tab"], [data-settings-page]')
  return tab ? rows.filter({ has: settings.page().getByText(tab, { exact: true }) }) : rows
}

/** The messages waiting for the running turn to end. */
export function followups(page: Page) {
  return page.locator('[data-component="session-followup-dock"], [data-vxs-composer="queue"]')
}

/** The line over the message box that says how long the turn has run and what it is doing. */
export function workLine(page: Page) {
  // The message box has a status of its own, for screen readers.
  return page.locator('[data-component="session-composer-region"] [role="status"]:not(form *)')
}
