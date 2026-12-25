// The grouped "/" menu of the Signature composer (U43A): its groups, what typing does to them, and whose command wins a
// name. Fakes only (e2e/tools/signature-scenarios/commands.ts).
// Run: bunx playwright test e2e/signature/commands.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import { ZdrCopy } from "@vectordevai/core/zdr/copy"
import { pushInputSetup, type ComputerTestWindow } from "../utils/fake-computer"
import scenario, { hostedCalls } from "../tools/signature-scenarios/commands"
import { installScenario, type Scenario } from "../tools/signature-scenarios/base"
import { seedSignature, SETTINGS_KEY } from "./flag"

type Options = NonNullable<Parameters<typeof scenario>[0]>

async function open(
  page: Page,
  options: Options = {},
  seed: { on?: boolean; change?: (setup: Scenario) => Scenario } = {},
) {
  const setup = seed.change?.(scenario(options)) ?? scenario(options)
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: seed.on, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const editor = (page: Page) => page.locator('[data-component="prompt-input"]')
const menu = (page: Page) => page.getByRole("listbox", { name: "Commands" })
const row = (page: Page, trigger: string) =>
  menu(page)
    .getByRole("option")
    .filter({ has: page.getByText(`/${trigger}`, { exact: true }) })

async function type(page: Page, text: string) {
  await editor(page).click()
  await page.keyboard.type(text)
}

test("the menu groups the commands under their headings, and a command that cannot run is absent", async ({ page }) => {
  await open(page)
  await type(page, "/")
  await expect(menu(page).getByRole("group")).toHaveCount(3)
  await expect(menu(page).getByRole("group", { name: "Use a computer" }).getByRole("option")).toContainText([
    "/browser",
  ])
  const plan = menu(page).getByRole("group", { name: "Plan and review" })
  await expect(plan.getByRole("option").filter({ hasText: "/review" })).toContainText("Skill")
  await expect(menu(page).getByRole("group", { name: "This session" }).getByRole("option").first()).toContainText(
    "/compact",
  )
  // Nothing is reverted, so there is nothing to redo; the new shell has no /agent and no /workspace.
  for (const absent of ["redo", "agent", "workspace"]) await expect(row(page, absent)).toHaveCount(0)
  // The editor keeps the focus and names the selected row for a screen reader.
  const selected = menu(page).locator('[role="option"][aria-selected="true"]')
  await expect(selected).toHaveCount(1)
  expect(await editor(page).getAttribute("aria-activedescendant")).toBe(await selected.getAttribute("id"))
})

test("typing narrows the list, keeps the headings, and says when nothing matches", async ({ page }) => {
  await open(page)
  await type(page, "/open")
  // What was typed in full comes first, over a row whose words say "Open".
  await expect(menu(page).getByRole("option").first()).toContainText("/open")
  await expect(menu(page).getByRole("group", { name: "Use a computer" })).toContainText("/browser")
  await page.keyboard.type("zz")
  await expect(menu(page)).toHaveText("No commands match")
  await expect(box(page).getByRole("status").filter({ hasText: "No commands match" })).toHaveCount(1)
  expect(await editor(page).getAttribute("aria-activedescendant")).toBeNull()
  await page.keyboard.press("Escape")
  await expect(menu(page)).toHaveCount(0)
  await expect(editor(page)).toHaveText("/openzz")
})

test("the arrow keys go around and Enter picks", async ({ page }) => {
  await open(page)
  await type(page, "/fork")
  await expect(menu(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  const rows = menu(page).getByRole("option")
  await expect(rows.first()).toContainText("/browser")
  await page.keyboard.press("ArrowUp")
  await expect(rows.last()).toHaveAttribute("aria-selected", "true")
  await expect(rows.last()).toBeInViewport()
  await page.keyboard.press("ArrowDown")
  await expect(rows.first()).toHaveAttribute("aria-selected", "true")
  await page.keyboard.type("fork")
  await expect(rows.first()).toContainText("/fork")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toBeVisible()
  await expect(editor(page)).toHaveText("")
})

test("your own command takes the name and stands in Your commands", async ({ page }) => {
  await open(page, {
    yours: [
      { name: "browser", description: "Our browser checks", source: "command" },
      { name: "tickets", description: "Read a ticket", source: "mcp" },
    ],
  })
  await type(page, "/")
  const yours = menu(page).getByRole("group", { name: "Your commands" })
  await expect(yours.getByRole("option")).toHaveCount(2)
  await expect(yours).toContainText("Our browser checks")
  await expect(yours.getByRole("option").nth(1)).toContainText("MCP")
  await expect(row(page, "browser")).toHaveCount(1)
  await row(page, "browser").click()
  await expect(editor(page)).toHaveText("/browser ")
})

test("with the switch off, today's flat list is unchanged", async ({ page }) => {
  await open(page, {}, { on: false })
  await type(page, "/")
  const list = page.locator("[data-slash-id]")
  await expect(list.first()).toBeVisible()
  await expect(page.locator('[data-vxs-composer="popover"]')).toHaveCount(0)
  await expect(page.getByText("Use a computer", { exact: true })).toHaveCount(0)
  // Today's order: the engine's commands first, in the engine's own words.
  await expect(list.first()).toContainText("guided AGENTS.md setup")
})

for (const on of [true, false])
  test(`flag ${on ? "on" : "off"}: a letter typed at once after a command was picked stands behind it`, async ({
    page,
  }) => {
    await open(page, {}, { on })
    await type(page, "/init")
    const picked = page.locator('[data-slash-id="custom.init"]')
    await expect(picked).toBeVisible()
    // Before the next frame, as a quick hand or a busy computer does it.
    await picked.evaluate((element: HTMLElement) => {
      element.click()
      document.execCommand("insertText", false, "v")
    })
    await expect(editor(page)).toHaveText(/^\/init\sv$/)
  })

const pill = (page: Page) => editor(page).locator('[data-type="computer"]')
const box = (page: Page) => page.locator('[data-component="session-composer"]')
const ENGINE_READY = { available: true, protocol: Computer.PROTOCOL }
/** Set up, consented and on: what a send needs. */
const READY: Options["hands"] = {
  status: { available: true },
  prefs: { enabled: true, consentedAt: 1 },
  permissions: {
    rows: [
      { id: "screen", status: "granted", pane: "screen" },
      { id: "accessibility", status: "granted", pane: "accessibility" },
    ],
    canReset: false,
    adhoc: false,
    helperStart: "ok",
    vectorHoldsGrant: { screen: false, accessibility: false },
  },
}

/** Counts what the app sends to the model or runs in the engine from now on. */
function watchSends(page: Page) {
  const bodies: { parts?: { text?: string; metadata?: Record<string, unknown> }[]; agent?: string }[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/(prompt_async|command|shell|summarize)(\?|$)/.test(request.url()))
      bodies.push(request.postDataJSON())
  })
  return bodies
}
const words = (body: { parts?: { text?: string }[] } | undefined) => body?.parts?.[0]?.text

test("/hands: off, the pill and the words stay, setup opens and nothing is sent", async ({ page }) => {
  await open(page, { hands: {}, engineHands: ENGINE_READY })
  const sends = watchSends(page)
  await type(page, "/han")
  await expect(row(page, "hands")).toContainText("Off — set it up")
  await page.keyboard.press("Enter")
  await expect(pill(page)).toHaveCount(1)
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Not now" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(pill(page)).toHaveCount(1)

  await editor(page).press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await type(page, "/hands open Notes and add a line")
  await page.keyboard.press("Enter")
  await expect(dialog).toBeVisible()
  await dialog.getByRole("button", { name: "Not now" }).click()
  await expect(pill(page)).toHaveCount(1)
  await expect(editor(page)).toHaveText(`@${Hands.MENTION} open Notes and add a line`)
  expect(sends).toEqual([])
})

const WINDOWS: Options["hands"] = {
  ...READY,
  state: { backend: "local-windows" },
  status: { available: false, reason: "permissions" },
  inputSetup: { state: "needs-calibration", mouse: false, keyboard: false },
  permissions: {
    ...(READY!.permissions as Computer.PermissionsView),
    rows: [],
    windows: {
      captureBlocked: false,
      elevated: false,
      inputSetup: { state: "needs-calibration", mouse: false, keyboard: false },
    },
  },
}
/** The desktop's status says ready: only its permission view knows that another app has the Stop shortcut. */
const TAKEN: Options["hands"] = {
  ...READY,
  permissions: { ...(READY!.permissions as Computer.PermissionsView), stopShortcut: "taken" },
}
/** The "@" list looks for files too; none are found. */
const noFiles = (page: Page) =>
  page.route(/\/find\/file/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: "[]",
    }),
  )
