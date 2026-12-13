// The Signature composer's chips by keyboard (U06B): a chip's menu and the effort popover are the ui recipes, so
// opening one moves focus into it, the arrow keys move, and a pick or Escape hands focus back to the chip. The sizes
// are the Chat board's: the Mode menu is 248 x 208 with a 24 px heading, the effort popover 248 wide.
//
// And the box itself (U12): Send is off while the box is empty and on with text, Enter sends, attach opens the file
// picker, the "/" list opens above the whole stack and follows the arrow keys while the editor keeps the focus, and
// the stop menu beside Stop takes the keyboard like any other menu.
// Run: bunx playwright test e2e/signature/composer.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/header"
import { installScenario, type ScenarioOptions } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

async function open(page: Page, options: ScenarioOptions = {}) {
  const setup = scenario(options)
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

test("flag on: the Mode menu takes the keyboard, a pick closes it and the chip has the focus again", async ({
  page,
}) => {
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
    return {
      width: (el as HTMLElement).offsetWidth,
      height: (el as HTMLElement).offsetHeight,
      heading: heading.offsetHeight,
    }
  })
  expect(size).toEqual({ width: 248, height: 208, heading: 24 })
  // The old component sheets set geometricPrecision on every element, which draws the 13 px names a pixel higher
  // than the board does: a surface and what is in it go back to the default.
  const rendering = await menu.evaluate((el) =>
    [el, ...el.querySelectorAll("*")]
      .map((node) => getComputedStyle(node).textRendering)
      .filter((value) => value !== "auto"),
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
      [el, ...el.querySelectorAll("*")]
        .map((node) => getComputedStyle(node).textRendering)
        .filter((value) => value !== "auto"),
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

test("flag on: Send is off while the box is empty, on with text, and Enter sends", async ({ page }) => {
  await open(page)
  const box = page.locator('[data-vxs-composer="box"]')
  await expect(box).toHaveAttribute("data-component", "session-composer")
  await expect(box).toHaveAttribute("data-layout", "inline")
  const send = box.locator('[data-action="prompt-submit"]')
  await expect(send).toHaveAccessibleName("Send")
  await expect(send).toBeDisabled()
  // The hint is drawn from an attribute, as a field's placeholder is, so it is never text on the page.
  const hint = box.locator('[data-component="session-composer-text"]')
  await expect(hint).toBeVisible()
  await expect(hint).toHaveText("")
  await expect(hint).toHaveAttribute("data-placeholder", "Ask anything, / for commands, @ for context...")

  const editor = box.locator('[data-component="prompt-input"]')
  await editor.click()
  await page.keyboard.type("Check the evidence dates")
  await expect(hint).toBeHidden()
  await expect(send).toBeEnabled()
  const sent = page.waitForRequest((request) => request.method() === "POST" && request.url().includes("/prompt_async"))
  await page.keyboard.press("Enter")
  expect((await sent).postData()).toContain("Check the evidence dates")
  await expect(editor).toHaveText("")
})

test("flag on: attach sits first in the box and opens the file picker", async ({ page }) => {
  await open(page)
  const box = page.locator('[data-vxs-composer="box"]')
  const attach = box.locator('[data-action="prompt-attach"]')
  await expect(attach).toHaveAccessibleName("Add files")
  const order = await box.evaluate((el) => {
    const left = (selector: string) => el.querySelector(selector)!.getBoundingClientRect().left
    return left('[data-action="prompt-attach"]') < left('[data-component="prompt-input"]')
  })
  expect(order).toBe(true)
  // The web build has no native dialog, so the picker falls back to the box's own file input.
  const chooser = page.waitForEvent("filechooser")
  await attach.click()
  expect((await chooser).isMultiple()).toBe(true)
})

test("flag on: the / list opens above the stack, follows the arrow keys and Escape closes it", async ({ page }) => {
  await open(page, { status: "busy" })
  const editor = page.locator('[data-vxs-composer="box"] [data-component="prompt-input"]')
  await expect(editor).toHaveAttribute("aria-expanded", "false")
  await editor.click()
  await page.keyboard.type("/")
  const list = page.getByRole("listbox", { name: "Commands" })
  await expect(list).toBeVisible()
  await expect(editor).toHaveAttribute("aria-expanded", "true")
  expect(await editor.getAttribute("aria-controls")).toBe(await list.getAttribute("id"))
  const rows = list.getByRole("option")
  await expect(rows.first()).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("ArrowDown")
  await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true")
  await expect(rows.first()).toHaveAttribute("aria-selected", "false")
  await page.keyboard.press("ArrowUp")
  await expect(rows.first()).toHaveAttribute("aria-selected", "true")
  // The editor keeps the focus the whole time.
  await expect(editor).toBeFocused()
  // As wide as the column and 8 px above everything in it, the work line included.
  const place = await list.evaluate((el) => {
    const column = el.closest('[data-component="session-composer-region"]')!.getBoundingClientRect()
    const work = document.querySelector('[data-vxs-composer="work"]')!.getBoundingClientRect()
    const own = el.getBoundingClientRect()
    return {
      left: own.left - column.left,
      width: own.width - column.width,
      gap: work.top - own.bottom,
      row: el.querySelector('[role="option"]')!.getBoundingClientRect().height,
    }
  })
  expect(place).toEqual({ left: 0, width: 0, gap: 8, row: 28 })
  await page.keyboard.press("Escape")
  await expect(list).toHaveCount(0)
  await expect(editor).toHaveAttribute("aria-expanded", "false")
})

test("flag on: the stop menu takes the keyboard, Escape hands focus back and a pick stops the turn", async ({
  page,
}) => {
  await open(page, { status: "busy" })
  const box = page.locator('[data-vxs-composer="box"]')
  await expect(box.locator('[data-action="prompt-submit"]')).toHaveAccessibleName("Stop")
  await expect(page.locator('[data-vxs-composer="work"]')).toContainText("1 running task")
  const trigger = box.locator('[data-action="prompt-stop-menu"]')
  await expect(trigger).toHaveAccessibleName("Choose what to stop")
  await trigger.focus()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu", { name: "Choose what to stop", exact: true })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole("menuitem", { name: "Stop the main turn" })).toBeFocused()
  expect(await menu.evaluate((el) => (el as HTMLElement).offsetWidth)).toBe(232)
  await page.keyboard.press("ArrowDown")
  await expect(menu.getByRole("menuitem", { name: /^Stop including helpers/ })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await page.keyboard.press("Enter")
  await expect(menu.getByRole("menuitem", { name: "Stop the main turn" })).toBeFocused()
  const stopped = page.waitForRequest((request) => request.method() === "POST" && request.url().includes("/abort"))
  await page.keyboard.press("Enter")
  await stopped
  await expect(menu).toHaveCount(0)
})
