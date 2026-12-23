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

async function open(page: Page, tweaks: Record<string, string>, width = 383) {
  const state = stateFor(states, tweaks)
  const setup = state.scenario === "settings-u41" ? u41(state.scenarioOptions) : plain(state.scenarioOptions)
  await page.setViewportSize(state.viewport)
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  const sidebar = JSON.stringify({ mode: "expanded", width })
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
// The shared switch part names the group around the switch, not the switch itself (reported to its owner).
const toggle = (page: Page, name: string) => content(page).getByRole("group", { name }).getByRole("switch")
const sidebarWidth = (page: Page) => page.locator("[data-vxs-sidebar]").evaluate((node) => node.clientWidth)

test("a recorded shortcut runs its command, and Reset to defaults gives the old one back", async ({ page }) => {
  await open(page, { page: "keys" })
  await key(page, "settings.open").click()
  await expect(key(page, "settings.open")).toHaveText("Press keys")
  await page.keyboard.press("Control+Shift+Y")
  await expect(key(page, "settings.open")).toHaveText("⌃⇧Y")
  await expect.poll(async () => (await stored(page)).keybinds?.["settings.open"]).toBe("ctrl+shift+y")

  await key(page, "settings.open").click()
  await page.keyboard.press("Backspace")
  await expect(key(page, "settings.open")).toHaveText("Unassigned")

  await content(page).getByRole("button", { name: "Reset to defaults" }).click()
  await expect(key(page, "settings.open")).toHaveText("⌘,")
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
})

test("searching the shortcuts keeps the rows that match", async ({ page }) => {
  await open(page, { page: "keys" })
  await content(page).getByRole("searchbox").fill("sidebar")
  await expect(key(page, "sidebar.toggle")).toBeVisible()
  await expect(key(page, "settings.open")).toHaveCount(0)
  await content(page).getByRole("searchbox").fill("zzzzqqq")
  await expect(content(page).getByRole("status")).toHaveText("No shortcuts found")
})

test("notification switches and quiet hours write today's settings", async ({ page }) => {
  await open(page, { page: "notify" })
  await toggle(page, "Sound effects").press(" ")
  await expect.poll(async () => (await stored(page)).notifications?.soundEffects).toBe(false)
  await toggle(page, "Quiet hours").press(" ")
  await expect.poll(async () => (await stored(page)).notifications?.quietHours).toBeNull()
  await expect(content(page).getByRole("button", { name: /From/ })).toHaveCount(0)
})

test("the scaling slider and the switches change the app at once", async ({ page }) => {
  await open(page, { page: "a11y" })
  const slider = content(page).getByRole("slider", { name: "UI scaling" })
  await slider.focus()
  await page.keyboard.press("ArrowRight")
  await expect(slider).toHaveAttribute("aria-valuetext", "105%")
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--vector-ui-scale")))
    .toBe("1.05")
  await toggle(page, "Reduced motion").press(" ")
  await expect.poll(async () => (await stored(page)).appearance?.reduceAnimations).toBe(true)
})

test("voting needs a new choice, and a nomination needs a name", async ({ page }) => {
  await open(page, { page: "roadmap" })
  const vote = content(page).getByRole("button", { name: "Vote", exact: true })
  await expect(vote).toBeDisabled()
  const choice = content(page).getByRole("radio", { name: /Saved prompts/ })
  await choice.click()
  await expect(choice).toHaveAttribute("aria-checked", "true")
  await expect(vote).toBeEnabled()
  const nominate = content(page).getByRole("button", { name: "Nominate" })
  await expect(nominate).toBeDisabled()
  await content(page).getByLabel("Feature", { exact: true }).fill("Split diffs")
  await expect(nominate).toBeEnabled()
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

for (const width of [228, 460]) {
  test(`the five pages fit beside a ${width} px sidebar`, async ({ page }) => {
    for (const name of ["keys", "notify", "a11y", "roadmap", "updates"]) {
      const tab = await page.context().newPage()
      await open(tab, { page: name }, width)
      const overflow = await content(tab).evaluate((node) => node.scrollWidth - node.clientWidth)
      expect(overflow, `${name} at ${width}: sidebar ${await sidebarWidth(tab)}`).toBeLessThanOrEqual(0)
      await tab.screenshot({ path: test.info().outputPath(`${name}-${width}.png`) })
      await tab.close()
    }
  })
}

test("flag off: today's Shortcuts page still records and still refuses keys in use", async ({ page }) => {
  const setup = plain()
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: false, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator('[data-component="prompt-input"]').waitFor()
  await page.keyboard.press("Meta+Comma")
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("tab", { name: /shortcuts/i }).click()
  const toggle = dialog.locator('[data-keybind-id="sidebar.toggle"]')
  await toggle.click()
  await page.keyboard.press("Meta+k")
  await expect(page.getByText("Shortcut already in use")).toBeVisible()
  await expect(toggle).toHaveText("Press keys")
  await page.keyboard.press("Control+Shift+Y")
  await expect(toggle).toHaveText("⌃⇧Y")
})