/** The three ways to Hands from the box: the row or its words behind "/", and the "@" row. */
const WAYS = [
  { name: "the / row", text: "/hands", words: "", row: '[role="option"]:has-text("/hands")' },
  { name: "/hands with words", text: "/hands open Notes", words: " open Notes", row: "" },
  { name: "the @ row", text: `@${Hands.MENTION}`, words: "", row: '[data-computer-row="feature"]' },
]

for (const way of WAYS) {
  test(`${way.name}: a lost mouse and keyboard check opens that check alone`, async ({ page }) => {
    await open(page, { hands: WINDOWS, engineHands: ENGINE_READY })
    await noFiles(page)
    const sends = watchSends(page)
    await type(page, way.text)
    if (way.row) await page.locator(way.row).click()
    if (!way.row) await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog")).toContainText("Move your mouse, then tap Shift.")
    await expect(editor(page)).toHaveText(`@${Hands.MENTION}${way.words}`)
    expect(sends).toEqual([])
  })

  test(`${way.name}: a taken Stop shortcut opens its setting alone`, async ({ page }) => {
    await open(page, { hands: TAKEN, engineHands: ENGINE_READY })
    await noFiles(page)
    const sends = watchSends(page)
    await type(page, way.text)
    if (way.row) await page.locator(way.row).click()
    if (!way.row) await page.keyboard.press("Enter")
    const settings = page.locator('[data-vxs-settings="content"]')
    await expect(settings.getByRole("heading", { level: 1, name: Hands.NAME, exact: true })).toBeVisible()
    await expect(
      settings.getByText("Another app may be using the Stop shortcut. Choose another.").first(),
    ).toBeVisible()
    // The setting alone: none of the setup's questions.
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await page.keyboard.press("Escape")
    await expect(settings).toHaveCount(0)
    await expect(editor(page)).toHaveText(`@${Hands.MENTION}${way.words}`)
    expect(sends).toEqual([])
  })
}

/** Every permission check (or status read) waits; the returned function answers the oldest one that does. */
async function holdPermissions(page: Page, what: "permissions" | "status" = "permissions") {
  await page.waitForFunction(() => !!(window as ComputerTestWindow).__vectorE2E?.computerControl)
  await page.evaluate((what) => {
    const control = (window as ComputerTestWindow).__vectorE2E!.computerControl!
    const held: (() => void)[] = []
    Object.assign(window, { __heldPermissions: held })
    const hold =
      <T>(answer: () => Promise<T>) =>
      () =>
        new Promise<T>((resolve) => held.push(() => resolve(answer())))
    if (what === "permissions") control.permissions = hold(control.permissions)
    if (what === "status") control.status = hold(control.status)
  }, what)
  const waiting = () =>
    page.evaluate(() => (window as unknown as { __heldPermissions: unknown[] }).__heldPermissions.length)
  return {
    waiting,
    answer: () =>
      page.evaluate(() => (window as unknown as { __heldPermissions: (() => void)[] }).__heldPermissions.shift()!()),
  }
}

for (const typed of ["/hands", "/hands open Notes"])
  test(`${typed}: someone new gets the whole setup at once, before any permission check`, async ({ page }) => {
    await open(page, { hands: {}, engineHands: ENGINE_READY })
    const sends = watchSends(page)
    const permissions = await holdPermissions(page)
    await type(page, typed)
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog").getByRole("button", { name: "Not now" })).toBeVisible({ timeout: 3_000 })
    // The one read is the setup's own, once it is open.
    expect(await permissions.waiting()).toBeLessThanOrEqual(1)
    expect(sends).toEqual([])
  })

test("a slow answer to a pick opens nothing over what was opened meanwhile", async ({ page }) => {
  await open(page, { hands: TAKEN, engineHands: ENGINE_READY, cloud: {} })
  await noFiles(page)
  const permissions = await holdPermissions(page)
  const pick = async (count: number) => {
    await type(page, `@${Hands.MENTION}`)
    await page.locator('[data-computer-row="feature"]').click()
    await expect(pill(page)).toHaveCount(count)
    await expect.poll(permissions.waiting).toBe(1)
  }
  const settings = page.locator('[data-vxs-settings="content"]')
  // Another page of Settings.
  await pick(1)
  await page.keyboard.press("Meta+Comma")
  await expect(settings).toHaveAttribute("data-page", "general")
  await permissions.answer()
  await page.waitForTimeout(500)
  await expect(settings).toHaveAttribute("data-page", "general")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(settings).toHaveCount(0)

  // The search palette, with words in it.
  await pick(2)
  await page.keyboard.press("Meta+k")
  const palette = page.getByRole("dialog", { name: "Search" })
  await expect(palette.getByRole("combobox")).toBeFocused()
  await page.keyboard.type("slow tests")
  await permissions.answer()
  await page.waitForTimeout(500)
  await expect(page.getByRole("dialog")).toHaveCount(1)
  await expect(palette.getByRole("combobox")).toHaveValue("slow tests")
  await expect(settings).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(palette).toHaveCount(0)

  // A dialog, with words in it.
  await pick(3)
  await page.locator('[data-action="prompt-host"]').click()
  await page.getByRole("menuitem", { name: "Run a job on Cloud computer…" }).click()
  const job = page.getByRole("dialog").getByRole("textbox", { name: "What should Vector do?" })
  await job.fill("run the slow tests")
  await permissions.answer()
  await page.waitForTimeout(500)
  await expect(page.getByRole("dialog")).toHaveCount(1)
  await expect(job).toHaveValue("run the slow tests")
  await expect(settings).toHaveCount(0)
})

