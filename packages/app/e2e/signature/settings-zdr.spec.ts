// Settings › Zero data retention (U56.6), against a fake engine (signature-scenarios/settings-zdr.ts). What matters is
// what reaches the engine: a change that loosens the setting only after the person's yes, and nothing after any no.
// Set VXS_SHOTS to a folder to keep a picture of every state.
// Run: bunx playwright test e2e/signature/settings-zdr.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, {
  HELD_CHANGE,
  SERVER_HOST,
  UNREADABLE,
  type ZdrOptions,
} from "../tools/signature-scenarios/settings-zdr"
import { seedSignature } from "./flag"

const SWITCH = "Use zero data retention for everything"
const WEB = "Let the agent use the web"
const CHANGED = "Zero data retention changed meanwhile. Look at it again."

async function open(page: Page, zdr: ZdrOptions = {}) {
  const setup = scenario({ zdr: zdr.read === "never" ? { ...zdr, read: undefined } : zdr })
  await page.setViewportSize({ width: 1520, height: 1000 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  // The session's own message box reads zero data retention too, and the stage is empty until it has its answer. So
  // only the page's read is left waiting.
  if (zdr.read === "never") {
    await page.locator('[data-component="prompt-input"]').waitFor()
    setup.engine.read = "never"
  }
  await page.keyboard.press("F9")
  await expect(content(page).getByRole("heading", { level: 1 })).toHaveText("Zero data retention")
  return setup.engine
}

const content = (page: Page) => page.locator('[data-vxs-settings="content"]')
const main = (page: Page) => content(page).getByRole("switch", { name: SWITCH, exact: true })
const web = (page: Page) => content(page).getByRole("switch", { name: WEB, exact: true })
const row = (page: Page, provider: string) => page.locator(`[data-vxs-setting="zdr.provider.${provider}"]`)
const navRow = (page: Page) => page.locator('[data-settings-page="zdr"]')
const dialog = (page: Page, name?: string) => page.getByRole("dialog", name ? { name } : undefined)
const box = (target: Locator) => target.evaluate((node) => node.getBoundingClientRect().toJSON() as DOMRect)
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThan(0.6)

async function shot(page: Page, name: string) {
  if (process.env.VXS_SHOTS) await page.screenshot({ path: `${process.env.VXS_SHOTS}/${name}.png` })
}

/** Presses a switch as a person does. Its input is not on screen, so its row's track is what gets the mouse. */
const press = (target: Locator) => target.locator("xpath=..").locator('[data-slot="control"]').click()

/** Long enough for a request that should not be there to arrive. */
const settle = (page: Page) => page.waitForTimeout(300)

test("the page follows the recipes, in order", async ({ page }) => {
  await open(page, { state: "held" })
  await expect(navRow(page)).toHaveAttribute("aria-current", "page")
  await expect(main(page)).toBeChecked()
  const column = await box(page.locator('[data-vxs-settings="page"] > [data-part="column"]'))
  near(column.width, 720)
  const parts = [
    page.locator('[data-component="settings-zdr-held"]'),
    page.locator('[data-vxs-setting="zdr.enabled"]'),
    page.locator('[data-vxs-setting="zdr.web"]'),
    content(page).getByRole("list", { name: "Providers" }),
    content(page).getByText("Commands the agent runs in the terminal aren't covered."),
  ]
  const tops = await Promise.all(parts.map(async (part) => (await box(part)).top))
  expect(tops).toEqual([...tops].sort((a, b) => a - b))
  for (const part of parts.slice(1, 3)) expect((await box(part)).height).toBeGreaterThanOrEqual(56)
  near((await box(page.locator('[data-action="settings-zdr-confirm"]'))).height, 28)
  near((await box(page.locator('[data-action="settings-zdr-discard"]'))).height, 28)
  const openai = row(page, "openai")
  expect((await box(openai)).height).toBeGreaterThanOrEqual(52)
  near((await box(openai.locator("[data-tag]"))).height, 18)
  near((await box(openai.getByRole("button"))).height, 24)
  await expect(openai.locator("[data-tag]")).toHaveText("Needs your agreement")
  await expect(row(page, "free").getByRole("button")).toHaveCount(0)
  await expect(content(page)).toContainText("Keeps 1 of 5 models.")
  await shot(page, "held")
})

test("loading says so and offers no switch", async ({ page }) => {
  await open(page, { read: "never" })
  await expect(content(page).getByRole("status")).toHaveText("Reading zero data retention…")
  await expect(content(page).getByRole("switch")).toHaveCount(0)
  await shot(page, "loading")
})

test("a failed read shows the error and no switch", async ({ page }) => {
  await open(page, { read: "failure" })
  await expect(content(page).getByRole("alert")).toHaveText(
    "Vector could not read or change zero data retention. Try again.",
  )
  await expect(content(page).getByRole("switch")).toHaveCount(0)
  await shot(page, "failure")
})

test("an engine without it says so, by its address, and is never asked", async ({ page }) => {
  const engine = await open(page, { unsupported: true })
  await expect(content(page).getByRole("status")).toHaveText("This engine does not support zero data retention.")
  await expect(content(page).getByRole("switch")).toHaveCount(0)
  await expect(navRow(page)).toHaveCount(0)
  expect(engine.reads).toBe(0)
  await shot(page, "unsupported")
})

test("a guest sees whose setting it is and no switch, because the engine tells a guest no value", async ({ page }) => {
  const engine = await open(page, { read: "guest" })
  await expect(content(page)).toContainText("Zero data retention is the server owner's setting. Ask them to change it.")
  await expect(content(page).getByRole("switch")).toHaveCount(0)
  await expect(content(page).getByRole("button")).toHaveCount(0)
  expect(engine.sent).toEqual([])
  await shot(page, "guest")
})

test("held: Confirm change sends the changes that were shown", async ({ page }) => {
  const engine = await open(page, { state: "held" })
  await page.getByRole("button", { name: "Confirm change" }).click()
  await expect(page.locator('[data-component="settings-zdr-held"]')).toHaveCount(0)
  await expect(main(page)).not.toBeChecked()
  expect(engine.sent).toEqual([{ method: "POST", path: "/zdr/confirm", body: { changes: [HELD_CHANGE, WEB] } }])
  await expect(content(page)).toBeFocused()
})

test("held: Discard keeps the stricter setting", async ({ page }) => {
  const engine = await open(page, { state: "held" })
  await page.getByRole("button", { name: "Discard" }).focus()
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-component="settings-zdr-held"]')).toHaveCount(0)
  await expect(main(page)).toBeChecked()
  expect(engine.sent.map((sent) => sent.path)).toEqual(["/zdr/discard"])
})

test("turning it on does not ask, and the switch waits for the engine", async ({ page }) => {
  const engine = await open(page)
  const gate = Promise.withResolvers<void>()
  engine.reply = async () => {
    await gate.promise
    engine.status = { ...engine.status, enabled: true }
    return { status: 200, body: engine.status }
  }
  await press(main(page))
  await expect.poll(() => engine.sent.length).toBe(1)
  await expect(main(page)).toBeDisabled()
  await expect(main(page)).not.toBeChecked()
  await expect(web(page)).toBeDisabled()
  await expect(row(page, "openai").getByRole("button")).toBeDisabled()
  await expect(dialog(page)).toHaveCount(0)
  await shot(page, "busy")
  gate.resolve()
  await expect(main(page)).toBeChecked()
  await expect(main(page)).toBeFocused()
  expect(engine.sent).toEqual([{ method: "PUT", path: "/zdr", body: { enabled: true } }])
})

test("turning it off asks: every way out but the button is a no and sends nothing", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  const question = dialog(page, "Turn off zero data retention?")
  const leave: [string, () => Promise<unknown>][] = [
    ["Keep on", () => question.getByRole("button", { name: "Keep on" }).click()],
    ["Enter on the first button", () => page.keyboard.press("Enter")],
    ["Escape", () => page.keyboard.press("Escape")],
    ["a click outside", () => page.mouse.click(8, 500)],
  ]
  for (const [, go] of leave) {
    await main(page).focus()
    await page.keyboard.press("Space")
    await expect(question).toBeVisible()
    await expect(main(page)).toHaveCount(0) // Behind the dialog, so out of reach for assistive technology too.
    await expect(question.getByRole("button", { name: "Keep on" })).toBeFocused()
    await go()
    await expect(question).toHaveCount(0)
    await expect(content(page)).toBeVisible()
    await expect(main(page)).toBeChecked()
    await expect(main(page)).toBeFocused()
  }
  await settle(page)
  expect(engine.sent).toEqual([])
})

