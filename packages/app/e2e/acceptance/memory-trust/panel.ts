import type { Locator, Page } from "@playwright/test"
import { signature } from "../../utils/app"
import { expect, openSettings } from "../helpers"

// Settings > Memory in either design. Today's page is one list with its actions as buttons in each row; the new
// design's page keeps a row's actions in its menu, its choices in menus of their own, and three of its groups short
// until they are asked for the rest.

export type Scope = "personal" | "repository"

/** Opens Settings > Memory, at `section` when given. The repository is the one the page has open. */
export async function openPanel(page: Page, section?: string) {
  const settings = await openSettings(page, "Memory")
  const panel = settings.locator(".settings-memory, [data-vxs-brain]")
  await expect(panel).toBeVisible()
  await expect(
    panel
      .getByRole("heading", { name: (await signature(page)) ? "Memory" : "What Vector remembers", exact: true })
      .first(),
  ).toBeVisible()
  if (section) await toSection(panel, section)
  return panel
}

/** Moves the open page to another of its sections. The search model stands under Documents in the new design. */
export async function toSection(panel: Locator, section: string) {
  const own = (await signature(panel.page())) && section === "Search model" ? "Documents" : section
  // A tab of the new design counts what waits in it.
  const tab = panel
    .getByRole("tablist", { name: "Memory sections" })
    .getByRole("tab", { name: (await signature(panel.page())) ? new RegExp(`^${own}( \\d+ .*)?$`) : own, exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute("aria-selected", "true")
}

/** Shows this repository's memory, or the person's own. */
export async function showScope(panel: Locator, scope: Scope) {
  if (await signature(panel.page())) {
    const whose = panel.getByRole("group", { name: "Whose memory", exact: true })
    return whose
      .getByRole("button", { name: scope === "repository" ? "This repository" : "Your memory", exact: true })
      .click()
  }
  await panel
    .getByRole("tablist", { name: "Whose memory" })
    .getByRole("tab", { name: scope === "repository" ? "This repository" : "Every repository", exact: true })
    .click()
}

/** Shows the entries in use, waiting for review, or archived. */
export async function showEntries(panel: Locator, which: "In use" | "Needs review" | "Archived") {
  const name = new RegExp(`^${which}`)
  await panel
    .getByRole("tablist", { name: "Which entries" })
    .getByRole("tab", { name })
    .or(panel.getByRole("group", { name: "Show", exact: true }).getByRole("button", { name }))
    .click()
}

/** The listed entries, of every group. */
export function listed(panel: Locator) {
  return panel.locator('[data-component="settings-memory-entry"], [data-brain="item"][data-entry]')
}

/** What the page says is in use: today's line, or the count on the new design's "In use". */
export function inUse(panel: Locator, count: number) {
  return panel.getByText(new RegExp(`^${count} in use`)).or(panel.getByRole("button", { name: `In use ${count}` }))
}

/** Asks the new design's short groups for the rest of their entries, once there are any. */
export async function showAll(panel: Locator) {
  const more = panel.locator('[data-brain="show-more"]')
  // Before the list is read there is nothing to ask for.
  await expect(listed(panel).first()).toBeVisible()
  await expect(async () => {
    if ((await more.count()) > 0) await more.first().click()
    expect(await more.count()).toBe(0)
  }).toPass()
}

/** Whether an entry goes with every request, by what its row says. */
export function pinned(row: Locator) {
  return row
    .getByRole("button", { name: "Unpin", exact: true })
    .or(row.getByText("Pinned: it goes with every request", { exact: false }))
}

/** One of an entry's actions: a button of its row, or a line of the row's menu. */
export async function act(row: Locator, name: "Edit" | "Pin" | "Unpin" | "Archive" | "Restore" | "Where it came from") {
  if (!(await signature(row.page()))) return row.getByRole("button", { name, exact: true }).click()
  await row.getByRole("button", { name: "More actions for this entry" }).click()
  await row.page().getByRole("menuitem", { name, exact: true }).click()
}

/** Answers a choice of the page: today's select, or the new design's menu. */
export async function choose(panel: Locator, label: string, option: string) {
  if (!(await signature(panel.page())))
    return panel.getByRole("combobox", { name: label, exact: true }).selectOption({ label: option })
  await panel.getByRole("button", { name: `${label}, ` }).click()
  await panel.page().getByRole("menuitemradio", { name: option, exact: true }).click()
}

/** Types something into the page's own box and has it remembered. `kind` is asked for this repository's memory only. */
export async function add(panel: Locator, text: string, kind?: string) {
  if (kind) await choose(panel, "Kind of memory", kind)
  await panel.getByRole("textbox", { name: "New memory" }).fill(text)
  await panel.getByRole("button", { name: "Remember", exact: true }).click()
  await expect(panel.getByRole("textbox", { name: "New memory" })).toHaveValue("")
}

/** Forgets the entry of a row, answering the page's question. */
export async function forget(panel: Locator, row: Locator) {
  if (await signature(row.page())) {
    await row.getByRole("button", { name: "More actions for this entry" }).click()
    await row.page().getByRole("menuitem", { name: "Forget…", exact: true }).click()
  } else await row.getByRole("button", { name: "Forget", exact: true }).click()
  await expect(row.getByText("Forget this for good? Vector will not learn it again.")).toBeVisible()
  await row.getByRole("button", { name: "Forget", exact: true }).click()
  await expect(panel.getByRole("status").filter({ hasText: "Forgotten." })).toBeVisible()
  await expect(row).toHaveCount(0)
}
