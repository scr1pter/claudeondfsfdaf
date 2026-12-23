// Computer use in the Signature app (U43B): the first-run question and its two steps, over today's controller. The
// computer is always the fake one (features/computer/fake-platform.ts), which only records what it is asked.
// Run: bunx playwright test e2e/signature/hands.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { ComputerOverlayPage } from "../../src/features/computer/overlay-page"
import { calls, pushState, type ComputerTestWindow } from "../utils/fake-computer"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, {
  computerState,
  NOTES_DRAFT,
  permissions,
  type HandsOptions,
} from "../tools/signature-scenarios/hands"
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
  // The dialog looks again every two seconds; a focused button keeps the focus through that.
  await dialog.getByRole("button", { name: "Open System Settings at Accessibility" }).focus()
  await page.waitForTimeout(2_500)
  await expect(dialog.getByRole("button", { name: "Open System Settings at Accessibility" })).toBeFocused()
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

test("every step can be done with the keyboard alone", async ({ page }) => {
  await open(page, { granted: true })
  await ask(page)
  const reach = async (name: string, dialog: ReturnType<typeof setup>) => {
    const button = dialog.getByRole("button", { name, exact: true })
    // Tab stays in the dialog, so every button comes round within a few presses.
    await expect(async () => {
      await page.keyboard.press("Tab")
      await expect(button).toBeFocused({ timeout: 50 })
    }).toPass({ intervals: [0], timeout: 5_000 })
    return button
  }
  const consent = setup(page, "Let Vector use your apps")
  await expect(consent).toBeFocused()
  await reach("Not now", consent)
  await reach("Close", consent)
  await reach("Turn on Vector Hands", consent)
  await page.keyboard.press("Enter")
  const permissions = setup(page, "Permissions")
  await reach("Check again", permissions)
  await reach("Continue", permissions)
  await page.keyboard.press("Space")
  const last = setup(page, "Try it")
  await reach("Finish", last)
  await page.keyboard.press("Enter")
  await expect(last).toHaveCount(0)
  expect((await calls(page)).at(-1)).toMatchObject({ method: "setPrefs", prefs: { enabled: true } })
})

test("Reset asks the system again for the one permission, after an update broke it", async ({ page }) => {
  const denied = permissions("denied")
  const rows = denied.rows.map((row) => ({ ...row, status: "reset-after-update" as const }))
  await open(page, { computer: { permissions: { ...denied, rows, canReset: true } } })
  await ask(page)
  await setup(page, "Let Vector use your apps").getByRole("button", { name: "Turn on Vector Hands" }).click()
  const row = setup(page, "Permissions").locator('[data-onboarding-row="reset-accessibility"]')
  await row.getByRole("button", { name: "Reset" }).click()
  await expect.poll(async () => (await calls(page)).at(-1)).toEqual({ method: "reset", id: "accessibility" })
  await row.getByRole("button", { name: "Reset" }).press("Enter")
  await expect.poll(async () => (await calls(page)).filter((call) => call.method === "reset")).toHaveLength(2)
})

test("a warning that comes up on the last step is shown there", async ({ page }) => {
  const view = permissions("granted")
  await open(page, {
    computer: { permissions: { ...view, adhoc: true, vectorHoldsGrant: { screen: true, accessibility: false } } },
  })
  await ask(page)
  await setup(page, "Let Vector use your apps").getByRole("button", { name: "Turn on Vector Hands" }).click()
  await setup(page, "Permissions").getByRole("button", { name: "Continue" }).click()
  const dialog = setup(page, "Try it")
  await expect(dialog.getByRole("listitem")).toHaveCount(2)
  await expect(dialog.locator('[data-onboarding-row="main-screen"]')).toBeVisible()
  await expect(dialog.locator('[data-onboarding-row="preview"]')).toBeVisible()
})