test("leaving the page with the question open is a no", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  await press(main(page))
  await expect(dialog(page)).toBeVisible()
  await page.evaluate(() => {
    history.pushState(null, "", "/place/settings/general")
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }))
  })
  await expect(content(page).getByRole("heading", { level: 1 })).toHaveText("General")
  await expect(dialog(page)).toHaveCount(0)
  await settle(page)
  expect(engine.sent).toEqual([])
})

test("turning it off after a yes is sent once, with confirm", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  await press(main(page))
  const question = dialog(page, "Turn off zero data retention?")
  near((await box(question)).width, 440)
  near((await box(question.getByRole("button", { name: "Turn off" }))).height, 28)
  await shot(page, "confirm-off")
  // The focus stays inside.
  for (const name of ["Turn off", "Keep on", "Turn off"]) {
    await page.keyboard.press("Tab")
    await expect(question.getByRole("button", { name })).toBeFocused()
  }
  await page.keyboard.press("Enter")
  await expect(main(page)).not.toBeChecked()
  await expect(main(page)).toBeFocused()
  expect(engine.sent).toEqual([{ method: "PUT", path: "/zdr", body: { enabled: false, confirm: true } }])
})

test("web: on asks, off does not", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  const question = dialog(page, "Let the agent use the web?")
  await press(web(page))
  await shot(page, "confirm-web")
  await question.getByRole("button", { name: "Cancel" }).click()
  await expect(question).toHaveCount(0)
  await expect(web(page)).toBeFocused()
  await settle(page)
  expect(engine.sent).toEqual([])
  await expect(web(page)).not.toBeChecked()

  await press(web(page))
  await question.getByRole("button", { name: "Allow" }).click()
  await expect(web(page)).toBeChecked()
  await press(web(page))
  await expect(web(page)).not.toBeChecked()
  await expect(dialog(page)).toHaveCount(0)
  expect(engine.sent.map((sent) => sent.body)).toEqual([{ web: true, confirm: true }, { web: false }])
})

