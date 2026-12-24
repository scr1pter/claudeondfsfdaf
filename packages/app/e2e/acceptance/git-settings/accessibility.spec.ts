import type { Locator, Page } from "@playwright/test"
import { expect, openHome, openSettings, setSwitch, settingsPanel, settingsSwitch, test } from "../helpers"
import { signature } from "../../utils/app"
import { savedSettings } from "./support"

// Feature 76: Settings > Accessibility. UI scaling, high contrast, reduced motion, visible focus indicators and larger
// click targets apply at once (context/settings.tsx writes them onto <html>, the CSS in index.css and
// vector-premium.css reads them) and are kept in the browser's settings.v3, so they survive a reload.

const root = (page: Page) => page.locator("html")
/** The scale the page shows beside its slider. */
const scale = (panel: Locator) => panel.locator('.settings-v2-range-value, [data-vxs-scale] [data-part="value"]')

/** What the page's own styles make of the settings, read from the real computed styles of every visible button. */
function measure(page: Page) {
  return page.evaluate(() => {
    const html = getComputedStyle(document.documentElement)
    const buttons = [...document.querySelectorAll("button")].filter((button) => button.getClientRects().length > 0)
    const styles = buttons.map((button) => getComputedStyle(button))
    const now = document.documentElement.dataset.shell === "signature"
    return {
      // As it is drawn: the new design scales the whole page, not its root's font size.
      fontSize: parseFloat(html.fontSize) * Number(html.zoom || 1),
      textWeak: html.getPropertyValue(now ? "--vxs-text-2" : "--text-weak").trim(),
      vxText: html.getPropertyValue(now ? "--vxs-text" : "--vx-text").trim(),
      buttons: buttons.length,
      tall: styles.filter((style) => style.minHeight === "42px").length,
      slowest: Math.max(0, ...styles.map((style) => Math.max(...style.transitionDuration.split(",").map(parseFloat)))),
    }
  })
}

test("each Accessibility setting changes the page at once and is still on after a reload", async ({ page }) => {
  await openHome(page)
  const now = await signature(page)
  const before = await measure(page)
  // The defaults: 100%, no high contrast, motion on, focus indicators on, normal targets.
  await expect(root(page)).toHaveAttribute("data-vector-high-contrast", "false")
  await expect(root(page)).toHaveAttribute("data-vector-reduce-animations", "false")
  await expect(root(page)).toHaveAttribute("data-vector-focus-indicators", "true")
  await expect(root(page)).toHaveAttribute("data-vector-larger-targets", "false")
  expect(before.fontSize).toBe(14)
  expect(before.tall).toBe(0)
  expect(before.slowest).toBeGreaterThan(0.05)

  const settings = await openSettings(page, "Accessibility")
  const panel = settingsPanel(settings, "Accessibility")
  await expect(panel.getByRole("heading", { name: "Readable by default" })).toBeVisible()

  // UI scaling: the slider moves in 5% steps with the keyboard; the label and the page's root font size follow.
  const slider = panel.getByRole("slider")
  await expect(scale(panel)).toHaveText("100%")
  await slider.focus()
  for (const _ of [1, 2, 3, 4, 5]) await page.keyboard.press("ArrowRight")
  await expect(scale(panel)).toHaveText("125%")
  await expect.poll(async () => (await measure(page)).fontSize).toBe(17.5)

  // High contrast raises the text tokens to the high-contrast ramp.
  await setSwitch(panel, "High contrast mode", true)
  await expect(root(page)).toHaveAttribute("data-vector-high-contrast", "true")
  const contrast = await measure(page)
  expect(contrast.vxText.toLowerCase()).toBe("#ffffff")
  expect(contrast.textWeak.toLowerCase()).toBe(now ? "#e4e2e9" : "#e0dae5")
  expect(contrast.textWeak).not.toBe(before.textWeak)

  // Reduced motion: transitions stop.
  await setSwitch(panel, "Reduced motion", true)
  await expect(root(page)).toHaveAttribute("data-vector-reduce-animations", "true")
  await expect.poll(async () => (await measure(page)).slowest).toBeLessThan(0.001)

  // Larger click targets: buttons are at least 42px tall.
  await setSwitch(panel, "Larger click targets", true)
  await expect(root(page)).toHaveAttribute("data-vector-larger-targets", "true")
  await expect
    .poll(async () => {
      const now = await measure(page)
      return now.tall / now.buttons
    })
    .toBeGreaterThan(0.5)

  // Visible focus indicators: on by default, a keyboard-focused control gets a 2px outline 3px out; off, it does not.
  // In the new design high contrast, on since above, makes it 3px wide.
  const shown = now ? "solid 3px 3px" : "solid 2px 3px"
  const back = settings.getByRole("button", { name: /^Back( to Vector)?$/ })
  const outline = () =>
    back.evaluate((element) => {
      const style = getComputedStyle(element)
      // As it is drawn: the new design's scale applies to the ring too.
      const scale = Number(getComputedStyle(document.documentElement).zoom || 1)
      const drawn = (length: string) => `${Math.round(parseFloat(length) * scale)}px`
      return `${style.outlineStyle} ${drawn(style.outlineWidth)} ${drawn(style.outlineOffset)}`
    })
  await back.focus()
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
  await expect(back).toBeFocused()
  expect(await outline()).toBe(shown)
  await setSwitch(panel, "Visible focus indicators", false)
  await expect(root(page)).toHaveAttribute("data-vector-focus-indicators", "false")
  await back.focus()
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
  await expect(back).toBeFocused()
  expect(await outline()).not.toBe(shown)

  // The browser keeps them.
  expect((await savedSettings(page))?.accessibility).toEqual({
    uiScale: 1.25,
    highContrast: true,
    focusIndicators: false,
    largerClickTargets: true,
  })
  expect((await savedSettings(page))?.appearance?.reduceAnimations).toBe(true)

  // After a reload the page comes back with every one of them, and the page shows them as set.
  await page.reload()
  // Home, or Settings, where the new design still is.
  await expect(page.locator('[data-vector-home], [data-vxs-settings="root"]')).toBeVisible()
  await expect(root(page)).toHaveAttribute("data-vector-high-contrast", "true")
  await expect(root(page)).toHaveAttribute("data-vector-reduce-animations", "true")
  await expect(root(page)).toHaveAttribute("data-vector-focus-indicators", "false")
  await expect(root(page)).toHaveAttribute("data-vector-larger-targets", "true")
  expect((await measure(page)).fontSize).toBe(17.5)
  const again = await openSettings(page, "Accessibility")
  const reopened = settingsPanel(again, "Accessibility")
  await expect(scale(reopened)).toHaveText("125%")
  await expect(settingsSwitch(reopened, "High contrast mode")).toBeChecked()
  await expect(settingsSwitch(reopened, "Reduced motion")).toBeChecked()
  await expect(settingsSwitch(reopened, "Visible focus indicators")).not.toBeChecked()
  await expect(settingsSwitch(reopened, "Larger click targets")).toBeChecked()

  // Turned back, the page is as it was.
  await setSwitch(reopened, "High contrast mode", false)
  await setSwitch(reopened, "Reduced motion", false)
  await setSwitch(reopened, "Visible focus indicators", true)
  await setSwitch(reopened, "Larger click targets", false)
  await reopened.getByRole("slider").focus()
  for (const _ of [1, 2, 3, 4, 5]) await page.keyboard.press("ArrowLeft")
  await expect(scale(reopened)).toHaveText("100%")
  const after = await measure(page)
  expect(after.fontSize).toBe(14)
  expect(after.textWeak).toBe(before.textWeak)
  expect(after.tall).toBe(0)
  expect(after.slowest).toBeGreaterThan(0.05)
})

