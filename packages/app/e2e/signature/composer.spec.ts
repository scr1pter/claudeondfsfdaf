// The Signature composer's chips by keyboard (U06B): a chip's menu and the effort popover are the ui recipes, so
// opening one moves focus into it, the arrow keys move, and a pick or Escape hands focus back to the chip. The sizes
// are the Chat board's: the Mode menu is 248 x 208 with a 24 px heading, the effort popover 248 wide.
// Run: bunx playwright test e2e/signature/composer.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/header"
import { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

async function open(page: Page) {
  const setup = scenario()
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

test("flag on: the Mode menu takes the keyboard, a pick closes it and the chip has the focus again", async ({ page }) => {
  await open(page)
  const chip = page.locator('[data-component="vxs-chip-row"] [data-action="prompt-mode"]')
  await expect(chip).toHaveAccessibleName("Mode: Manual")
  await chip.focus()
  await page.keyboard.press("Enter")
  // Named for what it is, not after the chip that opens it.
  const menu = page.getByRole("menu", { name: "Mode", exact: true })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole("menuitemradio", { name: /^Manual/ })).toBeFocused()
  await expect(menu.getByRole("menuitemradio", { name: /^Manual/ })).toHaveAttribute("aria-checked", "true")
  const size = await menu.evaluate((el) => {
    const heading = el.querySelector<HTMLElement>('[data-vxs="menu-heading"]')!
    return { width: (el as HTMLElement).offsetWidth, height: (el as HTMLElement).offsetHeight, heading: heading.offsetHeight }
  })
  expect(size).toEqual({ width: 248, height: 208, heading: 24 })
  // The old component sheets set geometricPrecision on every element, which draws the 13 px names a pixel higher
  // than the board does: a surface and what is in it go back to the default.
  const rendering = await menu.evaluate((el) =>
    [el, ...el.querySelectorAll("*")].map((node) => getComputedStyle(node).textRendering).filter((value) => value !== "auto"),
  )
  expect(rendering).toEqual([])
  await page.keyboard.press("End")
  await expect(menu.getByRole("menuitemradio", { name: /^Full access/ })).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(menu.getByRole("menuitemradio", { name: /^Plan/ })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(chip).toBeFocused()
  await expect(chip).toHaveAccessibleName("Mode: Manual")

  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("menuitemradio", { name: /^Manual/ })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("menuitemradio", { name: /^Plan/ })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(menu).toHaveCount(0)
  await expect(chip).toBeFocused()
  await expect(chip).toHaveAccessibleName("Mode: Plan")
})

test("flag on: the effort popover takes the keyboard and Escape hands focus back to the chip", async ({ page }) => {
  await open(page)
  const chip = page.locator('[data-component="vxs-chip-row"] [data-action="prompt-model-variant"]')
  await chip.focus()
  await page.keyboard.press("Enter")
  const popover = page.getByRole("dialog", { name: "Effort" })
  await expect(popover).toBeVisible()
  expect(await popover.evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(248)
  const segments = popover.getByRole("radiogroup", { name: "Model effort" }).getByRole("radio")
  await expect(segments).toHaveCount(5)
  // Focus lands on the level in use, the one segment in the tab order.
  const current = popover.getByRole("radio", { checked: true })
  await expect(current).toBeFocused()
  const before = await current.getAttribute("aria-label")
  const order = await segments.evaluateAll((list) => list.map((el) => el.getAttribute("aria-label")))
  const step = order.indexOf(before) < order.length - 1 ? 1 : -1
  await page.keyboard.press(step > 0 ? "ArrowRight" : "ArrowLeft")
  const next = order[order.indexOf(before) + step]!
  await expect(popover.getByRole("radio", { name: next, exact: true })).toBeFocused()
  await expect(popover.getByRole("radio", { name: next, exact: true })).toHaveAttribute("aria-checked", "true")
  // The popover stays open on a pick: the board's segments do not close it.
  await expect(popover).toBeVisible()
  await expect(chip).toHaveAccessibleName(`Effort: ${next}`)
  await page.keyboard.press("Escape")
  await expect(popover).toHaveCount(0)
  await expect(chip).toBeFocused()
})

test("flag on: the effort popover opened with the pointer draws no ring, and the arrow keys still move the level", async ({
  page,
}) => {
  await open(page)
  const chip = page.locator('[data-component="vxs-chip-row"] [data-action="prompt-model-variant"]')
  await chip.click()
  const popover = page.getByRole("dialog", { name: "Effort" })
  await expect(popover).toBeVisible()
  // The board draws no ring on the level in use: the popover itself has the focus, not a segment.
  await expect(popover).toBeFocused()
  expect(await popover.evaluate((el) => el.querySelectorAll(":focus-visible").length)).toBe(0)
  expect(
    await popover.evaluate((el) =>
      [el, ...el.querySelectorAll("*")].map((node) => getComputedStyle(node).textRendering).filter((value) => value !== "auto"),
    ),
  ).toEqual([])
  const segments = popover.getByRole("radiogroup", { name: "Model effort" }).getByRole("radio")
  const order = await segments.evaluateAll((list) => list.map((el) => el.getAttribute("aria-label")))
  const before = await popover.getByRole("radio", { checked: true }).getAttribute("aria-label")
  const step = order.indexOf(before) < order.length - 1 ? 1 : -1
  await page.keyboard.press(step > 0 ? "ArrowRight" : "ArrowLeft")
  const next = order[order.indexOf(before) + step]!
  await expect(popover.getByRole("radio", { name: next, exact: true })).toBeFocused()
  await expect(popover.getByRole("radio", { name: next, exact: true })).toHaveAttribute("aria-checked", "true")
  // Tab stays in the popover.
  await page.keyboard.press("Tab")
  await expect(popover.getByRole("radio", { name: next, exact: true })).toBeFocused()
  await expect(popover).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(popover).toHaveCount(0)
  await expect(chip).toBeFocused()
})