test("a conflict says so, reads again and shows what the engine has", async ({ page }) => {
  const engine = await open(page)
  const reads = engine.reads
  engine.reply = () => {
    engine.status = { ...engine.status, held: [HELD_CHANGE], enabled: true }
    return { status: 409, body: { name: "ZdrConfirmError", data: { message: "Changed.", changes: [HELD_CHANGE] } } }
  }
  await press(web(page))
  await dialog(page).getByRole("button", { name: "Allow" }).click()
  await expect(content(page).getByRole("alert")).toHaveText(CHANGED)
  await expect(page.locator('[data-component="settings-zdr-held"]')).toBeVisible()
  await expect(main(page)).toBeChecked()
  await expect(web(page)).not.toBeChecked()
  expect(engine.reads).toBeGreaterThan(reads)
  await shot(page, "conflict")
})

test("a refused change shows the engine's reason and leaves the switch", async ({ page }) => {
  const engine = await open(page)
  engine.reply = () => ({
    status: 400,
    body: { name: "ZdrError", data: { code: "unreadable", message: "The config file could not be written." } },
  })
  await press(main(page))
  await expect(content(page).getByRole("alert")).toHaveText("The config file could not be written.")
  await expect(main(page)).not.toBeChecked()
  await expect(main(page)).toBeEnabled()
})

