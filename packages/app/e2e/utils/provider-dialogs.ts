import { expect, type Locator, type Page } from "@playwright/test"

/** From the list of providers to connect, today's or the new design's: Tab reaches Back in both forms after it, and the link in the custom one. */
export async function tabReachesBack(page: Page, provider: { row: string; form: string }) {
  const list = page.getByRole("dialog").filter({ has: page.getByPlaceholder("Search providers") })
  await expect(list).toBeVisible()
  await list.getByRole("button", { name: provider.row }).first().click()
  const form = page.getByRole("dialog").filter({ hasText: provider.form })
  const back = page.getByRole("dialog").getByRole("button", { name: "Navigate back" })
  await reaches(page, form, back)
  await page.keyboard.press("Enter")

  await list
    .getByRole("button", { name: /custom/i })
    .first()
    .click()
  const custom = page.getByRole("dialog").filter({ hasText: "Custom provider" })
  // It still starts in its own field, not on Back.
  await expect(custom.getByRole("textbox").first()).toBeFocused()
  await reaches(page, custom, custom.getByRole("link"))
  await reaches(page, custom, back)
  await page.keyboard.press("Enter")
  await expect(list).toBeVisible()
}

async function reaches(page: Page, dialog: Locator, target: Locator) {
  await expect(dialog).toBeVisible()
  await expect(target).toBeVisible()
  const stops = await dialog.locator("button, input, a[href], textarea, [tabindex='0']").count()
  for (const _ of Array.from({ length: stops + 2 })) {
    await page.keyboard.press("Tab")
    if (await target.evaluate((element) => element === document.activeElement)) return
  }
  await expect(target, "Tab never came to it").toBeFocused({ timeout: 1 })
}