test("of two picks only the newest opens anything", async ({ page }) => {
  await open(page, { hands: TAKEN, engineHands: ENGINE_READY })
  await noFiles(page)
  const permissions = await holdPermissions(page)
  for (const count of [1, 2]) {
    await type(page, `@${Hands.MENTION}`)
    await page.locator('[data-computer-row="feature"]').click()
    await expect(pill(page)).toHaveCount(count)
    await expect.poll(permissions.waiting).toBe(count)
  }
  const settings = page.locator('[data-vxs-settings="content"]')
  await permissions.answer()
  await page.waitForTimeout(500)
  await expect(settings).toHaveCount(0)
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await permissions.answer()
  await expect(settings.getByRole("heading", { level: 1, name: Hands.NAME, exact: true })).toBeVisible()
})

test("a passed mouse and keyboard check says to send again only after a send", async ({ page }) => {
  await open(page, { hands: WINDOWS, engineHands: ENGINE_READY })
  const done = page.locator('[data-vxs="toast"]', { hasText: "Your mouse and keyboard work." })
  const pass = async () => {
    await expect(page.getByRole("dialog")).toContainText("Move your mouse, then tap Shift.")
    await pushInputSetup(page, { state: "ready", mouse: true, keyboard: true })
    await expect(done).toBeVisible()
  }
  await type(page, "/hands")
  await expect(row(page, "hands")).toBeVisible()
  await page.keyboard.press("Enter")
  await pass()
  await expect(done).not.toContainText("Send your message again.")
  await done.getByRole("button", { name: "Dismiss" }).click()
  await expect(done).toHaveCount(0)

  await pushInputSetup(page, { state: "needs-calibration", mouse: false, keyboard: false })
  await editor(page).press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await type(page, "/hands open Notes")
  await page.keyboard.press("Enter")
  await pass()
  await expect(done).toContainText("Send your message again.")
})

test("with the switch off, the @ row opens today's whole setup, whatever is missing", async ({ page }) => {
  await open(page, { hands: WINDOWS, engineHands: ENGINE_READY }, { on: false })
  await noFiles(page)
  await type(page, `@${Hands.MENTION}`)
  await page.locator('[data-computer-row="feature"]').click()
  await expect(page.getByRole("dialog").getByRole("button", { name: "Not now", exact: true })).toBeVisible()
  await expect(page.locator('[data-component="computer-input-check"]')).toHaveCount(0)
})

test("with the switch off, a late setup opens over nothing that was opened meanwhile", async ({ page }) => {
  await open(page, { hands: {}, engineHands: ENGINE_READY }, { on: false })
  await noFiles(page)
  await type(page, `@${Hands.MENTION}`)
  await expect(page.locator('[data-computer-row="feature"]')).toContainText("Off — set it up")
  const status = await holdPermissions(page, "status")
  await page.locator('[data-computer-row="feature"]').click()
  await expect(pill(page)).toHaveCount(1)
  await expect.poll(status.waiting).toBe(1)
  await page.keyboard.press("Meta+Comma")
  const dialog = page.getByRole("dialog")
  await expect(dialog).toBeVisible()
  const before = await dialog.innerText()
  await status.answer()
  await page.waitForTimeout(500)
  await expect(dialog).toHaveCount(1)
  expect(await dialog.innerText()).toBe(before)
  await expect(page.locator('[data-component="computer-onboarding"]')).toHaveCount(0)
})

test("/hands with words sends them behind one pill once Hands is ready; alone it only adds the pill", async ({
  page,
}) => {
  await open(page, { hands: READY, engineHands: ENGINE_READY })
  const sends = watchSends(page)
  await type(page, "/hands")
  await expect(row(page, "hands")).not.toContainText("Off")
  await page.keyboard.press("Enter")
  await expect(pill(page)).toHaveCount(1)
  await expect(page.getByRole("dialog")).toHaveCount(0)
  expect(sends).toEqual([])
  // The caret stands after the pill.
  await page.keyboard.type("open Notes")
  await expect(editor(page)).toHaveText(`@${Hands.MENTION} open Notes`)

  await editor(page).press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await type(page, "/hands open Xcode")
  await page.keyboard.press("Enter")
  await expect.poll(() => sends.length).toBe(1)
  expect(words(sends[0])).toBe(`@${Hands.MENTION} open Xcode`)
  await expect(editor(page)).toHaveText("")
})

test("opening another session during the Hands check sends nothing and opens no setup there", async ({ page }) => {
  await open(page, { hands: READY, engineHands: ENGINE_READY })
  const sends = watchSends(page)
  // The permission check waits until the test lets it answer.
  await page.waitForFunction(() => !!(window as ComputerTestWindow).__vectorE2E?.computerControl)
  await page.evaluate(() => {
    const control = (window as ComputerTestWindow).__vectorE2E!.computerControl!
    const answer = control.permissions
    const gate = Promise.withResolvers<void>()
    const held = Object.assign(window, { __letHandsAnswer: gate.resolve, __handsAsked: false })
    control.permissions = async (...input) => {
      held.__handsAsked = true
      await gate.promise
      return answer(...input)
    }
  })
  await type(page, "/hands open Notes")
  await page.keyboard.press("Enter")
  await page.waitForFunction(() => (window as Window & { __handsAsked?: boolean }).__handsAsked)
  const before = page.url()
  await page.locator('[data-component="vxs-tree-row"]:not([aria-current])').first().click()
  await expect.poll(() => page.url()).not.toBe(before)
  await page.evaluate(() => (window as Window & { __letHandsAnswer?: () => void }).__letHandsAnswer?.())
  await page.waitForTimeout(1000)
  expect(sends).toEqual([])
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(editor(page)).toHaveText("")
  // The words wait where they were written.
  await page.goBack()
  await expect(editor(page)).toHaveText(`@${Hands.MENTION} open Notes`)
})

