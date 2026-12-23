// Computer use in the Signature app (U43B): the first-run question and its two steps, over today's controller. The
// computer is always the fake one (features/computer/fake-platform.ts), which only records what it is asked.
// Run: bunx playwright test e2e/signature/hands.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { calls } from "../utils/fake-computer"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { NOTES_DRAFT, type HandsOptions } from "../tools/signature-scenarios/hands"
import { seedSignature } from "./flag"

async function open(page: Page, options: HandsOptions = {}, seed: { on?: boolean } = {}) {
  const setup = scenario(options)
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { ...seed, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const editor = (page: Page) => page.locator('[data-component="prompt-input"]')
const setup = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true })

/** Writes the draft and puts the Hands pill in front of it, which opens the question while it is off. */
async function ask(page: Page) {
  await editor(page).click()
  await page.keyboard.type(NOTES_DRAFT)
  await page.keyboard.press("Home")
  await page.keyboard.type("@hands")
  await page.locator('[data-computer-row="feature"]').click()
}

test("nothing is turned on or started by opening the question, and Not now, Close and Esc keep the draft", async ({
  page,
}) => {
  await open(page)
  await ask(page)
  const dialog = setup(page, "Let Vector use your apps")
  await expect(dialog).toContainText("It never uses terminals, Vector itself, password managers or security settings")
  // No button holds the focus, so a second Enter does not answer the question.
  await expect(dialog).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(dialog).toBeVisible()
  for (const leave of [
    () => dialog.getByRole("button", { name: "Not now" }).click(),
    () => dialog.getByRole("button", { name: "Close" }).click(),
    () => page.keyboard.press("Escape"),
  ]) {
    await expect(dialog).toBeVisible()
    await leave()
    await expect(dialog).toHaveCount(0)
    await expect(editor(page)).toContainText(NOTES_DRAFT)
    expect(await calls(page)).toEqual([])
    await editor(page).click()
    await page.keyboard.press("ControlOrMeta+A")
    await page.keyboard.press("Backspace")
    await expect(editor(page)).toHaveText("")
    await ask(page)
  }
})

test("consent leads to the permissions, which name what is missing and hold Continue back", async ({ page }) => {
  await open(page)
  await ask(page)
  await setup(page, "Let Vector use your apps").getByRole("button", { name: "Turn on Vector Hands" }).click()
  const dialog = setup(page, "Permissions")
  await expect(dialog.locator('[data-permission="screen"]')).toContainText("Not granted")
  await expect(dialog.locator('[data-permission="accessibility"]')).toContainText("Not granted")
  await expect(dialog.getByRole("button", { name: "Continue" })).toBeDisabled()
  await dialog.getByRole("button", { name: "Open System Settings at Screen Recording" }).click()
  await dialog.getByRole("button", { name: "Open System Settings at Accessibility" }).click()
  await dialog.getByRole("button", { name: "Check again" }).click()
  await expect(dialog.getByRole("button", { name: "Continue" })).toBeDisabled()
  // Consent is stored once. Computer use itself stays off, and no command went out.
  expect(await calls(page)).toEqual([
    { method: "setPrefs", prefs: { consentedAt: expect.any(Number) } },
    { method: "openPane", id: "screen" },
    { method: "openPane", id: "accessibility" },
  ])
})

test("only Finish turns it on, and the message stays as it was", async ({ page }) => {
  await open(page, { granted: true })
  await ask(page)
  await setup(page, "Let Vector use your apps").getByRole("button", { name: "Turn on Vector Hands" }).click()
  await setup(page, "Permissions").getByRole("button", { name: "Continue" }).click()
  const dialog = setup(page, "Try it")
  await expect(dialog.getByRole("listitem")).toHaveText([/Screen Recording\s*Granted/, /Accessibility\s*Granted/])
  await expect(dialog).toContainText("Finish turns on Vector Hands. Your message stays as it is.")
  expect((await calls(page)).filter((call) => call.method === "setPrefs" && call.prefs.enabled)).toEqual([])
  await dialog.getByRole("button", { name: "Finish" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(editor(page)).toContainText(NOTES_DRAFT)
  const made = await calls(page)
  expect(made.at(-1)).toMatchObject({ method: "setPrefs", prefs: { enabled: true } })
  expect(made.filter((call) => call.method === "command")).toEqual([])
})

test("with the switch off, today's dialog opens", async ({ page }) => {
  await open(page, {}, { on: false })
  await ask(page)
  await expect(page.locator('[data-component="computer-onboarding"]')).toBeVisible()
  await expect(page.locator('[data-vxs-screen="hands-setup"]')).toHaveCount(0)
})
