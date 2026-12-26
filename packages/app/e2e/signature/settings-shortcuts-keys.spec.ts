// Settings > Keyboard shortcuts: a key freed from one of the new frame's commands is free, and every command that
// holds a key has a row where it can be freed (audit 4: 134, 138, 154).
// Run: bunx playwright test e2e/signature/settings-shortcuts-keys.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import plain from "../tools/signature-scenarios/settings"
import u41 from "../tools/signature-scenarios/settings-u41"
import states from "../tools/signature-states/Settings-More"
import { stateFor } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

async function open(page: Page) {
  const state = stateFor(states, { page: "keys" })
  const setup = state.scenario === "settings-u41" ? u41(state.scenarioOptions) : plain(state.scenarioOptions)
  await page.setViewportSize(state.viewport)
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { settings: state.settings, storage: { ...setup.storage, ...state.storage } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(page.locator('[data-vxs-settings="content"] h1')).toBeVisible()
}

const content = (page: Page) => page.locator('[data-vxs-settings="content"]')
const key = (page: Page, id: string) => content(page).locator(`[data-keybind-id="${id}"]`)
const record = async (page: Page, id: string, press: string) => {
  await key(page, id).click()
  await expect(key(page, id)).toHaveText("Press keys")
  await page.keyboard.press(press)
}

test("a key freed from Toggle sidebar can be given to another command, and its row says so", async ({ page }) => {
  await open(page)
  await record(page, "sidebar.toggle", "Meta+Shift+U")
  await expect(key(page, "sidebar.toggle")).toHaveText("⇧⌘U")
  await record(page, "settings.open", "Meta+b")
  await expect(key(page, "settings.open")).toHaveText("⌘B")
  // It is taken now, by the command that got it.
  await record(page, "file.open", "Meta+b")
  await expect(content(page).getByRole("alert")).toContainText("already assigned to")
  await page.keyboard.press("Escape")
})

test("the new shell saves Home with no default key, so a freed Cmd+B cannot turn into it", async ({ page }) => {
  const setup = plain({ settings: "general" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  const catalog = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem("vector.global.dat:command.catalog.v1") ?? "{}") as Record<string, any>,
    )
  await expect.poll(async () => (await catalog())["tab.new"]?.keybind).toBe("mod+t")
  expect((await catalog())["home.toggle"]).toBeDefined()
  expect((await catalog())["home.toggle"].keybind).toBeUndefined()
})

test("Back shows its key, and after a new one the old key is free", async ({ page }) => {
  await open(page)
  await expect(key(page, "common.goBack")).toHaveText("⌘[")
  await expect(key(page, "vxs.history.back")).toHaveCount(0)
  await expect(key(page, "vxs.history.forward")).toHaveCount(0)
  await record(page, "common.goBack", "Meta+Shift+U")
  await record(page, "settings.open", "Meta+[")
  await expect(key(page, "settings.open")).toHaveText("⌘[")
})

test("New task and Close tab have rows, so their keys can be freed", async ({ page }) => {
  await open(page)
  await expect(key(page, "tab.new")).toHaveText("⌘T")
  await record(page, "tab.new", "Backspace")
  await expect(key(page, "tab.new")).toHaveText("Unassigned")
  await record(page, "settings.open", "Meta+t")
  await expect(key(page, "settings.open")).toHaveText("⌘T")
})

test("Appearance names the key the person gave the sidebar, not a fixed one", async ({ page }) => {
  await open(page)
  await record(page, "sidebar.toggle", "Meta+Shift+U")
  await page.locator('[data-vxs-settings="root"]').getByRole("button", { name: "Appearance", exact: true }).click()
  await expect(content(page)).toContainText("⇧⌘U hides and shows it.")
})
