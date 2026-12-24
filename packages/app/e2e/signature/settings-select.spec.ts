// The shared Settings select with a list longer than the window (U56.1).
// Run: bunx playwright test e2e/signature/settings-select.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"

const select = (page: Page) => page.getByRole("button", { name: /^Sound, / })
const menu = (page: Page) => page.getByRole("menu")
const sound = (page: Page, index: number) => page.getByRole("menuitemradio", { name: `Sound ${index}`, exact: true })

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 500 })
  await page.goto("/e2e/fixtures/signature-settings-select.html")
  await expect(select(page)).toHaveText("Sound 40")
})

for (const way of ["mouse", "keyboard"] as const)
  test(`opened by ${way}, a long list stays in the window and starts at the checked row`, async ({ page }) => {
    if (way === "mouse") await select(page).click()
    if (way === "keyboard") {
      await select(page).focus()
      await page.keyboard.press("Enter")
    }
    await expect(sound(page, 40)).toBeFocused()
    await expect(sound(page, 40)).toBeInViewport({ ratio: 1 })
    const box = (await menu(page).boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(500)

    await page.keyboard.press("ArrowDown")
    await expect(sound(page, 41)).toBeFocused()
    await page.keyboard.press("ArrowUp")
    await page.keyboard.press("ArrowUp")
    await expect(sound(page, 39)).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(menu(page)).toHaveCount(0)
    await expect(select(page)).toBeFocused()
    await expect(select(page)).toHaveText("Sound 40")
  })

test("a pick is kept, and the list starts there the next time", async ({ page }) => {
  await select(page).click()
  await expect(sound(page, 40)).toBeFocused()
  await page.keyboard.press("Home")
  await page.keyboard.press("Enter")
  await expect(select(page)).toHaveText("Sound 1")
  await expect(select(page)).toBeFocused()
  await select(page).click()
  await expect(sound(page, 1)).toBeFocused()
  await sound(page, 3).click()
  await expect(select(page)).toHaveText("Sound 3")
})