test("the settings sidebar works from the keyboard, and a click in its search field stays there", async ({ page }) => {
  await openHome(page)
  const settings = await openSettings(page, "Accessibility")
  const back = settings.getByRole("button", { name: /^Back( to Vector)?$/ })
  const search = settings.getByRole("searchbox", { name: "Search settings" })
  // The new design's sections are plain buttons: Tab goes through them, and Enter opens one.
  const now = await signature(page)
  const section = (name: string) =>
    now
      ? settings.getByRole("navigation", { name: "Settings pages" }).getByRole("button", { name, exact: true })
      : settings.getByRole("tab", { name, exact: true })
  const panel = settingsPanel(settings, "Accessibility")

  // Tab goes from Back to the search field, the open section and its page; the arrows move between sections.
  await panel.getByRole("slider").focus()
  await back.focus()
  await expect(back).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(search).toBeFocused()
  await page.keyboard.press("Tab")
  if (now) {
    // The first section, whichever this computer has, then one after the other down to the page.
    await expect(settings.locator("[data-settings-page]").first()).toBeFocused()
    await expect(section("Accessibility")).toHaveAttribute("aria-current", "page")
    await section("Accessibility").focus()
    await page.keyboard.press("Shift+Tab")
    await expect(section("Notifications")).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(settingsPanel(settings, "Notifications")).toBeVisible()
    await expect(section("Notifications")).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(section("Accessibility")).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(panel).toBeVisible()
    await settings.locator("[data-settings-page]").last().focus()
  }
  if (!now) {
    await expect(section("Accessibility")).toBeFocused()
    await page.keyboard.press("ArrowUp")
    await expect(section("Notifications")).toBeFocused()
    await expect(settings.getByRole("tabpanel", { name: "Notifications" })).toBeVisible()
    await page.keyboard.press("ArrowDown")
    await expect(section("Accessibility")).toBeFocused()
  }
  await page.keyboard.press("Tab")
  await expect(panel.locator(":focus")).toHaveCount(1)

  // One click from the page puts the caret in the field: what is typed next lands there, and Home moves within it.
  await search.click()
  await page.keyboard.type("memory")
  await expect(search).toHaveValue("memory")
  await expect(section("Memory")).toBeVisible()
  await expect(section("Accessibility")).toBeHidden()
  await page.keyboard.press("Home")
  await page.keyboard.type("my ")
  await expect(search).toHaveValue("my memory")
  await expect(panel).toBeVisible()
})
