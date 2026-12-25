// Computer use in the Signature app (U43B): the first-run question and its two steps, over today's controller. The
// computer is always the fake one (features/computer/fake-platform.ts), which only records what it is asked.
// Run: bunx playwright test e2e/signature/hands.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { ComputerOverlayPage } from "../../src/features/computer/overlay-page"
import { calls, pushInputSetup, pushState, requestSetup, type ComputerTestWindow } from "../utils/fake-computer"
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
  await expect(dialog).toContainText("Press ⌘⇧Esc or Stop at any time.")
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
  // The button that was pressed is gone; the focus stays in the dialog, not on the page behind it.
  await expect(permissions).toBeFocused()
  await reach("Check again", permissions)
  await reach("Continue", permissions)
  await page.keyboard.press("Space")
  const last = setup(page, "Try it")
  await expect(last).toBeFocused()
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

// Settings has no message box of its own, so the example waits in a new session's draft.
const fromSettings = async (page: Page) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const settings = page.locator("[data-vxs-settings='root']")
  await settings.getByRole("navigation").getByText("Vector Hands", { exact: true }).click()
  await expect(settings.getByRole("heading", { level: 1, name: "Vector Hands" })).toBeVisible()
  await settings.getByRole("switch", { name: "Use Vector Hands" }).click({ force: true })
  await setup(page, "Let Vector use your apps").getByRole("button", { name: "Turn on Vector Hands" }).click()
  await setup(page, "Permissions").getByRole("button", { name: "Continue" }).click()
  return setup(page, "Try it")
}

test("from Settings, the picked example goes into a new message box and is not sent", async ({ page }) => {
  await open(page, { granted: true })
  await editor(page).click()
  await page.keyboard.type(NOTES_DRAFT)
  const dialog = await fromSettings(page)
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
  await expect(editor(page).locator('[data-type="computer"]')).toHaveText("@Hands")
  await expect(editor(page)).not.toContainText(NOTES_DRAFT)
  expect((await calls(page)).filter((call) => call.method === "command")).toEqual([])
  // The words already written are still where they were.
  await page.goto(scenario().paths.session)
  await expect(editor(page)).toContainText(NOTES_DRAFT)
})

