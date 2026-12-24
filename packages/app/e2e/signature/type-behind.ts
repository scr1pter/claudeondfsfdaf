import type { Locator, Page } from "@playwright/test"

/** Presses a menu's row and types on at once: no letter waits for the menu to be gone. */
export async function typeBehind(page: Page, row: Locator, how: "Enter" | "click", words: string) {
  await row.hover()
  const press = how === "Enter" ? page.keyboard.press("Enter") : page.mouse.down().then(() => page.mouse.up())
  if (how === "click") await press
  await Promise.all([press, page.keyboard.type(words)])
}
