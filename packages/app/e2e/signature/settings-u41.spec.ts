// The Settings pages of U41: Keyboard shortcuts, Notifications, Accessibility, Roadmap vote and Updates & about.
// A recorded shortcut must really run its command, and every control must write today's setting.
// Run: bunx playwright test e2e/signature/settings-u41.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import plain from "../tools/signature-scenarios/settings"
import u41 from "../tools/signature-scenarios/settings-u41"
import states from "../tools/signature-states/Settings-More"
import { stateFor } from "../tools/signature-states/types"
import { seedSignature, SETTINGS_KEY } from "./flag"

async function open(page: Page, tweaks: Record<string, string>) {
  const state = stateFor(states, tweaks)
  const setup = state.scenario === "settings-u41" ? u41(state.scenarioOptions) : plain(state.scenarioOptions)
  await page.setViewportSize(state.viewport)
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const sidebar = JSON.stringify({ mode: "expanded", width: 383 })
  await seedSignature(page, {
    settings: state.settings,
    storage: { ...setup.storage, ...state.storage, "vector.global.dat:shell.sidebar": sidebar },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(page.locator('[data-vxs-settings="content"] h1')).toBeVisible()
}

const content = (page: Page) => page.locator('[data-vxs-settings="content"]')
const key = (page: Page, id: string) => content(page).locator(`[data-keybind-id="${id}"]`)
const stored = (page: Page) =>
  page.evaluate((name) => JSON.parse(localStorage.getItem(name) ?? "{}") as Record<string, any>, SETTINGS_KEY)
const toggle = (page: Page, name: string) => content(page).getByRole("switch", { name })

test("a recorded shortcut runs its command, a cleared one does not, and Reset gives the old one back", async ({
  page,
}) => {
  await open(page, { page: "keys" })
  const settings = page.locator('[data-vxs-settings="root"]')
  const session = /\/session\/[^/]+$/
  const leave = async () => {
    await page.keyboard.press("Escape")
    await expect(settings).toHaveCount(0)
    await expect(page).toHaveURL(session)
  }
  const visit = async () => {
    await page.keyboard.press("F9")
    await expect(key(page, "settings.open")).toBeVisible()
  }
  // The command opens the Settings place at General, not today's dialog.
  const opened = async () => {
    await expect(settings).toBeVisible()
    await expect(page).toHaveURL(/\/place\/settings(\/general)?$/)
    await expect(content(page)).toHaveAttribute("data-page", "general")
    await expect(page.getByRole("dialog")).toHaveCount(0)
  }

  await key(page, "settings.open").click()
  await expect(key(page, "settings.open")).toHaveText("Press keys")
  await page.keyboard.press("Control+Shift+Y")
  await expect(key(page, "settings.open")).toHaveText("⌃⇧Y")
  await expect.poll(async () => (await stored(page)).keybinds?.["settings.open"]).toBe("ctrl+shift+y")
  await leave()
  await page.keyboard.press("Control+Shift+Y")
  await opened()
  await leave()
  // The old key went with it.
  await page.keyboard.press("Meta+Comma")
  await page.waitForTimeout(500)
  await expect(settings).toHaveCount(0)

  await visit()
  await key(page, "settings.open").click()
  await page.keyboard.press("Backspace")
  await expect(key(page, "settings.open")).toHaveText("Unassigned")
  await leave()
  await page.keyboard.press("Control+Shift+Y")
  await page.keyboard.press("Meta+Comma")
  await page.waitForTimeout(500)
  await expect(settings).toHaveCount(0)
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(page).toHaveURL(session)

  await visit()
  await content(page).getByRole("button", { name: "Reset to defaults" }).focus()
  await page.keyboard.press("Enter")
  // The button is off now, so the keyboard goes on from the search next to it.
  await expect(content(page).getByRole("searchbox")).toBeFocused()
  await expect(key(page, "settings.open")).toHaveText("⌘,")
  await leave()
  await page.keyboard.press("Meta+Comma")
  await opened()
})

test("a new shortcut for the sidebar toggle replaces the old one", async ({ page }) => {
  await open(page, { page: "keys" })
  const sidebar = page.locator("[data-vxs-sidebar]")
  await key(page, "sidebar.toggle").click()
  await page.keyboard.press("Control+Shift+Y")
  await expect(key(page, "sidebar.toggle")).toHaveText("⌃⇧Y")
  // Settings stands without the sidebar, and its toggle does nothing there: the sidebar comes back as it was.
  await expect(sidebar).toBeHidden()
  await page.keyboard.press("Control+Shift+Y")
  await page.keyboard.press("Escape")
  await expect(content(page)).toHaveCount(0)
  await expect(sidebar).toBeVisible()
  await page.keyboard.press("Meta+b")
  await page.waitForTimeout(500)
  await expect(sidebar).toHaveAttribute("data-mode", "expanded")
  await page.keyboard.press("Control+Shift+Y")
  await expect(sidebar).toHaveCount(0)
})

test("a row names its new shortcut", async ({ page }) => {
  await open(page, { page: "keys" })
  await key(page, "workspace.new").click()
  await page.keyboard.press("Control+Shift+U")
  await expect.poll(async () => (await stored(page)).keybinds?.["workspace.new"]).toBe("ctrl+shift+u")
  await expect(key(page, "workspace.new")).toHaveAttribute("aria-label", "Change shortcut for New workspace, now ⌃⇧U")
})

test("keys already in use are refused and named, and Escape stops recording without closing Settings", async ({
  page,
}) => {
  await open(page, { page: "keys" })
  await key(page, "sidebar.toggle").click()
  await page.keyboard.press("Meta+k")
  const alert = content(page).getByRole("alert")
  await expect(alert).toContainText("Shortcut already in use")
  await expect(alert).toContainText("⌘K is already assigned to Search.")
  await expect(key(page, "sidebar.toggle")).toHaveText("Press keys")
  await page.keyboard.press("Escape")
  await expect(alert).toHaveCount(0)
  await expect(key(page, "sidebar.toggle")).toHaveText("⌘B")
  await expect(content(page)).toBeVisible()
  expect((await stored(page)).keybinds?.["sidebar.toggle"]).toBeUndefined()

  // A key the frame takes for itself (⌘N, New session) is in use too.
  await key(page, "sidebar.toggle").click()
  await page.keyboard.press("Meta+n")
  await expect(alert).toContainText("already assigned to New session")

  // So are the keys of commands that are not listed: Back is named, and ⌘T still opens a tab.
  await page.keyboard.press("Meta+BracketLeft")
  await expect(alert).toContainText("already assigned to Back")
  await page.keyboard.press("Meta+t")
  await expect(alert).toContainText("⌘T is already assigned to")
  await expect(key(page, "sidebar.toggle")).toHaveText("Press keys")
})

test("searching the shortcuts keeps the rows that match", async ({ page }) => {
  await open(page, { page: "keys" })
  await content(page).getByRole("searchbox").fill("sidebar")
  await expect(key(page, "sidebar.toggle")).toBeVisible()
  await expect(key(page, "settings.open")).toHaveCount(0)
  // The name of a group finds all of it.
  await content(page).getByRole("searchbox").fill("General")
  await expect(key(page, "sidebar.toggle")).toBeVisible()
  await expect(key(page, "settings.open")).toBeVisible()
  await content(page).getByRole("searchbox").fill("zzzzqqq")
  await expect(content(page).getByRole("status")).toHaveText("No shortcuts found")
})

test("notification switches and quiet hours write today's settings", async ({ page }) => {
  await open(page, { page: "notify" })
  await toggle(page, "Sound effects").press(" ")
  await expect.poll(async () => (await stored(page)).notifications?.soundEffects).toBe(false)
  // Neither end offers the other's time, which would be no range and turned quiet hours off.
  const times = page.getByRole("menuitemradio")
  await content(page).getByRole("button", { name: /^From/ }).click()
  await expect(times).toHaveCount(47)
  await expect(times.filter({ hasText: /^7:00\sAM$/ })).toHaveCount(0)
  await times.filter({ hasText: /^11:00\sPM$/ }).click()
  await content(page)
    .getByRole("button", { name: /^Until/ })
    .click()
  await expect(times.filter({ hasText: /^11:00\sPM$/ })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect
    .poll(async () => (await stored(page)).notifications?.quietHours)
    .toEqual({ start: "23:00", end: "07:00" })
  await toggle(page, "Quiet hours").press(" ")
  await expect.poll(async () => (await stored(page)).notifications?.quietHours).toBeNull()
  await expect(content(page).getByRole("button", { name: /From/ })).toHaveCount(0)
  // Sound effects went off above, so the sound choices give way to today's note; back on, they can be chosen.
  await expect(content(page).locator("[data-vxs-sounds-off]")).toContainText("Sound effects is off")
  await toggle(page, "Sound effects").press(" ")
  await content(page)
    .getByRole("button", { name: /Agent sound/ })
    .click()
  await page.getByRole("menuitemradio", { name: "None" }).click()
  await expect.poll(async () => (await stored(page)).sounds?.agentEnabled).toBe(false)
  // The menu gives the focus back once it is gone; a key pressed before that would be lost.
  await expect(content(page).getByRole("button", { name: /Agent sound/ })).toBeFocused()
  await toggle(page, "Permission notifications").press(" ")
  await expect.poll(async () => (await stored(page)).notifications?.permissions).toBe(false)
})

test("the scaling slider and the switches change the app at once", async ({ page }) => {
  await open(page, { page: "a11y" })
  const slider = content(page).getByRole("slider", { name: "UI scaling" })
  const row = toggle(page, "Reduced motion").locator("xpath=..")
  // The window's own pixels, not the property the slider sets.
  const height = async () => (await row.boundingBox())!.height
  const before = await height()
  await slider.focus()
  await page.keyboard.press("ArrowRight")
  await expect(slider).toHaveAttribute("aria-valuetext", "105%")
  await expect.poll(height).toBeCloseTo(before * 1.05, 0)
  // Dragged, the page keeps still under the pointer until it is let go.
  const place = (await slider.boundingBox())!
  await page.mouse.move(place.x + place.width * 0.4, place.y + place.height / 2)
  await page.mouse.down()
  await page.mouse.move(place.x + place.width * 0.8, place.y + place.height / 2, { steps: 5 })
  await expect(slider).toHaveAttribute("aria-valuetext", "125%")
  expect(await height()).toBeCloseTo(before * 1.05, 0)
  await page.mouse.up()
  await expect.poll(height).toBeCloseTo(before * 1.25, 0)
  await expect(slider).toHaveAttribute("aria-valuetext", "125%")
  await slider.press("Home")
  await expect.poll(height).toBeCloseTo(before * 0.85, 0)
  await toggle(page, "Reduced motion").press(" ")
  await expect.poll(async () => (await stored(page)).appearance?.reduceAnimations).toBe(true)
})

test("voting and nominating send the choice and show what was kept", async ({ page }) => {
  await open(page, { page: "roadmap" })
  const vote = content(page).getByRole("button", { name: "Vote", exact: true })
  await expect(vote).toBeDisabled()
  await content(page)
    .getByRole("radio", { name: /Session replay/ })
    .focus()
  await page.keyboard.press("ArrowDown")
  const choice = content(page).getByRole("radio", { name: /Saved prompts/ })
  await expect(choice).toHaveAttribute("aria-checked", "true")
  await vote.click()
  await expect(choice).toContainText("Your vote")
  await expect(content(page)).toContainText("Your vote is in. You can change it until voting closes")
  await expect(content(page).getByRole("button", { name: "Change vote" })).toBeDisabled()

  const nominate = content(page).getByRole("button", { name: "Nominate" })
  await expect(nominate).toBeDisabled()
  await content(page).getByLabel("Feature", { exact: true }).fill("Split diffs")
  await nominate.click()
  await expect(content(page)).toContainText("You nominated “Split diffs” this quarter.")
})

test("Updates shows the updater's state and the bundled notices", async ({ page }) => {
  await open(page, { page: "updates", state: "updates-downloading" })
  await expect(content(page).getByRole("progressbar", { name: "Update download progress" })).toHaveAttribute(
    "aria-valuenow",
    "62",
  )
  const read = content(page).getByRole("button", { name: "Read bundled third-party notices" })
  await read.click()
  await expect(read).toHaveAttribute("aria-expanded", "true")
  await expect(content(page).locator("pre")).not.toBeEmpty()
})

test("Updates offers a restart once a version is ready, and says what Vector Local holds back", async ({ page }) => {
  await open(page, { page: "updates", state: "updates-ready" })
  await expect(content(page)).toContainText("Vector 2.0.1 is ready")
  await expect(content(page).getByRole("button", { name: "Restart to update" })).toBeEnabled()
  await expect(content(page)).toContainText("Asks first in Vector Local")
  const why = content(page).getByRole("button", { name: "Why" })
  await why.click()
  await expect(why).toHaveAttribute("aria-expanded", "true")
  await expect(content(page)).toContainText("Vector Local asks before each one.")
})

for (const width of [760, 420]) {
  test(`the five pages fit in a window ${width} px wide`, async ({ page }) => {
    for (const name of ["keys", "notify", "a11y", "roadmap", "updates"]) {
      const tab = await page.context().newPage()
      await open(tab, { page: name })
      await tab.setViewportSize({ width, height: 900 })
      const overflow = await content(tab).evaluate((node) => node.scrollWidth - node.clientWidth)
      expect(overflow, `${name} at ${width}`).toBeLessThanOrEqual(0)
      await tab.screenshot({ path: test.info().outputPath(`${name}-${width}.png`) })
      await tab.close()
    }
  })
}

test("flag off: today's Shortcuts page still records, refuses keys in use, and a recorded key works", async ({
  page,
}) => {
  const setup = plain()
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: false, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator('[data-component="prompt-input"]').waitFor()
  await page.keyboard.press("Meta+Comma")
  const dialog = page.getByRole("dialog")
  await expect(dialog.locator(".settings-v2-workspace")).toBeVisible()
  await expect(page).not.toHaveURL(/\/place\//)
  await dialog.getByRole("tab", { name: /shortcuts/i }).click()
  const row = (id: string) => dialog.locator(`[data-keybind-id="${id}"]`)
  await row("settings.open").click()
  await page.keyboard.press("Meta+k")
  await expect(page.getByText("Shortcut already in use")).toBeVisible()
  await expect(row("settings.open")).toHaveText("Press keys")
  await page.keyboard.press("Control+Shift+Y")
  await expect(row("settings.open")).toHaveText("⌃⇧Y")
  await expect.poll(async () => (await stored(page)).keybinds?.["settings.open"]).toBe("ctrl+shift+y")

  // The same key for another command is a clash with the one just saved.
  await row("terminal.toggle").click()
  await page.keyboard.press("Control+Shift+Y")
  await expect(page.getByText("⌃⇧Y is already assigned to Open settings.")).toBeVisible()
  await expect(row("terminal.toggle")).toHaveText("Press keys")
  await row("terminal.toggle").click()
  expect((await stored(page)).keybinds?.["terminal.toggle"]).toBeUndefined()

  await dialog.getByRole("button", { name: "Back", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  // Shortcuts wait while a dialog is still closing.
  await expect(async () => {
    await page.keyboard.press("Control+Shift+Y")
    await expect(dialog).toBeVisible({ timeout: 1_000 })
  }).toPass()
  await expect(page).not.toHaveURL(/\/place\//)
})
