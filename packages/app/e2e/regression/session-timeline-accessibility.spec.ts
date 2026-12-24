import { expect, test } from "../utils/test"
import {
  assistantMessage,
  setupTimeline,
  shell,
  textPart,
  userMessage,
} from "../performance/timeline-stability/fixture"

test("space activates a focused timeline button instead of scrolling", async ({ page }) => {
  const shellID = "prt_space_button_shell"
  await setupTimeline(page, {
    messages: [userMessage(), assistantMessage([shell(shellID, "completed", lines(5))])],
    settings: { shellToolPartsExpanded: false },
    reducedMotion: true,
  })
  const scroller = page.locator(".scroll-view__viewport", { has: page.locator("[data-timeline-row]") })
  const trigger = page.locator(`[data-timeline-part-id="${shellID}"] [data-slot="collapsible-trigger"]`)
  await trigger.focus()
  const before = await scroller.evaluate((element) => element.scrollTop)
  await trigger.press("Space")
  await expect(trigger).toHaveAttribute("aria-expanded", "true")
  expect(await scroller.evaluate((element) => element.scrollTop)).toBe(before)
})

for (const name of ["Copy message", "Copy response"])
  for (const by of ["key", "pointer"] as const)
    test(`${name}, by ${by}, leaves the keyboard on its button and the chat where it is`, async ({ page, context }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"])
      await setupTimeline(page, {
        messages: [userMessage(), assistantMessage([textPart("prt_copy_answer", lines(120))])],
        reducedMotion: true,
      })
      const scroller = page.locator(".scroll-view__viewport", { has: page.locator("[data-timeline-row]") })
      const button = page.getByRole("button", { name, exact: true })
      await button.scrollIntoViewIfNeeded()
      await button.focus()
      const before = await scroller.evaluate((element) => element.scrollTop)
      // It says "Copied" for a moment, so it is found by what it is, not by its name.
      const element = (await button.elementHandle())!
      if (by === "key") await page.keyboard.press("Enter")
      if (by === "pointer") await button.click()
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).not.toBe("")
      expect(await element.evaluate((node) => node === document.activeElement)).toBe(true)
      expect(await scroller.evaluate((node) => node.scrollTop)).toBe(before)
    })

function lines(count: number) {
  return Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n")
}
