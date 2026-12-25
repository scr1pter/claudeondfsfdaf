// The places where the two designs keep the same thing under different names. Each helper finds it in whichever design
// the page is in, so one spec runs in both. Prefer a plain role and name in the spec: most of the app needs no helper.

import { expect, type Locator, type Page } from "@playwright/test"

/** Whether the page is in the new design. Ask once it shows something: the design is set while the app starts. */
export async function signature(page: Page) {
  return (await page.locator('html[data-shell="signature"]').count()) > 0
}

/**
 * Waits until the permission question on screen takes an answer. For its first moment it takes none: a click then may
 * still be meant for what stood there before. The new design marks when that moment is over.
 */
export async function readPermission(page: Page) {
  await expect(
    page.locator('[data-component="dock-prompt"][data-kind="permission"], [data-vxs-composer="permission"]'),
  ).toBeVisible()
  if (await signature(page)) return expect(page.locator("[data-vxs-ask]:not([data-armed])")).toHaveCount(0)
  await page.waitForTimeout(600)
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
  await expect(row.and(page.locator('[aria-current="page"]'))).toBeVisible()
  return place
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
  if (await place.isVisible()) await place.getByRole("button", { name: "Back to Vector", exact: true }).click()
  await expect(place).toHaveCount(0)
}

/** Clicks an entry of the sidebar. The new design keeps some of them in its More menu, which this opens. */
export async function openSidebarEntry(page: Page, entry: Locator) {
  const more = page.locator("[data-vxs-sidebar]").getByRole("button", { name: "More", exact: true })
  await expect(entry.or(more).first()).toBeVisible()
  if (!(await entry.isVisible())) await more.click()
  await entry.click()
  // A closing menu takes no keys, so what is pressed next would be lost.
  await expect(page.locator('[data-vxs="menu"]')).toHaveCount(0)
}

/** The open Vectorscope: a sheet in the old design, a page in the new one. */
export function vectorscope(page: Page) {
  const name = { name: "Vectorscope", exact: true }
  // The page's right-hand part can bear the page's name too.
  return page.getByRole("dialog", name).or(page.getByRole("region", name)).first()
}

/** The open list of models: a dialog in the old design, a popover over its chip in the new one. */
export function modelPicker(page: Page) {
  return page.locator(".vector-select-model-dialog, .vector-model-popover, [data-vxs-picker]")
}

/** The search field of the open list of models. */
export function modelSearch(page: Page) {
  const picker = modelPicker(page)
  return picker.getByRole("searchbox").or(picker.getByRole("textbox", { name: "Search models", exact: true }))
}

/** The headers in the open list of models that open and close their section: all of them, or the one that says `label`. */
export function modelSections(page: Page, label?: string | RegExp) {
  const headers = modelPicker(page).locator('button[data-model-section-toggle], button[data-slot="head"]')
  return label ? headers.filter({ hasText: label }) : headers
}

/** The open list of models, top to bottom: the words of each header or caption with the keys of the rows under it. */
export function listedModels(page: Page) {
  return modelPicker(page)
    .locator(
      [
        '[data-slot="menu-v2-group-label"]:not(button)',
        '[data-slot="caption"]',
        '[data-slot="model-section-name"]',
        '[data-slot="head"] [data-slot="name"]',
        '[data-option-key]:not([data-model-section-toggle], [data-option-key^="action:"], [data-slot="head"], [data-slot="more"])',
      ].join(", "),
    )
    .evaluateAll((all) =>
      all.reduce<{ label: string; rows: string[] }[]>((sections, element) => {
        const key = element.getAttribute("data-option-key")
        if (!key) return [...sections, { label: element.textContent!.trim(), rows: [] }]
        return sections.map((section, index) =>
          index === sections.length - 1 ? { ...section, rows: [...section.rows, key] } : section,
        )
      }, []),
    )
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
 * Opens the agent launcher from a session. The old design has a button for it; in the new one it is in the "+" menu of
 * the computer the session is on.
 */
export async function openLauncher(page: Page) {
  const button = page.getByRole("button", { name: "New workspace", exact: true })
  const add = page.locator('[data-vxs-part="tree-host"]').getByRole("button", { name: /^New session on/ })
  await expect(button.or(add).first()).toBeVisible()
  const direct = await button.isVisible()
  await (direct ? button : add.first()).click()
  if (!direct) await page.getByRole("menuitem", { name: /^New workspace…/ }).click()
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await expect(launcher).toBeVisible()
  return launcher
}

/** Writes the agent's instructions. The new launcher keeps them on its first page, before its list of installed agents. */
export async function instructAgent(launcher: Locator, text: string) {
  const back = launcher.getByRole("button", { name: "Back to the agent launcher" })
  if (await back.isVisible()) await back.click()
  await launcher.getByLabel("Agent instructions").fill(text)
}

/** What has the keyboard, in words: a test that asks for it says in its failure where the focus went instead. */
export async function keyboardAt(page: Page) {
  return page.evaluate(() => {
    const at = document.activeElement
    if (!at || at === document.body) return "nothing"
    const name = at.getAttribute("aria-label") ?? at.textContent?.trim().slice(0, 40)
    return [
      at.getAttribute("data-component") ?? at.getAttribute("role") ?? at.tagName.toLowerCase(),
      at.matches(":disabled") && "off",
      !at.checkVisibility() && "hidden",
      name && `"${name}"`,
    ]
      .filter(Boolean)
      .join(" ")
  })
}

/** The box when it waits for a terminal command: it asks for one, in its placeholder or, in today's design, its name. */
export const terminalBox = (composer: Locator) =>
  composer.and(composer.page().locator('[aria-placeholder^="Run a terminal"], [aria-label^="Run a terminal"]'))