test("locked: everything is off limits and says why", async ({ page }) => {
  const engine = await open(page, { state: "locked" })
  await expect(content(page)).toContainText("Your organization manages these settings.")
  await expect(main(page)).toBeChecked()
  for (const target of [main(page), web(page)]) await expect(target).toBeDisabled()
  // The log changes nothing, so it can be read all the same.
  const log = page.locator('[data-action="settings-zdr-open-log"]')
  await expect(log).toBeEnabled()
  const buttons = content(page).getByRole("button").and(page.locator(':not([data-action="settings-zdr-open-log"])'))
  expect(await buttons.count()).toBe(5) // Confirm change, Discard, Remove and two Add agreement.
  for (const button of await buttons.all()) await expect(button).toBeDisabled()
  expect(engine.sent).toEqual([])
  await shot(page, "locked")
})

test("forced keeps the main switch on; the web stays the person's", async ({ page }) => {
  await open(page, { state: "forced" })
  await expect(content(page)).toContainText("VECTOR_ZDR is set for this engine, so zero data retention stays on.")
  await expect(main(page)).toBeChecked()
  await expect(main(page)).toBeDisabled()
  await expect(web(page)).toBeEnabled()
  await shot(page, "forced")
})

test("problems and unreadable lines are shown as text", async ({ page }) => {
  await open(page, { state: "problems" })
  await expect(content(page)).toContainText("The web setting is not true or false.")
  await expect(content(page)).toContainText(UNREADABLE)
  await expect(content(page).locator("b")).toHaveCount(0)
  await shot(page, "problems")
})

test("add agreement: an empty field is refused here, then it is sent once and dated", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  await row(page, "openai").getByRole("button", { name: "Add agreement" }).click()
  const form = page.getByRole("dialog", { name: "Add your agreement with OpenAI", exact: true })
  near((await box(form)).width, 480)
  const operator = form.getByRole("textbox", { name: "Who processes the data" })
  const cache = form.getByRole("checkbox")
  const add = form.getByRole("button", { name: "I've checked this — add" })
  near((await box(form.locator('[data-component="vxs-text-field"]'))).height, 28)
  near((await box(add)).height, 28)
  await expect.poll(() => form.evaluate((node) => node.contains(document.activeElement))).toBe(true)
  await expect(operator).toHaveValue("OpenAI")
  await expect(cache).not.toBeChecked()
  await shot(page, "agreement")

  await operator.fill("  ")
  await add.click()
  await expect(form.getByRole("alert")).toHaveText("Say who processes the data.")
  expect(engine.sent).toEqual([])
  await shot(page, "agreement-empty")

  await operator.fill("OpenAI")
  await expect(form.getByRole("alert")).toHaveCount(0)
  const gate = Promise.withResolvers<void>()
  engine.reply = async () => {
    await gate.promise
    engine.status = {
      ...engine.status,
      attested: [{ id: "openai", operator: "OpenAI", attestedAt: "2026-12-09" }],
      models: engine.status.models.map((item) =>
        item.providerID === "openai" ? { ...item, status: "ready", refusal: undefined } : item,
      ),
    }
    return { status: 200, body: engine.status }
  }
  await add.focus()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await expect(add).toBeDisabled()
  gate.resolve()
  await expect(form).toHaveCount(0)
  await expect(row(page, "openai").locator("[data-tag]")).toHaveText("Ready")
  await expect(row(page, "openai").getByRole("button", { name: "Remove" })).toBeFocused()
  expect(engine.sent).toHaveLength(1)
  expect(engine.sent[0]).toEqual({
    method: "POST",
    path: "/zdr/attestations",
    body: {
      confirm: true,
      attestations: [{ id: "openai", operator: "OpenAI", attestedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }],
    },
  })
})