test("words typed before the page is drawn again stand behind the pill, not in front of it", async ({ page }) => {
  await open(page, { hands: READY, engineHands: ENGINE_READY })
  await type(page, "/hands")
  // A busy window: the next frame comes late, and the first words before it.
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (run) => window.setTimeout(() => frame(run), 300)
  })
  await page.keyboard.press("Enter")
  await expect(pill(page)).toHaveCount(1)
  await page.keyboard.type("open Notes")
  await expect(editor(page)).toHaveText(`@${Hands.MENTION} open Notes`)
  await page.waitForTimeout(700)
  await page.keyboard.type(" now")
  await expect(editor(page)).toHaveText(`@${Hands.MENTION} open Notes now`)
})

test("the pill's × takes it out with its space, and what is typed next goes where it stood", async ({ page }) => {
  await open(page, { hands: READY, engineHands: ENGINE_READY })
  const sends = watchSends(page)
  await type(page, "/hands")
  await page.keyboard.press("Enter")
  await page.keyboard.type("open Notes")
  await expect(editor(page)).toHaveText(`@${Hands.MENTION} open Notes`)
  await expect(pill(page)).toHaveCSS("height", "20px")
  await pill(page)
    .getByRole("button", { name: `Remove ${Hands.MENTION}` })
    .click()
  await expect(pill(page)).toHaveCount(0)
  await expect(editor(page)).toHaveText("open Notes")
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type("please ")
  await page.keyboard.press("Enter")
  await expect.poll(() => sends.length).toBe(1)
  expect(words(sends[0])).toBe("please open Notes")
})

test("in Quick mode the message with the pill goes out in Normal and says so; the next one is Quick again", async ({
  page,
}) => {
  await open(page, { hands: READY, engineHands: ENGINE_READY })
  const sends = watchSends(page)
  const speed = page.locator('[data-action="prompt-execution-mode"]')
  await speed.click()
  await page.getByRole("menuitemradio", { name: /^Quick/ }).click()
  await expect(speed).toHaveAttribute("data-mode", "quick")
  await type(page, "/hands open Notes")
  await page.keyboard.press("Enter")
  await expect(page.getByText(`${Hands.NAME} doesn’t work in Quick mode, so this message uses Normal.`)).toBeVisible()
  await expect.poll(() => sends.length).toBe(1)
  expect(words(sends[0])).toBe(`@${Hands.MENTION} open Notes`)
  expect(sends[0]?.agent).not.toBe("quick")
  await expect(speed).toHaveAttribute("data-mode", "quick")
  await expect(editor(page)).toHaveText("")
  await type(page, "what is a monad")
  await page.keyboard.press("Enter")
  await expect.poll(() => sends.length).toBe(2)
  expect(sends[1]?.agent).toBe("quick")
})

test("in Plan mode the message goes and says that Vector can only look", async ({ page }) => {
  await open(page, { hands: READY, engineHands: ENGINE_READY })
  const sends = watchSends(page)
  await type(page, "/plan")
  await page.keyboard.press("Enter")
  await type(page, "/hands open Notes")
  await page.keyboard.press("Enter")
  await expect(
    page.getByText("In Plan mode Vector can look at your apps, but not change anything in them."),
  ).toBeVisible()
  await expect.poll(() => sends.length).toBe(1)
  expect(sends[0]?.agent).toBe("plan")
})

test("an engine that has no Hands says so at the right, and picking the row adds nothing", async ({ page }) => {
  await open(page, { hands: READY, engineHands: { available: false, reason: "policy" } })
  await type(page, "/hands")
  await expect(row(page, "hands")).toContainText(`Your company turned off ${Hands.NAME}.`)
  await expect(row(page, "hands")).toHaveAttribute("aria-disabled", "true")
  await page.keyboard.press("Enter")
  await expect(pill(page)).toHaveCount(0)
  await expect(editor(page)).toHaveText("/hands")
})

/** Someone new, in a conversation whose engine never runs Hands: setting it up here would change nothing. */
const ELSEWHERE = [
  { reason: "policy", sentence: `Your company turned off ${Hands.NAME}.` },
  { reason: "no_desktop_bridge", sentence: `${Hands.NAME} is not available on this engine` },
]
for (const engine of ELSEWHERE)
  for (const way of WAYS)
    test(`${way.name}: no setup for an engine that says ${engine.reason}`, async ({ page }) => {
      await open(page, { hands: {}, engineHands: { available: false, reason: engine.reason } })
      await noFiles(page)
      const sends = watchSends(page)
      await type(page, way.text)
      if (way.row) await expect(page.locator(way.row)).toContainText(engine.sentence)
      await page.keyboard.press("Enter")
      await expect(page.locator('[data-vxs="toast"]')).toContainText(engine.sentence)
      await page.waitForTimeout(500)
      await expect(page.getByRole("dialog")).toHaveCount(0)
      await expect(editor(page)).toContainText(way.words.trim())
      expect(sends).toEqual([])
    })

test("with the switch off, the @ row opens no setup for an engine that never runs Hands either", async ({ page }) => {
  await open(page, { hands: {}, engineHands: { available: false, reason: "policy" } }, { on: false })
  await noFiles(page)
  await type(page, `@${Hands.MENTION}`)
  await page.locator('[data-computer-row="feature"]').click()
  await expect(page.getByText(`Your company turned off ${Hands.NAME}.`)).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.getByRole("dialog")).toHaveCount(0)
})

for (const reason of ["helper_missing", "bridge_unavailable"])
  test(`setup still opens for what it can repair: the engine says ${reason}`, async ({ page }) => {
    await open(page, {
      hands: { status: { available: false, reason: "helper_missing" } },
      engineHands: { available: false, reason },
    })
    await type(page, "/hands")
    await expect(row(page, "hands")).toContainText("Off — set it up")
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog")).toBeVisible()
    await expect(pill(page)).toHaveCount(1)
  })

test("⌘K says what stops Hands, and adds no pill", async ({ page }) => {
  const sentence = `Your company turned off ${Hands.NAME}.`
  for (const [hands, engineHands] of [
    [{ ...READY, policy: { enabled: false } }, ENGINE_READY],
    [READY, { available: false, reason: "policy" }],
  ] as const) {
    await open(page, { hands, engineHands })
    await page.keyboard.press("Meta+k")
    await expect(page.getByRole("dialog", { name: "Search" }).getByRole("combobox")).toBeFocused()
    await page.keyboard.type("let vector use")
    await expect(page.getByRole("dialog", { name: "Search" }).getByRole("option").first()).toContainText(
      "Let Vector use your computer",
    )
    await page.keyboard.press("Enter")
    await expect(page.locator('[data-vxs="toast"]')).toContainText(sentence)
    await expect(pill(page)).toHaveCount(0)
    await expect(page.getByRole("dialog")).toHaveCount(0)
  }
})