test("Finish is one click when no example was picked by hand", async ({ page }) => {
  await open(page, { granted: true })
  const dialog = await fromSettings(page)
  await dialog.getByRole("button", { name: "Finish" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(editor(page).locator('[data-type="computer"]')).toHaveText("@Hands")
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

test("the header says Paused while this conversation's run waits for the person", async ({ page }) => {
  await open(page, { status: "busy", run: "screen" })
  const status = page.locator('[data-vxs-part="header-status"]')
  await expect(status).toHaveText("Agent working")
  await pushState(page, computerState("paused"))
  await expect(status).toHaveText("Paused")
  await pushState(page, { ...computerState("paused"), phase: "handoff", pause: undefined })
  await expect(status).toHaveText("Paused")
  // Another conversation's pause is not this one's.
  const other = computerState("paused")
  await pushState(page, { ...other, holder: { ...other.holder!, sessionID: "ses_other" as never } })
  await expect(status).toHaveText("Agent working")
})

test("the header says Stopped after a stopped run, with no dot, until the person writes again", async ({ page }) => {
  await open(page, { run: "stopped" })
  const status = page.locator('[data-vxs-part="header-status"]')
  await expect(status).toHaveText("Stopped")
  await expect(status.locator('[data-vxs-part="header-status-dot"]')).toHaveCount(0)
  // The desktop forgets the run; the conversation does not.
  await pushState(page, { ...computerState("stopped"), phase: "ready", holder: undefined })
  await expect(status).toHaveText("Stopped")
  await editor(page).click()
  await page.keyboard.type("thanks")
  await page.keyboard.press("Enter")
  await expect(status).not.toHaveText("Stopped")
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

/** Every way below is tried by mouse and by keyboard: Tab until the button has the focus, then Enter. */
async function press(page: Page, button: Locator, way: "mouse" | "keyboard") {
  if (way === "mouse") return button.click()
  await expect(async () => {
    await page.keyboard.press("Tab")
    await expect(button).toBeFocused({ timeout: 50 })
  }).toPass({ intervals: [0], timeout: 10_000 })
  await page.keyboard.press("Enter")
}

const settingsAtHands = (page: Page) =>
  page.locator("[data-vxs-settings='root']").getByRole("heading", { level: 1, name: "Vector Hands" })
const checking = { state: "calibrating", mouse: false, keyboard: false } as const
const windowsRun = {
  state: { ...computerState("paused"), backend: "local-windows" as const, problem: "input_check" as const },
  inputSetup: { state: "needs-calibration" as const, mouse: false, keyboard: false },
}

for (const way of ["mouse", "keyboard"] as const) {
  test(`a taken Stop shortcut can be changed from the setup, by ${way}`, async ({ page }) => {
    await open(page, { computer: { permissions: { ...permissions("granted"), stopShortcut: "taken" } } })
    await ask(page)
    await setup(page, "Let Vector use your apps").getByRole("button", { name: "Turn on Vector Hands" }).click()
    const dialog = setup(page, "Permissions")
    const row = dialog.locator('[data-onboarding-row="stop-shortcut"]')
    await expect(row).toContainText("Another app may be using the Stop shortcut. Choose another.")
    await expect(dialog.getByRole("button", { name: "Continue" })).toBeDisabled()
    await press(page, row.getByRole("button", { name: "Change shortcut" }), way)
    await expect(settingsAtHands(page)).toBeVisible()
    await expect(page.locator("[data-vxs-settings='root'] [data-part='chord']")).toBeInViewport()
    await expect(dialog).toHaveCount(0)
    // Settings is a place of its own; the words are still in the message box behind it.
    await page.goBack()
    await expect(editor(page)).toContainText(NOTES_DRAFT)
  })

  test(`a helper that did not start can be tried again on the first step, by ${way}`, async ({ page }) => {
    await open(page, { computer: { status: { available: false, reason: "helper_missing" } } })
    await ask(page)
    const dialog = setup(page, "Let Vector use your apps")
    await expect(dialog.getByRole("button", { name: "Turn on Vector Hands" })).toBeDisabled()
    await expect(dialog.getByRole("alert")).toHaveCount(1)
    await page.evaluate(() =>
      (window as ComputerTestWindow).__vectorE2E!.computerControl!.setStatus({ available: true, reason: undefined }),
    )
    await press(page, dialog.getByRole("button", { name: "Check again" }), way)
    await expect(dialog.getByRole("alert")).toHaveCount(0)
    await expect(dialog.getByRole("button", { name: "Turn on Vector Hands" })).toBeEnabled()
    // The button went away with the fault; the focus stays in the dialog.
    await expect(dialog.getByRole("button", { name: "Check again" })).toHaveCount(0)
    await expect(dialog).toBeFocused()
  })

  test(`the banner's button opens only the mouse and keyboard check, by ${way}`, async ({ page }) => {
    await open(page, { status: "busy", run: "paused", computer: windowsRun })
    await requestSetup(page, "check-input")
    const dialog = setup(page, "Check mouse and keyboard")
    await expect(dialog).toHaveAttribute("data-vxs", "dialog")
    await expect(dialog).toBeFocused()
    await expect(dialog).toContainText("Move your mouse, then tap Shift.")
    // Moving the pointer in the page never counts: only the desktop says that it has seen both.
    await pushInputSetup(page, { ...checking, mouse: true })
    await expect(dialog.locator('[data-input-check="mouse"]')).toContainText("Works")
    await expect(dialog.locator('[data-input-check="keyboard"]')).toContainText("Waiting")
    await pushInputSetup(page, { state: "unavailable", mouse: false, keyboard: false })
    await expect(dialog.getByRole("alert")).toHaveText("The check stopped. Try again.")
    await press(page, dialog.getByRole("button", { name: "Try again" }), way)
    await expect(dialog.getByRole("alert")).toHaveCount(0)
    await expect
      .poll(async () => (await calls(page)).filter((call) => call.method === "inputSetup" && call.action === "start"))
      .toHaveLength(2)
    await pushInputSetup(page, { state: "ready", mouse: true, keyboard: true })
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText("Press Resume when you are ready.")).toBeVisible()
    // The person resumes by themselves.
    expect((await calls(page)).filter((call) => call.method === "command")).toEqual([])
  })

  test(`the Tasks card of a run that needs the check offers it instead of Resume, by ${way}`, async ({ page }) => {
    await open(page, { status: "busy", run: "paused", computer: windowsRun })
    await page.locator('[data-vxs-tool="tasks"]').click()
    const card = page.locator('[data-computer-card="holder"]')
    await expect(card.getByRole("button", { name: "Stop", exact: true })).toBeVisible()
    await expect(card.getByRole("button", { name: "Resume" })).toHaveCount(0)
    await press(page, card.getByRole("button", { name: "Check mouse and keyboard" }), way)
    await expect(setup(page, "Check mouse and keyboard")).toHaveAttribute("data-vxs", "dialog")
  })

  test(`a run stopped for its shortcut says so until it is answered, by ${way}`, async ({ page }) => {
    await open(page, { status: "busy", run: "screen" })
    await expect(run(page)).toBeVisible()
    await pushState(page, { ...computerState("stopped"), problem: "stop_shortcut" })
    const toast = page.locator('[data-vxs="toast"]')
    await expect(toast).toContainText("Vector Hands stopped")
    await expect(toast).toContainText("Another app may be using the Stop shortcut. Choose another.")
    // Longer than any toast that goes by itself.
    await page.waitForTimeout(6_000)
    await expect(toast).toHaveCount(1)
    await press(page, toast.getByRole("button", { name: "Change shortcut" }), way)
    await expect(settingsAtHands(page)).toBeVisible()
    await expect(page.locator("[data-vxs-settings='root'] [data-part='chord']")).toBeInViewport()
    await expect(toast).toHaveCount(0)
  })
}

for (const on of [true, false]) {
  const look = on ? "" : "with the switch off, "
  const notice = (page: Page) => page.locator('[data-vxs="toast"], [data-component="toast-v2"]')

  test(`${look}Stop in the chat stops the computer first, and says so when the engine did not hear it`, async ({
    page,
  }) => {
    await open(page, { status: "busy", run: "screen" }, { on })
    const aborts: string[] = []
    await page.route(/\/session\/[^/]+\/abort(?:\?|$)/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      aborts.push(new URL(route.request().url()).pathname)
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" })
    })
    await editor(page).click()
    await page.keyboard.press("Escape")
    await expect(notice(page)).toContainText("The conversation could not be stopped")
    await expect(notice(page)).toContainText("It may still be running. Press Stop in the conversation again.")
    expect(aborts).toHaveLength(1)
    expect((await calls(page)).filter((call) => call.method === "command")).toEqual([
      { method: "command", command: "stop", arg: { sessionID: aborts[0]!.split("/")[2] } },
    ])
  })

  test(`${look}Stop including helpers in the command palette stops the computer too`, async ({ page }) => {
    await open(page, { status: "busy", run: "screen" }, { on })
    await editor(page).click()
    await page.keyboard.press("Meta+Shift+p")
    await page
      .getByRole("dialog")
      .getByRole("combobox")
      .or(page.getByRole("dialog").getByRole("textbox"))
      .fill("including helpers")
    await page.getByRole("dialog").getByText("Stop including helpers").first().click()
    await expect
      .poll(async () => (await calls(page)).filter((call) => call.method === "command"))
      .toEqual([{ method: "command", command: "stop", arg: { sessionID: expect.stringMatching(/^ses_/) } }])
  })

  test(`${look}Undo while Hands works stops the computer too`, async ({ page }) => {
    await open(page, { status: "busy", run: "screen" }, { on })
    await editor(page).click()
    await page.keyboard.type("/undo")
    await page.keyboard.press("Enter")
    await expect
      .poll(async () => (await calls(page)).filter((call) => call.method === "command"))
      .toEqual([{ method: "command", command: "stop", arg: { sessionID: expect.stringMatching(/^ses_/) } }])
  })

  test(`${look}a Stop outside Vector that the engine did not hear is said until it is read`, async ({ page }) => {
    await open(page, { status: "busy", run: "screen" }, { on })
    await pushState(page, computerState("stopped"))
    await pushState(page, { ...computerState("stopped"), problem: "turn_running" })
    await expect(notice(page)).toContainText("Vector Hands stopped")
    await expect(notice(page)).toContainText("The conversation may still be running. Press Stop there again.")
    // Longer than any toast that goes by itself.
    await page.waitForTimeout(6_000)
    await expect(notice(page)).toHaveCount(1)
  })
}

// The notice is made outside the pages, so what it opens must still find everything a page needs.
const fromNotice = async (page: Page, on: boolean) => {
  await open(page, { status: "busy", run: "screen" }, { on })
  await expect(run(page)).toBeVisible()
  await pushState(page, { ...computerState("stopped"), problem: "stop_shortcut" })
  await page
    .locator('[data-vxs="toast"], [data-component="toast-v2"]')
    .getByRole("button", { name: "Change shortcut" })
    .click()
}

test("every page of the new Settings opens after Change shortcut on the notice", async ({ page }) => {
  await fromNotice(page, true)
  await expect(settingsAtHands(page)).toBeVisible()
  const settings = page.locator("[data-vxs-settings='root']")
  for (const name of ["Keyboard shortcuts", "General", "Appearance"]) {
    await settings.getByRole("navigation").getByText(name, { exact: true }).click()
    await expect(settings.getByRole("heading", { level: 1, name, exact: true })).toBeVisible()
  }
})

test("with the switch off, every page of today's Settings opens after Change shortcut on the notice", async ({
  page,
}) => {
  await fromNotice(page, false)
  const settings = page.locator(".settings-v2")
  await expect(settings.getByRole("tab", { name: "Vector Hands", exact: true, selected: true })).toBeVisible()
  for (const name of ["Keyboard shortcuts", "General", "Usage & streak", "Providers & keys", "Default models"]) {
    const tab = settings.getByRole("tab", { name, exact: true })
    await tab.click()
    await expect(tab).toHaveAttribute("aria-selected", "true")
    await expect(settings.getByRole("tabpanel")).not.toBeEmpty()
  }
})

test("the check closes with Esc and its ×, and leaves the run paused", async ({ page }) => {
  await open(page, { status: "busy", run: "paused", computer: windowsRun })
  const dialog = setup(page, "Check mouse and keyboard")
  for (const leave of [
    () => page.keyboard.press("Escape"),
    () => dialog.getByRole("button", { name: "Close" }).click(),
  ]) {
    await requestSetup(page, "check-input")
    await expect(dialog).toBeVisible()
    await leave()
    await expect(dialog).toHaveCount(0)
  }
  expect((await calls(page)).filter((call) => call.method === "command")).toEqual([])
})

test("with the switch off, the check is today's dialog", async ({ page }) => {
  await open(page, { status: "busy", run: "paused", computer: windowsRun }, { on: false })
  await requestSetup(page, "check-input")
  await expect(page.locator('[data-component="computer-input-check"]')).toBeVisible()
  await expect(page.locator('[data-component="computer-input-check"] [data-vxs]')).toHaveCount(0)
})

test("with the switch off, today's dialog opens", async ({ page }) => {
  await open(page, {}, { on: false })
  await ask(page)
  await expect(page.locator('[data-component="computer-onboarding"]')).toBeVisible()
  await expect(page.locator('[data-vxs-screen="hands-setup"]')).toHaveCount(0)
})