test("add agreement: a refusal stays in the dialog, and Escape closes only the dialog", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  const opener = row(page, "azure").getByRole("button", { name: "Add agreement" })
  await opener.focus()
  await page.keyboard.press("Enter")
  const form = dialog(page)
  const add = form.getByRole("button", { name: "I've checked this — add" })
  await add.click()
  await expect(form.getByRole("alert")).toHaveText("Enter the Azure resource name.")
  expect(engine.sent).toEqual([])
  await form.getByRole("textbox", { name: "Azure resource name" }).fill("example-resource")
  engine.reply = () => ({
    status: 400,
    body: { name: "ZdrError", data: { code: "invalid", message: "This agreement could not be read." } },
  })
  await add.click()
  await expect(form.getByRole("alert")).toHaveText("This agreement could not be read.")
  await expect(add).toBeEnabled()
  await shot(page, "agreement-refused")
  await page.keyboard.press("Escape")
  await expect(form).toHaveCount(0)
  await expect(content(page)).toBeVisible()
  await expect(opener).toBeFocused()
  await expect(row(page, "azure").locator("[data-tag]")).toHaveText("Needs your agreement")
  expect(engine.sent).toHaveLength(1)
})

test("add agreement: closed too early, it is not sent twice and a refusal is still said", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  const opener = row(page, "openai").getByRole("button", { name: "Add agreement" })
  await opener.click()
  const gate = Promise.withResolvers<void>()
  engine.reply = async () => {
    await gate.promise
    return { status: 400, body: { name: "ZdrError", data: { message: "This agreement could not be read." } } }
  }
  await dialog(page).getByRole("button", { name: "I've checked this — add" }).click()
  await expect.poll(() => engine.sent.length).toBe(1)
  await page.keyboard.press("Escape")
  await expect(dialog(page)).toHaveCount(0)
  await expect(opener).toBeDisabled()
  gate.resolve()
  await expect(content(page).getByRole("alert")).toHaveText("This agreement could not be read.")
  await expect(opener).toBeEnabled()
  expect(engine.sent).toHaveLength(1)
})

test("add agreement: leaving the page before the engine answers does not allow a second one", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  const opener = row(page, "openai").getByRole("button", { name: "Add agreement" })
  await opener.click()
  const gate = Promise.withResolvers<void>()
  engine.reply = async () => {
    await gate.promise
    return { status: 400, body: { name: "ZdrError", data: { message: "This agreement could not be read." } } }
  }
  await dialog(page).getByRole("button", { name: "I've checked this — add" }).click()
  await expect.poll(() => engine.sent.length).toBe(1)
  await page.keyboard.press("Escape")
  await expect(content(page)).toBeFocused()
  await page.locator('[data-settings-page="permissions"], [data-settings-page="account"]').first().click()
  await expect(content(page).getByRole("heading", { level: 1 })).not.toHaveText("Zero data retention")
  await navRow(page).click()
  await expect(opener).toBeDisabled()
  gate.resolve()
  await expect(content(page).getByRole("alert")).toHaveText("This agreement could not be read.")
  await expect(opener).toBeEnabled()
  expect(engine.sent).toHaveLength(1)
})

test("a change that lands after the page was left and opened again shows there", async ({ page }) => {
  const engine = await open(page)
  const gate = Promise.withResolvers<void>()
  engine.reply = async () => {
    await gate.promise
    engine.status = { ...engine.status, enabled: true }
    return { status: 200, body: engine.status }
  }
  await press(main(page))
  await expect.poll(() => engine.sent.length).toBe(1)
  await page.locator('[data-settings-page="permissions"], [data-settings-page="account"]').first().click()
  await expect(content(page).getByRole("heading", { level: 1 })).not.toHaveText("Zero data retention")
  await navRow(page).click()
  await expect(main(page)).toBeDisabled()
  await expect(main(page)).not.toBeChecked()
  gate.resolve()
  await expect(main(page)).toBeChecked()
  expect(engine.sent).toHaveLength(1)
})

test("an engine that no longer has it: the page stops saying on, and an open question goes away", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  await press(main(page))
  await expect(dialog(page)).toBeVisible()
  engine.supported = false
  await expect(content(page).getByRole("status")).toHaveText("This engine does not support zero data retention.", {
    timeout: 20_000,
  })
  await expect(content(page).getByRole("switch")).toHaveCount(0)
  await expect(dialog(page)).toHaveCount(0)
  await expect(navRow(page)).toHaveCount(0)
  expect(engine.sent).toEqual([])
})