test("a command from ⌘K makes a box that waits for a terminal command a message box", async ({ page }) => {
  await open(page, { hands: READY, engineHands: ENGINE_READY })
  const sends = watchSends(page)
  const pick = async (words: string, name: string) => {
    await page.keyboard.press("Meta+k")
    const palette = page.getByRole("dialog", { name: "Search" })
    await expect(palette.getByRole("combobox")).toBeFocused()
    await page.keyboard.type(words)
    await expect(palette.getByRole("option").first()).toContainText(name)
    await page.keyboard.press("Enter")
    await expect(palette).toHaveCount(0)
  }
  const terminal = editor(page).and(page.locator('[aria-placeholder^="Run a terminal command"]'))
  await type(page, "!git status")
  await expect(terminal).toHaveText("git status")
  await pick("let vector use", "Let Vector use your computer")
  await expect(pill(page)).toHaveCount(1)
  await expect(editor(page)).toContainText("git status")
  await expect(terminal).toHaveCount(0)
  expect(sends).toEqual([])
})

test("a guest is told at @Hands too that only the owner can let Vector use the computer", async ({ page }) => {
  await open(page, { hands: READY, engineHands: ENGINE_READY })
  await noFiles(page)
  await page.route(/\/local(?:\?|$)/, (route) =>
    route.fulfill({ status: 403, headers: { "access-control-allow-origin": "*" }, body: "{}" }),
  )
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await type(page, `@${Hands.MENTION}`)
  const sentence = "Only the owner of this computer can let Vector use it."
  await expect(page.locator('[data-computer-row="feature"]')).toContainText(sentence)
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-vxs="toast"]')).toContainText(sentence)
  await expect(pill(page)).toHaveCount(0)
})

test("a state that arrives late leaves the row the user moved to selected, and reopening starts at the top", async ({
  page,
}) => {
  await open(page, { hands: READY, engineHands: { available: false, reason: "policy" } })
  const gate = Promise.withResolvers<void>()
  await page.route(/\/experimental\/capabilities/, async (route) => {
    await gate.promise
    return route.fallback()
  })
  await type(page, "/")
  const selected = menu(page).locator('[role="option"][aria-selected="true"]')
  await expect(selected).toContainText("/hands")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("ArrowDown")
  await expect(selected).toContainText("/plan")
  gate.resolve()
  await expect(row(page, "hands")).toContainText("Your company turned off")
  await expect(selected).toContainText("/plan")

  await page.keyboard.press("Escape")
  await page.keyboard.press("Backspace")
  await page.keyboard.type("/")
  await expect(selected).toContainText("/hands")
})

test("a revoked permission opens setup when the words are sent, and keeps them", async ({ page }) => {
  await open(page, {
    hands: {
      ...READY,
      permissions: {
        rows: [
          { id: "screen", status: "granted", pane: "screen" },
          { id: "accessibility", status: "denied", pane: "accessibility" },
        ],
        canReset: false,
        adhoc: false,
        helperStart: "ok",
        vectorHoldsGrant: { screen: false, accessibility: false },
      },
    },
    engineHands: ENGINE_READY,
  })
  const sends = watchSends(page)
  await type(page, "/hands open Notes")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toBeVisible()
  await expect(editor(page)).toHaveText(`@${Hands.MENTION} open Notes`)
  expect(sends).toEqual([])
})

test("/plan with words sends them in Plan mode; alone it only turns the mode on", async ({ page }) => {
  await open(page)
  const sends = watchSends(page)
  const mode = page.locator('[data-component="vxs-chip-row"] [data-action="prompt-mode"]')
  await type(page, "/plan")
  await page.keyboard.press("Enter")
  await expect(mode).toHaveAccessibleName("Mode: Plan")
  await expect(editor(page)).toHaveText("")
  expect(sends).toEqual([])
  await type(page, "/plan add dark mode")
  await page.keyboard.press("Enter")
  await expect.poll(() => sends.length).toBe(1)
  expect(words(sends[0])).toBe("add dark mode")
  expect(sends[0]?.agent).toBe("plan")
  await expect(mode).toHaveAccessibleName("Mode: Plan")
})

test("a row clicked with only the slash typed does its work and leaves no slash behind", async ({ page }) => {
  await open(page, { hands: READY, engineHands: ENGINE_READY })
  await type(page, "/")
  await row(page, "plan").click()
  await expect(page.locator('[data-chip="mode"]')).toHaveAccessibleName("Mode: Plan")
  await expect(editor(page)).toHaveText("")
  await type(page, "/")
  await row(page, "browser").click()
  await expect(page.locator('[data-vxs-part="panel-body"][data-pane="preview"]')).toBeVisible()
  await expect(editor(page)).toHaveText("")
  await type(page, "/")
  await row(page, "hands").click()
  await expect(pill(page)).toHaveCount(1)
  await expect(editor(page)).toHaveText(`@${Hands.MENTION}`)
})

test("/browser with words opens the pane, then sends them", async ({ page }) => {
  await open(page)
  const sends = watchSends(page)
  await type(page, "/browser check the login page")
  await page.keyboard.press("Enter")
  await expect.poll(() => sends.length).toBe(1)
  expect(words(sends[0])).toBe("check the login page")
  await expect(page.locator('[data-vxs-part="panel-body"][data-pane="preview"]')).toBeVisible()
})

test("a command that takes no words, or is not here, sends nothing and keeps the draft", async ({ page }) => {
  await open(page)
  const sends = watchSends(page)
  for (const [typed, says] of [
    ["/compact now", "/compact doesn’t take extra words."],
    ["/hands run it", `${Hands.NAME} works in the Vector desktop app on macOS and Windows`],
    ["/cloud run it", "/cloud isn’t available here."],
  ]) {
    await type(page, typed)
    await page.keyboard.press("Enter")
    await expect(page.getByText(says)).toBeVisible()
    await expect(editor(page)).toHaveText(typed)
    await editor(page).press("ControlOrMeta+a")
    await page.keyboard.press("Backspace")
  }
  expect(sends).toEqual([])
  // A path is not a command.
  await type(page, "/usr/bin is on my path")
  await page.keyboard.press("Enter")
  await expect.poll(() => sends.length).toBe(1)
  expect(words(sends[0])).toBe("/usr/bin is on my path")
})