test("from Settings, the picked example goes into the message box and is not sent", async ({ page }) => {
  await open(page, { granted: true })
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const settings = page.locator(".settings-v2")
  await settings.getByRole("tab", { name: "Vector Hands", exact: true }).click()
  await settings.getByRole("switch", { name: "Use Vector Hands" }).press("Space")
  await setup(page, "Let Vector use your apps").getByRole("button", { name: "Turn on Vector Hands" }).click()
  await setup(page, "Permissions").getByRole("button", { name: "Continue" }).click()
  const dialog = setup(page, "Try it")
  const examples = dialog.getByRole("group", { name: "Examples" }).getByRole("button")
  await expect(examples.nth(0)).toHaveAttribute("aria-pressed", "true")
  await examples.nth(2).press("Space")
  await expect(examples.nth(2)).toHaveAttribute("aria-pressed", "true")
  await examples.nth(1).click()
  await expect(examples.nth(1)).toHaveAttribute("aria-pressed", "true")
  await expect(examples.nth(0)).toHaveAttribute("aria-pressed", "false")
  await dialog.getByRole("button", { name: "Finish" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(editor(page)).toContainText("copy the Q3 chart into my Keynote deck")
  expect((await calls(page)).filter((call) => call.method === "command")).toEqual([])
})

for (const width of [441, 640])
  for (const up of [false, true])
    test(`the banner shows a long question whole at ${width} px, ${up ? "at the bottom" : "at the top"}`, async ({
      page,
    }) => {
      const title = "Vector Hands wants to click “Send message to everyone in the company” in Notes"
      const ask = {
        requestID: "per_1",
        directory: "/r",
        kind: "sensitive" as const,
        title,
        canAlways: false,
        shownAt: 1,
      }
      const asking = { ...computerState("screen"), phase: "asking" as const, ask }
      const height = ComputerOverlayPage.bannerHeight(asking, width, "signature")
      await page.setViewportSize({ width, height })
      await page.goto(ComputerOverlayPage.pageUrl(ComputerOverlayPage.bannerPage("signature")))
      const view = ComputerOverlayPage.bannerView(asking, "signature")!
      await page.evaluate(ComputerOverlayPage.messageScript({ ...view, up }))
      const line = page.locator(".line")
      await expect(line).toHaveText(title)
      // Nothing is clipped inside the sentence, and the sentence is inside the window.
      expect(
        await line.evaluate((node) => [node.scrollWidth - node.clientWidth, node.scrollHeight - node.clientHeight]),
      ).toEqual([0, 0])
      const box = (await line.boundingBox())!
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.y + box.height).toBeLessThanOrEqual(height)
      // Stop is where a one-row banner has it, measured from the edge the banner stands at, and can be clicked.
      const stop = page.getByRole("button", { name: "Stop" })
      expect((await stop.boundingBox())!.y).toBe(up ? height - 32 : 8)
      await stop.click({ trial: true })
    })

test("a question of very wide characters is shown whole, and one that is still too tall keeps its start", async ({
  page,
}) => {
  await page.goto(ComputerOverlayPage.pageUrl(ComputerOverlayPage.bannerPage("signature")))
  const show = async (label: string, tall?: number) => {
    const title = `Vector Hands wants to click “${label}” in “Notes”`
    const ask = { requestID: "per_1", directory: "/r", kind: "sensitive" as const, title, canAlways: false, shownAt: 1 }
    const asking = { ...computerState("screen"), phase: "asking" as const, ask }
    const height = tall ?? ComputerOverlayPage.bannerHeight(asking, 640, "signature")
    await page.setViewportSize({ width: 640, height })
    await page.evaluate(ComputerOverlayPage.messageScript(ComputerOverlayPage.bannerView(asking, "signature")!))
    await expect(page.locator(".line")).toHaveText(title)
    const line = (await page.locator(".line").boundingBox())!
    return { start: (await page.locator(".title").boundingBox())!.y, spare: height - line.y - line.height }
  }
  // At 12 px the three-em dash is 36 px wide and U+FDFD can be 146; nothing is known of the others.
  for (const char of ["\u2e3b", "\ufdfd", "\u01c4", "\u0bf5", "\u{1242b}", "\u{1f600}"]) {
    const box = await show(char.repeat(40))
    expect(box.start, char).toBeGreaterThanOrEqual(0)
    expect(box.spare, char).toBeGreaterThanOrEqual(0)
  }
  const cut = await show("W".repeat(200), 40)
  expect(cut.spare).toBeLessThan(0)
  expect(cut.start).toBeGreaterThanOrEqual(0)
})

const looks = (page: Page) =>
  page.evaluate(() => [...(window as ComputerTestWindow).__vectorE2E!.computerControl!.looks])

test("the desktop learns which look its glow and banner take", async ({ page }) => {
  await open(page, { status: "busy", run: "screen" })
  await expect(run(page)).toBeVisible()
  expect((await looks(page)).at(-1)).toBe("signature")
})

const run = (page: Page) => page.locator('[data-component="computer-run"]')

test("the chat shows what the computer does now, its last two pictures and, on a click, every step", async ({
  page,
}) => {
  await open(page, { status: "busy", run: "screen" })
  const row = run(page).getByRole("button", { name: /^Vector Hands/ })
  await expect(row).toHaveText(/Vector Hands\s*Typing in Codium bugs · Notes\s*9 actions/)
  await expect(page.locator('[data-highlight="computer"]')).toHaveText("Hands")
  await expect(page.locator('[data-slot="user-message-text"]').last()).toHaveText(`Hands ${NOTES_DRAFT}`)
  // The row says what happens; no second row says "Thinking" under it.
  await expect(page.locator('[data-vxs-row="thinking"]')).toHaveCount(0)
  const pictures = run(page).getByRole("button", { name: /^Step/ })
  await expect(pictures).toHaveCount(2)
  await expect(pictures.last()).toHaveAccessibleName("Step 2 · Typed text in Notes")
  await pictures.last().click()
  await expect(page.locator('[data-component="image-preview"]')).toBeVisible()
  await page.keyboard.press("Escape")
  await row.focus()
  await page.keyboard.press("Enter")
  await expect(row).toHaveAttribute("aria-expanded", "true")
  await expect(run(page).getByRole("listitem")).toHaveCount(3)
  // Looking at a run asks the computer for nothing.
  expect(await calls(page)).toEqual([])
})

test("taking over, and another conversation's run, change the row's words", async ({ page }) => {
  await open(page, { status: "busy", run: "screen" })
  await expect(run(page)).toContainText("Typing in Codium bugs · Notes")
  await pushState(page, computerState("paused"))
  await expect(run(page)).toContainText("Paused · you have control")
  // Once another conversation holds the computer, this row reads its own last step.
  const other = computerState("screen")
  await pushState(page, { ...other, holder: { ...other.holder!, sessionID: "ses_other" as never } })
  await expect(run(page)).toContainText("Typed text in Notes")
  await expect(run(page)).not.toContainText("Paused")
})

test("a stopped run says so and how long it took", async ({ page }) => {
  await open(page, { run: "stopped" })
  await expect(run(page).getByRole("button", { name: /^Vector Hands/ })).toHaveText(/Vector Hands\s*Stopped\s*1m 48s/)
})

for (const way of ["mouse", "keyboard"] as const)
  test(`a step the model could not see offers to choose another model, by ${way}`, async ({ page }) => {
    await open(page, { status: "busy", run: "screen", blind: true })
    const choose = run(page).getByRole("button", { name: "Choose a model that can see" })
    if (way === "mouse") await choose.click()
    if (way === "keyboard") await choose.press("Enter")
    await expect(page.getByPlaceholder(/search models/i)).toBeVisible()
  })

test("a model that sees gets no offer", async ({ page }) => {
  await open(page, { status: "busy", run: "screen" })
  await expect(run(page)).toContainText("9 actions")
  await expect(run(page).getByRole("button", { name: "Choose a model that can see" })).toHaveCount(0)
})

test("with the switch off, the chat keeps today's card", async ({ page }) => {
  await open(page, { status: "busy", run: "screen", blind: true }, { on: false })
  await expect(run(page).locator('[data-slot="computer-run-title"]')).toContainText("Vector Hands · Notes · 9 actions")
  await expect(run(page).locator('[data-slot="computer-run-thumb"]')).toHaveCount(1)
  await expect(page.locator('[data-highlight="computer"], [data-slot^="vxs-hands"]')).toHaveCount(0)
  await expect(page.getByText("Choose a model that can see")).toHaveCount(0)
  expect(await looks(page)).not.toContain("signature")
})

test("with the switch off, today's dialog opens", async ({ page }) => {
  await open(page, {}, { on: false })
  await ask(page)
  await expect(page.locator('[data-component="computer-onboarding"]')).toBeVisible()
  await expect(page.locator('[data-vxs-screen="hands-setup"]')).toHaveCount(0)
})