test("add agreement: a server on your network is named by its host, with nothing filled in", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  await row(page, "gpu-box").getByRole("button", { name: "Add agreement" }).click()
  const form = dialog(page, `Add the server ${SERVER_HOST}`)
  const operator = form.getByRole("textbox", { name: "Who processes the data" })
  await expect(operator).toHaveValue("")
  await shot(page, "agreement-server")
  await operator.fill("Our own team")
  await form.getByRole("button", { name: "I've checked this — add" }).click()
  await expect(form).toHaveCount(0)
  await expect(row(page, "gpu-box").locator("[data-tag]")).toHaveText("Ready")
  expect(engine.sent[0]!.body).toMatchObject({ attestations: [{ id: SERVER_HOST, operator: "Our own team" }] })
})

test("an agreement refused because something changed reads the page again", async ({ page }) => {
  const engine = await open(page, { state: "on" })
  await row(page, "openai").getByRole("button", { name: "Add agreement" }).click()
  engine.reply = () => {
    engine.status = { ...engine.status, enabled: false }
    return { status: 409, body: { name: "ZdrConfirmError", data: { message: "Changed.", changes: [HELD_CHANGE] } } }
  }
  await dialog(page).getByRole("button", { name: "I've checked this — add" }).click()
  await expect(dialog(page).getByRole("alert")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(dialog(page)).toHaveCount(0)
  await expect(main(page)).not.toBeChecked()
})

test("remove takes the agreement away at once, and the focus stays on its row", async ({ page }) => {
  const engine = await open(page, { state: "attested" })
  await expect(row(page, "openai")).toContainText("Your agreement, added 2026-12-01.")
  await shot(page, "attested")
  await row(page, "openai").getByRole("button", { name: "Remove" }).focus()
  await page.keyboard.press("Enter")
  await expect(row(page, "openai").locator("[data-tag]")).toHaveText("Needs your agreement")
  await expect(row(page, "openai").getByRole("button", { name: "Add agreement" })).toBeFocused()
  await expect(dialog(page)).toHaveCount(0)
  expect(engine.sent).toEqual([{ method: "DELETE", path: "/zdr/attestations/openai", body: null }])
})

test("copy sends the review settings' agreements as they are", async ({ page }) => {
  const engine = await open(page, { state: "legacy" })
  await expect(content(page)).toContainText("Your review settings list 1 zero data retention agreement.")
  await shot(page, "legacy")
  await page.getByRole("button", { name: "Copy", exact: true }).click()
  await expect(page.locator('[data-component="settings-zdr-legacy"]')).toHaveCount(0)
  expect(engine.sent).toEqual([
    {
      method: "POST",
      path: "/zdr/attestations",
      body: { attestations: [{ id: "openai", operator: "OpenAI", attestedAt: "2026-11-02" }], confirm: true },
    },
  ])
})

test("the network log opens from the page, lists what was refused and is cleared by keyboard", async ({ page }) => {
  await open(page, { state: "on" })
  const button = content(page).getByRole("button", { name: "Open", exact: true })
  await expect(content(page).getByText("What Vector sent and what was refused")).toBeVisible()
  await button.press("Enter")
  const log = dialog(page, "What Vector sent")
  await expect(log).toContainText("while zero data retention was on")
  await expect(log.getByRole("row").filter({ hasText: "models.example.com" })).toContainText("Blocked")
  await log.getByRole("button", { name: "Clear" }).press("Enter")
  await page
    .getByRole("alertdialog", { name: "Erase the network log?" })
    .getByRole("button", { name: "Erase" })
    .press("Enter")
  await expect(log.getByText("Nothing yet. The log records requests while zero data retention is on.")).toBeVisible()
  await expect(log.getByRole("button", { name: "Clear" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(log).toHaveCount(0)
  await expect(button).toBeFocused()
})

test("a narrow window does not spill sideways", async ({ page }) => {
  await open(page, { state: "held" })
  await page.setViewportSize({ width: 800, height: 900 })
  await expect.poll(() => content(page).evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  await shot(page, "narrow")
})