test("/cloud fills the job box, and the draft goes only once the job has started", async ({ page }) => {
  await open(page, { cloud: {} })
  const sends = watchSends(page)
  await type(page, "/cloud run the slow tests")
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByRole("textbox", { name: "What should Vector do?" })).toHaveValue("run the slow tests")
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(editor(page)).toHaveText("/cloud run the slow tests")
  await box(page).getByRole("button", { name: "Send" }).click()
  await dialog.getByRole("button", { name: "Start", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(editor(page)).toHaveText("")
  expect((await hostedCalls(page)).filter((call) => call.kind === "start").map((call) => call.prompt)).toEqual([
    "run the slow tests",
  ])
  expect(sends).toEqual([])
})

test("/cloud in another chat does not wait for the first chat's check", async ({ page }) => {
  const read = Promise.withResolvers<void>()
  await open(page, { cloud: {}, zeroDataRetention: () => read.promise.then(() => RETENTION_OFF) })
  const first = new URL(page.url()).pathname
  const go = (path: string) =>
    page.evaluate((path) => {
      history.pushState({}, "", path)
      dispatchEvent(new PopStateEvent("popstate"))
    }, path)
  // Both chats have been open, so the message box stays the same one from here on.
  await editor(page).fill("the first chat")
  await go(first.replace(/[^/]+$/, "ses_packaging"))
  await expect(editor(page)).toHaveText("")
  await go(first)
  await expect(editor(page)).toHaveText("the first chat")
  await editor(page).fill("/cloud run the slow tests")
  await page.keyboard.press("Enter")
  await expect(page.getByText("Checking zero data retention…")).toBeVisible()
  await go(first.replace(/[^/]+$/, "ses_packaging"))
  await expect(editor(page)).toHaveText("")
  await editor(page).fill("/cloud write the docs")
  await page.keyboard.press("Enter")
  read.resolve()
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "What should Vector do?" })).toHaveValue(
    "write the docs",
  )
})

test("zero data retention keeps /cloud closed, empty or with words, also with the web let in", async ({ page }) => {
  const status = { enabled: true, web: false, attested: [], forced: false, locked: false, held: [], problems: [] }
  const more = { unreadable: [], legacy: [], review: { privacy: "standard", attested: [] }, models: [] }
  const answer = { web: false }
  await open(page, { cloud: {}, zeroDataRetention: () => ({ ...status, ...more, ...answer }) })
  const refused = page.getByText(/so nothing goes to your cloud computer/)
  // One notice shows at a time, so each is closed before the next press is judged.
  const close = async () => {
    await page.locator('[data-vxs="toast"]').getByRole("button", { name: "Dismiss" }).click()
    await expect(refused).toHaveCount(0)
  }
  for (const typed of ["/cloud", "/cloud run the slow tests"]) {
    await type(page, typed)
    await page.keyboard.press("Enter")
    await expect(refused).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await close()
    await editor(page).press("ControlOrMeta+a")
    await page.keyboard.press("Backspace")
  }
  await page.locator('[data-action="prompt-host"]').click()
  // The menu's row says it, and so does a press on the job below it.
  await expect(refused).toHaveCount(1)
  await page.getByRole("menuitem", { name: "Run a job on Cloud computer…" }).click()
  await expect(page.getByRole("menuitem")).toHaveCount(0)
  await expect(refused).toHaveCount(1)
  await expect(page.getByRole("dialog")).toHaveCount(0)
  answer.web = true
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await type(page, "/cloud run the slow tests")
  await page.keyboard.press("Enter")
  await expect(page.getByText(/so nothing goes to your cloud computer/).last()).toBeVisible()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(editor(page)).toHaveText("/cloud run the slow tests")
  expect((await hostedCalls(page)).filter((call) => call.prompt)).toEqual([])
})

test("with the switch off, zero data retention keeps the cloud computer's button closed too", async ({ page }) => {
  const status = { enabled: true, web: false, attested: [], forced: false, locked: false, held: [], problems: [] }
  const more = { unreadable: [], legacy: [], review: { privacy: "standard", attested: [] }, models: [] }
  const answer = { web: false }
  await open(page, { cloud: {}, zeroDataRetention: () => ({ ...status, ...more, ...answer }) }, { on: false })
  const button = page.locator('[data-action="prompt-hosted"]')
  for (const web of [false, true]) {
    answer.web = web
    await page.reload()
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    // It says why before it is pressed, and a press asks the engine again.
    await expect(button).toHaveAttribute("title", ZdrCopy.outside("cloud-computer", "on"))
    await button.click()
    await expect(page.getByText(/so nothing goes to your cloud computer/)).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
  }
})

const RETENTION_OFF = {
  ...{ enabled: false, web: false, attested: [], forced: false, locked: false, held: [], problems: [] },
  ...{ unreadable: [], legacy: [], review: { privacy: "standard", attested: [] }, models: [] },
}

for (const on of [true, false]) {
  const design = on ? "in the new design" : "with the switch off"
  const ask = async (page: Page) => {
    if (!on) return page.locator('[data-action="prompt-hosted"]').click()
    await type(page, "/cloud")
    await page.keyboard.press("Enter")
  }
  const start = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Start", exact: true })

  test(`${design}, the cloud computer waits until zero data retention is read`, async ({ page }) => {
    const read = Promise.withResolvers<void>()
    await open(page, { cloud: {}, zeroDataRetention: () => read.promise.then(() => RETENTION_OFF) }, { on })
    await ask(page)
    await expect(page.getByText("Checking zero data retention…")).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    read.resolve()
    await expect(start(page)).toBeVisible()
    await expect(page.getByText("Checking zero data retention…")).toHaveCount(0)
  })

  test(`${design}, a zero data retention that cannot be read keeps the cloud computer closed`, async ({ page }) => {
    const engine = { fails: true }
    await open(page, { cloud: {}, zeroDataRetention: () => (engine.fails ? undefined : RETENTION_OFF) }, { on })
    await ask(page)
    await expect(page.getByText(/could not read zero data retention/)).toBeVisible()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    engine.fails = false
    await page.getByRole("button", { name: "Try again" }).click()
    await expect(start(page)).toBeVisible()
  })

  test(`${design}, Start sends nothing once zero data retention cannot be read`, async ({ page }) => {
    const engine = { fails: false, reloaded: false }
    await open(
      page,
      { cloud: {}, zeroDataRetention: () => (engine.fails ? undefined : RETENTION_OFF) },
      {
        on,
        change: (setup) => ({
          ...setup,
          mock: {
            ...setup.mock,
            eventRetry: 200,
            events: () => (engine.reloaded ? [{ payload: { type: "global.disposed", properties: {} } }] : []),
          },
        }),
      },
    )
    await ask(page)
    await page.getByRole("dialog").getByRole("textbox", { name: "What should Vector do?" }).fill("run the slow tests")
    const failed = page.waitForEvent("requestfailed", (request) => /\/zdr(?:\?|$)/.test(request.url()))
    engine.fails = true
    engine.reloaded = true
    await failed
    await start(page).click()
    await expect(page.getByText(/could not read zero data retention/).first()).toBeVisible()
    expect((await hostedCalls(page)).filter((call) => call.kind === "start")).toEqual([])
    engine.reloaded = false
    engine.fails = false
    await page.getByRole("button", { name: "Try again" }).last().click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect((await hostedCalls(page)).filter((call) => call.kind === "start").map((call) => call.prompt)).toEqual([
      "run the slow tests",
    ])
  })
}

// With the switch off, today's dialog cannot start a job any more once the message box is gone.
for (const enabled of [false, true])
  test(`a question over the message box leaves Start its answer: retention ${enabled ? "on" : "off"}`, async ({
    page,
  }) => {
    const engine = { fails: false, enabled: false, asked: false, reloaded: false }
    await open(
      page,
      {
        cloud: {},
        zeroDataRetention: () => (engine.fails ? undefined : { ...RETENTION_OFF, enabled: engine.enabled }),
      },
      {
        change: (setup) => {
          const question = {
            id: "que_place",
            sessionID: setup.sessionID,
            questions: [
              { header: "Order", question: "Which one first?", options: [{ label: "The first", description: "" }] },
            ],
          }
          return {
            ...setup,
            mock: {
              ...setup.mock,
              eventRetry: 200,
              questions: () => (engine.asked ? [question] : []),
              events: () => {
                if (engine.reloaded) return [{ payload: { type: "global.disposed", properties: {} } }]
                if (!engine.asked) return []
                return [{ directory: setup.directory, payload: { type: "question.asked", properties: question } }]
              },
            },
          }
        },
      },
    )
    await type(page, "/cloud")
    await page.keyboard.press("Enter")
    await page.getByRole("dialog").getByRole("textbox", { name: "What should Vector do?" }).fill("run the slow tests")
    engine.asked = true
    await expect(page.locator('[data-slot="question-text"]')).toHaveText("Which one first?")
    // The message box stays, under the question.
    await expect(editor(page)).toHaveCount(1)
    const start = page.getByRole("dialog").getByRole("button", { name: "Start", exact: true })
    const sent = async () =>
      (await hostedCalls(page)).filter((call) => call.kind === "start").map((call) => call.prompt)
    // The engine says that its settings changed, and then cannot say what they are.
    engine.fails = true
    const read = page.waitForRequest(/\/zdr(?:\?|$)/)
    engine.reloaded = true
    await read
    engine.reloaded = false
    await start.click()
    await expect(page.getByText(/could not read zero data retention/).first()).toBeVisible()
    expect(await sent()).toEqual([])
    // One notice shows at a time: the next answer comes once this one is closed.
    await page.locator('[data-vxs="toast"]').getByRole("button", { name: "Dismiss" }).click()
    await expect(page.getByText(/could not read zero data retention/)).toHaveCount(0)
    engine.fails = false
    engine.enabled = enabled
    await start.click()
    if (enabled) {
      await expect(page.getByText("Zero data retention is on, so nothing goes to your cloud computer.")).toBeVisible()
      await expect(page.getByRole("dialog")).toBeVisible()
      expect(await sent()).toEqual([])
      return
    }
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(await sent()).toEqual(["run the slow tests"])
  })

test("a question that comes while Start asks about zero data retention does not cost the answer", async ({ page }) => {
  const engine: { step: "open" | "reload" | "asked"; held?: Promise<void> } = { step: "open" }
  await open(
    page,
    { cloud: {}, zeroDataRetention: async () => (await engine.held, RETENTION_OFF) },
    {
      change: (setup) => {
        const question = {
          id: "que_place",
          sessionID: setup.sessionID,
          questions: [
            { header: "Order", question: "Which one first?", options: [{ label: "The first", description: "" }] },
          ],
        }
        return {
          ...setup,
          mock: {
            ...setup.mock,
            eventRetry: 200,
            questions: () => (engine.step === "asked" ? [question] : []),
            events: () => {
              if (engine.step === "reload") return [{ payload: { type: "global.disposed", properties: {} } }]
              if (engine.step === "asked")
                return [{ directory: setup.directory, payload: { type: "question.asked", properties: question } }]
              return []
            },
          },
        }
      },
    },
  )
  await type(page, "/cloud")
  await page.keyboard.press("Enter")
  await page.getByRole("dialog").getByRole("textbox", { name: "What should Vector do?" }).fill("run the slow tests")
  const read = Promise.withResolvers<void>()
  engine.held = read.promise
  const asked = page.waitForRequest(/\/zdr(?:\?|$)/)
  engine.step = "reload"
  await asked
  engine.step = "asked"
  await page.getByRole("dialog").getByRole("button", { name: "Start", exact: true }).click()
  await expect(page.getByText("Checking zero data retention…").first()).toBeVisible()
  await expect(page.locator('[data-slot="question-text"]')).toHaveText("Which one first?")
  await expect(editor(page)).toHaveCount(1)
  read.resolve()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(page.getByText(/could not read zero data retention/)).toHaveCount(0)
  expect((await hostedCalls(page)).filter((call) => call.kind === "start").map((call) => call.prompt)).toEqual([
    "run the slow tests",
  ])
})

test("a draft longer than a cloud job can hold stays after Start", async ({ page }) => {
  await open(page, { cloud: {} })
  await editor(page).click()
  await page.keyboard.insertText(`/cloud ${"x".repeat(33_000)}`)
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: "Start", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText("The job got only the start of your message.")).toBeVisible()
  await expect(editor(page)).toContainText("/cloud xxx")
})

test("a refused cloud job keeps the box and the draft", async ({ page }) => {
  await open(page, { cloud: { refuse: true } })
  await type(page, "/cloud run the slow tests")
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: "Start", exact: true }).click()
  await expect(dialog.getByRole("alert")).toBeVisible()
  await expect(editor(page)).toHaveText("/cloud run the slow tests")
})

test("typing also finds the other ⌘K commands, under More commands, and picking one runs it", async ({ page }) => {
  await open(page)
  await type(page, "/")
  await expect(menu(page).getByRole("group", { name: "More commands" })).toHaveCount(0)
  await page.keyboard.type("sidebar")
  const more = menu(page).getByRole("group", { name: "More commands" })
  await expect(menu(page).getByRole("group").last()).toHaveAccessibleName("More commands")
  await expect(page.locator("[data-vxs-sidebar]").first()).toBeVisible()
  await more.getByRole("option", { name: /Toggle sidebar/ }).click()
  await expect(page.getByRole("button", { name: "Show sidebar" }).first()).toBeVisible()
  await expect(editor(page)).toHaveText("")
  // Typed out as it reads, it runs too.
  const sends = watchSends(page)
  await type(page, "/Toggle sidebar")
  await page.keyboard.press("Enter")
  await expect(page.locator("[data-vxs-sidebar]").first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Show sidebar" })).toHaveCount(0)
  await expect(editor(page)).toHaveText("")
  expect(sends).toEqual([])
})

test("⌥⌘2 opens Browser with the character a Mac types for it", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }))
  await open(page)
  await expect(page.locator('[data-pane="preview"]')).toHaveCount(0)
  await page.evaluate(() =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "™", code: "Digit2", metaKey: true, altKey: true, bubbles: true }),
    ),
  )
  await expect(page.locator('[data-vxs-part="panel-body"][data-pane="preview"]')).toBeVisible()
})

test("⌥↑ and ⌥↓ are text keys in a message with text, and go to another session from an empty one", async ({
  page,
}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }))
  // The keys as they come in, before the page hears them: one it takes goes no further. Read afterwards, each says
  // whether the page kept it from the text field it was pressed in.
  await page.addInitScript(() => {
    const arrows: KeyboardEvent[] = []
    window.addEventListener("keydown", (event) => event.key.startsWith("Arrow") && arrows.push(event), true)
    Object.assign(window, { arrows })
  })
  await open(page)
  const session = () => page.evaluate(() => /session\/([^/?]+)/.exec(location.pathname)?.[1])
  const start = await session()
  const taken = () =>
    page.evaluate(() =>
      (window as unknown as { arrows: KeyboardEvent[] }).arrows.splice(0).map((event) => event.defaultPrevented),
    )
  await type(page, "First paragraph")
  await page.keyboard.press("Shift+Enter")
  await page.keyboard.type("Second paragraph")
  for (const key of ["Alt+ArrowUp", "Alt+ArrowDown", "Alt+Shift+ArrowUp", "Alt+Shift+ArrowDown"])
    await page.keyboard.press(key)
  expect(await taken()).toEqual([false, false, false, false])
  expect(await session()).toBe(start)
  await expect(editor(page)).toContainText("First paragraph")

  await editor(page).press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await expect(editor(page)).toHaveText("")
  await page.keyboard.press("Alt+ArrowDown")
  await expect.poll(session).not.toBe(start)
  expect(await taken()).toEqual([true])
})

test("Settings › Keyboard shortcuts sees a clash by the key pressed, and a free one works at once", async ({
  page,
}) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }))
  await open(page)
  const sidebar = page.locator("[data-vxs-sidebar]")
  await expect(sidebar).toBeVisible()
  const session = page.url()
  await page.keyboard.press("Meta+Comma")
  const settings = page.locator('[data-vxs-settings="root"]')
  await settings
    .getByRole("navigation", { name: "Settings pages" })
    .getByRole("button", { name: "Keyboard shortcuts", exact: true })
    .click()
  await expect(page).toHaveURL(/\/place\/settings\/shortcuts$/)
  await expect(page.getByRole("dialog")).toHaveCount(0)
  const record = settings.locator('[data-keybind-id="sidebar.toggle"]')
  const conflict = settings.getByRole("alert")
  const saved = (id: string) =>
    page.evaluate(([key, id]) => JSON.parse(localStorage.getItem(key!) ?? "{}").keybinds?.[id!], [SETTINGS_KEY, id])
  await expect(record).toHaveText("⌘B")
  await record.click()
  // Option makes this key a "™"; Browser holds it as the 2.
  await page.evaluate(() =>
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "™", code: "Digit2", metaKey: true, altKey: true, bubbles: true }),
    ),
  )
  await expect(conflict).toContainText("Shortcut already in use")
  await expect(conflict).toContainText("⌥⌘2 is already assigned to Browser.")
  await expect(record).toHaveText("Press keys")
  expect(await saved("sidebar.toggle")).toBeUndefined()
  // Refused, it still records. Shift makes this key a "&"; it is shown as the 7.
  await page.keyboard.press("Control+Shift+Digit7")
  await expect(record).toHaveText("⌃⇧7")
  await expect(conflict).toHaveCount(0)
  await expect.poll(() => saved("sidebar.toggle")).toBe("ctrl+shift+7,ctrl+shift+&")

  // The same key for another command is a clash with the one just saved.
  const terminal = settings.locator('[data-keybind-id="terminal.toggle"]')
  const before = await terminal.innerText()
  await terminal.click()
  await page.keyboard.press("Control+Shift+Digit7")
  await expect(conflict).toContainText("⌃⇧7 is already assigned to Toggle sidebar.")
  await terminal.click()
  await expect(conflict).toHaveCount(0)
  await expect(terminal).toHaveText(before)
  expect(await saved("terminal.toggle")).toBeUndefined()

  await settings.getByRole("button", { name: "Back to Vector", exact: true }).click()
  await expect(settings).toHaveCount(0)
  await expect(page).toHaveURL(session)
  await expect(sidebar).toBeVisible()
  await page.keyboard.press("Control+Shift+Digit7")
  await expect(page.getByRole("button", { name: "Show sidebar" }).first()).toBeVisible()
  await expect(sidebar).toHaveCount(0)
})

test("turned off again, today's Shortcuts lists none of the shell's commands", async ({ page, browser }) => {
  const shortcuts = async (page: Page) => {
    const settings = page.locator(".settings-v2-workspace")
    await expect(async () => {
      await page.keyboard.press("Meta+Comma")
      await expect(settings).toBeVisible({ timeout: 1_000 })
    }).toPass()
    await settings.getByRole("tab", { name: "Keyboard shortcuts", exact: true }).click()
    await expect(settings.getByText("Hide Vector sidebar", { exact: true })).toBeVisible()
    return page
      .locator("[data-keybind-id]")
      .evaluateAll((rows) =>
        rows.map((row) => `${row.getAttribute("data-keybind-id")}: ${row.parentElement?.textContent}`).sort(),
      )
  }
  // What today's app lists where the shell was never on. One of its commands is called "Toggle sidebar" too: a session
  // link passes through the first layout, which has it.
  const other = await browser.newContext()
  const today = await other.newPage()
  await open(today, {}, { on: false })
  const never = await shortcuts(today)
  await other.close()

  await open(page)
  const catalog = () =>
    page.evaluate(() => Object.entries(localStorage).find(([key]) => key.includes("command.catalog"))?.[1] ?? "")
  await expect.poll(catalog).toContain("Agent or Editor")
  await seedSignature(page, { on: false })
  // The same start as above: the new shell skips the first layout, whose commands today's list remembers.
  await page.goto(scenario().paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  expect(await shortcuts(page)).toEqual(never)
  const settings = page.locator(".settings-v2-workspace")
  await expect(settings.getByText("Agent or Editor", { exact: true })).toHaveCount(0)
  await expect(settings.getByText("Live", { exact: true })).toHaveCount(0)
  // A key that ⌘K does not show can still be changed here, as before the catalog kept `hidden`.
  await expect(page.locator('[data-keybind-id="tab.new"]')).toHaveCount(1)
})

test("with the switch off, a typed command is sent as it was", async ({ page }) => {
  await open(page, {}, { on: false })
  const sends = watchSends(page)
  await type(page, "/compact now")
  await page.keyboard.press("Enter")
  await expect.poll(() => sends.length).toBe(1)
  expect(words(sends[0])).toBe("/compact now")
})
