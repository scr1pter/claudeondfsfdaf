// Zero data retention in the message box (M2A): while the engine says the picked model is not Ready, Send is off, in the
// new design and in the old one. Stop is never held, and "Use {model}" frees Send. In the new design (U56.3) a card under
// the box says why, and the model chip's tooltip says zero data retention holds here. The engine's answer is faked.
// Run: bunx playwright test e2e/signature/composer-zdr.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import type { EgressEvent, ZdrStatus } from "@vectordevai/sdk/v2/client"
import { CHIP, STICKY } from "../../src/components/settings-v2/zdr-model"
import scenario from "../tools/signature-scenarios/header"
import { installScenario, type ScenarioOptions } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const CODIUM = "vector-plan"

// On, with the session's own model (Codium Auto) waiting for an agreement and one other model Ready.
const held: ZdrStatus = {
  enabled: true,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
  log: { directory: "/home/someone/.local/share/vector/local", retain_days: 30 },
  models: [
    {
      providerID: CODIUM,
      modelID: "vector/codium-auto",
      name: "Codium Auto",
      status: "needs-agreement",
      refusal: "codium-unaccepted",
      why: "Codium has no agreement yet.",
      fix: "Pick a model marked Ready.",
    },
    { providerID: CODIUM, modelID: "claude-haiku-5-5", name: "Claude Haiku 5.5", status: "ready" },
  ],
}

// Four Ready models, one with a name wider than a narrow card: the card offers the first three.
const many: ZdrStatus = {
  ...held,
  models: [
    ...held.models,
    ...[
      "Second Ready model",
      "A model on this computer with a name too long for a narrow card",
      "Fourth Ready model",
    ].map((name, index) => ({ providerID: CODIUM, modelID: `ready-${index}`, name, status: "ready" as const })),
  ],
}

async function open(
  page: Page,
  input: {
    signature: boolean
    status: ZdrStatus
    options?: ScenarioOptions
    width?: number
    /** The open session started under zero data retention. */
    sticky?: boolean
  },
) {
  const setup = scenario(input.options)
  // The scenario's routes serve these same rows, so the mark goes on the row itself.
  if (input.sticky)
    Object.assign(setup.mock.sessions.find((row) => row.id === setup.sessionID)!, { metadata: { "vector.zdr": true } })
  await page.setViewportSize({ width: input.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(
    page,
    { ...setup, mock: { ...setup.mock, capabilities: { zeroDataRetention: true } } },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  await page.route(/\/zdr(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(input.status),
    }),
  )
  await seedSignature(page, { on: input.signature, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

for (const signature of [true, false]) {
  test(`flag ${signature ? "on" : "off"}: Send is off while the model is refused, and a Ready model frees it`, async ({
    page,
  }) => {
    await open(page, { signature, status: held })
    await expect(page.locator('[data-vxs-composer="box"]')).toHaveCount(signature ? 1 : 0)
    const banner = page.locator('[data-component="zdr-banner"]')
    await expect(banner).toContainText("Not sent: zero data retention is on")
    const editor = page.locator('[data-component="prompt-input"]')
    const send = page.locator('[data-action="prompt-submit"]')
    await editor.click()
    await page.keyboard.type("Check the evidence dates")
    await expect(send).toHaveAccessibleName("Send")
    await expect(send).toBeDisabled()

    // Enter says why too, and the draft stays in the box.
    const sent: string[] = []
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/session\/[^/]+\/(?:prompt|message|command)/.test(request.url()))
        sent.push(request.url())
    })
    await page.keyboard.press("Enter")
    await expect(page.getByText("Zero data retention is on", { exact: true })).toBeVisible()
    await expect(editor).toHaveText("Check the evidence dates")
    expect(sent).toEqual([])

    await banner.getByRole("button", { name: "Use Claude Haiku 5.5" }).click()
    await expect(banner).toHaveCount(0)
    await expect(editor).toHaveText("Check the evidence dates")
    await expect(send).toBeEnabled()
  })

  test(`flag ${signature ? "on" : "off"}: Stop works while the model is refused`, async ({ page }) => {
    await open(page, { signature, status: held, options: { status: "busy" } })
    await expect(page.locator('[data-component="zdr-banner"]')).toBeVisible()
    const stop = page.locator('[data-action="prompt-submit"]')
    await expect(stop).toHaveAccessibleName("Stop")
    await expect(stop).toBeEnabled()
    const stopped = page.waitForRequest((request) => request.method() === "POST" && request.url().includes("/abort"))
    await stop.click()
    await stopped
  })
}

test("a typed command cannot carry words past zero data retention, nor do half of its work", async ({ page }) => {
  await open(page, { signature: true, status: held })
  await expect(page.locator('[data-component="zdr-banner"]')).toBeVisible()
  const sent: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/session\/[^/]+\/(?:prompt|message|command)/.test(request.url()))
      sent.push(request.url())
  })
  const editor = page.locator('[data-component="prompt-input"]')
  const mode = await page.locator('[data-chip="mode"]').innerText()
  for (const typed of ["/plan check the dates", "/browser check the dates"]) {
    await editor.click()
    await page.keyboard.type(typed)
    await page.keyboard.press("Enter")
    await expect(page.getByText("Zero data retention is on", { exact: true }).last()).toBeVisible()
    await expect(editor).toHaveText(typed)
    await editor.press("ControlOrMeta+a")
    await page.keyboard.press("Backspace")
  }
  await expect(page.locator('[data-chip="mode"]')).toHaveText(mode)
  await expect(page.locator('[data-vxs-part="panel-body"][data-pane="preview"]')).toHaveCount(0)
  expect(sent).toEqual([])
})

// Every request that would send the draft.
function sends(page: Page) {
  const sent: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/session\/[^/]+\/(?:prompt|message|command)/.test(request.url()))
      sent.push(request.postData() ?? "")
  })
  return sent
}

test("the card says why, offers three Ready models at most, and the one chosen is what Send uses", async ({ page }) => {
  await open(page, { signature: true, status: many })
  const card = page.locator('[data-vxs-composer="zdr"]')
  await expect(card).toHaveRole("alert")
  await expect(card.locator('[data-slot="text"]')).toHaveText(
    "Not sent: zero data retention is on, and Codium has no agreement yet. Nothing left this computer. Pick a model marked Ready.",
  )
  await expect(card.getByRole("button")).toHaveText([
    "Use Claude Haiku 5.5",
    "Use Second Ready model",
    "Use A model on this computer with a name too long for a narrow card",
    "Settings",
  ])

  const row = await page.locator('[data-component="vxs-chip-row"]').boundingBox()
  const box = await card.boundingBox()
  expect(box!.y - (row!.y + row!.height)).toBe(8)
  await expect(card).toHaveCSS("margin-bottom", "8px")

  // Send is off, and submitting the form without the button sends nothing either.
  const sent = sends(page)
  const editor = page.locator('[data-component="prompt-input"]')
  const send = page.locator('[data-action="prompt-submit"]')
  await editor.click()
  await page.keyboard.type("Check the evidence dates")
  await expect(send).toBeDisabled()
  await page.locator('form[data-vxs-composer="box"]').evaluate((form: HTMLFormElement) => form.requestSubmit())
  await expect(page.getByText("Zero data retention is on", { exact: true })).toBeVisible()
  await expect(editor).toHaveText("Check the evidence dates")
  expect(sent).toEqual([])

  await card.getByRole("button", { name: "Use Claude Haiku 5.5" }).click()
  await expect(card).toHaveCount(0)
  await expect(page.locator('[data-action="prompt-model"]')).toHaveAccessibleName("Model: Claude Haiku 5.5")
  await expect(send).toBeEnabled()
  // For half a second after the choice a click counts as the second half of a double click (its own test is below).
  await page.waitForTimeout(600)
  await send.click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toContain("claude-haiku-5-5")
  expect(sent[0]).toContain("Check the evidence dates")
})

const zdrPage = (page: Page) =>
  page.locator('[data-vxs-settings="content"]').getByRole("heading", { level: 1, name: "Zero data retention" })

test("the card's Settings opens the zero data retention page", async ({ page }) => {
  await open(page, { signature: true, status: held })
  await page.locator('[data-vxs-composer="zdr"]').getByRole("button", { name: "Settings" }).click()
  await expect(zdrPage(page)).toBeVisible()
})

test("the card works from the keyboard, and choosing a model puts the focus back in the box", async ({ page }) => {
  await open(page, { signature: true, status: held })
  const card = page.locator('[data-vxs-composer="zdr"]')
  const use = card.getByRole("button", { name: "Use Claude Haiku 5.5" })
  const settings = card.getByRole("button", { name: "Settings" })
  const editor = page.locator('[data-component="prompt-input"]')
  await editor.click()
  await page.keyboard.type("Check the evidence")
  // From the last chip of the row over it, Tab goes on into the card.
  await page.locator('[data-component="vxs-chip-row"] button:visible').last().focus()
  await page.keyboard.press("Tab")
  await expect(use).toBeFocused()
  await expect(use).toHaveCSS("outline-style", "solid")
  await page.keyboard.press("Tab")
  await expect(settings).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(zdrPage(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(zdrPage(page)).toHaveCount(0)

  // The session is drawn again after Settings, so the focus is set again here.
  await settings.focus()
  await page.keyboard.press("Shift+Tab")
  await expect(use).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(card).toHaveCount(0)
  await expect(editor).toBeFocused()
  await page.keyboard.type(" dates")
  await expect(editor).toHaveText("Check the evidence dates")
})

for (const second of ["press", "click"])
  test(`a double ${second} on a model does not send the draft`, async ({ page }) => {
    await open(page, { signature: true, status: held })
    const card = page.locator('[data-vxs-composer="zdr"]')
    const use = card.getByRole("button", { name: "Use Claude Haiku 5.5" })
    const editor = page.locator('[data-component="prompt-input"]')
    const send = page.locator('[data-action="prompt-submit"]')
    const sent = sends(page)
    await editor.click()
    await page.keyboard.type("Not finished")
    await use.focus()
    if (second === "press") {
      await page.keyboard.press("Enter")
      await page.keyboard.press("Enter")
    }
    // Send may stand where the button was by the second click. Both in the page, so that a slow test stays a fast hand.
    if (second === "click")
      await use.evaluate(async (button: HTMLElement) => {
        button.click()
        const send = document.querySelector<HTMLButtonElement>('[data-action="prompt-submit"]')
        while (send?.disabled) await new Promise((resolve) => setTimeout(resolve, 5))
        send?.click()
      })
    await expect(card).toHaveCount(0)
    await page.waitForTimeout(700)
    expect(sent).toEqual([])
    await expect(editor).toHaveText("Not finished")
    await send.click()
    await expect.poll(() => sent.length).toBe(1)
  })

test("the card fits a narrow window", async ({ page }) => {
  await open(page, { signature: true, status: many, width: 700 })
  const card = page.locator('[data-vxs-composer="zdr"]')
  await expect(card).toBeVisible()
  await expect(card.getByRole("button")).toHaveCount(4)
  const composer = await page.locator('[data-vxs-composer="box"]').boundingBox()
  const box = await card.boundingBox()
  expect(box!.width).toBe(composer!.width)
  expect(box!.y + box!.height).toBeLessThanOrEqual(900)
  for (const button of await card.getByRole("button").all()) {
    const rect = await button.boundingBox()
    expect(rect!.height).toBe(24)
    expect(rect!.x).toBeGreaterThanOrEqual(box!.x)
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(box!.x + box!.width)
  }
})

for (const item of [
  { name: "zero data retention is on", status: held, sticky: false, line: CHIP.title },
  { name: "it is on and the session started under it", status: held, sticky: true, line: CHIP.title },
  {
    name: "it was turned off and the session started under it",
    status: { ...held, enabled: false },
    sticky: true,
    line: STICKY.title,
  },
  { name: "it is off", status: { ...held, enabled: false }, sticky: false, line: undefined },
])
  test(`the model chip's tooltip while ${item.name}`, async ({ page }) => {
    await open(page, { signature: true, status: item.status, sticky: item.sticky })
    // The conversation stays under it after it is turned off, so its model is still refused.
    await expect(page.locator('[data-vxs-composer="zdr"]')).toHaveCount(item.line ? 1 : 0)
    const chip = page.locator('[data-action="prompt-model"]')
    await expect(chip).toHaveAccessibleDescription(item.line ?? "")
    await chip.hover()
    const tooltip = page.locator('[data-component="vxs-tooltip"]')
    await expect(tooltip).toContainText("Choose model")
    await expect(tooltip.locator('[data-slot="zdr"]')).toHaveText(item.line ? [item.line] : [])
  })

test("flag off: the network log and Settings give the keyboard back to the badge", async ({ page }) => {
  await open(page, { signature: false, status: held })
  await page.route(/\/local\/egress(?:\?|$)/, (route) =>
    route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: [] }),
  )
  const badge = page.locator('[data-action="prompt-zdr-chip"]')
  await badge.press("Enter")
  await expect(page.getByRole("menuitem", { name: "What Vector sent" })).toBeFocused()
  await page.keyboard.press("Enter")
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await expect(log.getByText("Nothing yet.")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(log).toHaveCount(0)
  await expect(badge).toBeFocused()

  await page.keyboard.press("Enter")
  await page.getByRole("menuitem", { name: "Settings" }).press("Enter")
  const settings = page.locator(".settings-v2-workspace")
  await expect(settings).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(settings).toHaveCount(0)
  await expect(badge).toBeFocused()
})

test("flag off: the old chip and refusal text stay, and nothing of the new card shows", async ({ page }) => {
  await open(page, { signature: false, status: many })
  const banner = page.locator('[data-component="zdr-banner"]')
  await expect(banner).toHaveClass("flex flex-col gap-1.5 px-3 pt-2 text-12-regular")
  await expect(banner).toHaveCSS("border-top-width", "0px")
  await expect(banner.locator("svg")).toHaveCount(0)
  await expect(banner.locator('[data-component="button-v2"]')).toHaveCount(4)
  await expect(page.locator('[data-vxs-composer="zdr"]')).toHaveCount(0)
  await expect(page.locator('[data-action="prompt-zdr-chip"]')).toHaveAccessibleName(CHIP.title)
})

const request = (id: string, host: string, decision: EgressEvent["decision"]): EgressEvent => ({
  id,
  time: Date.parse("2026-11-20T14:12:08Z"),
  source: "local-inference",
  purpose: "inference",
  class: "listed",
  origin: `https://${host}`,
  method: "POST",
  decision,
  rule: "listed",
  reason: decision === "allow" ? "It has an agreement." : "It has no agreement.",
  settings: ["zdr"],
  carried: { personal: 0, documents: 0, repository: 0 },
})

// What the engine keeps: three requests of this session, and one more of another.
async function requests(page: Page, sessionID: string) {
  const asked: { session: string | null; kept: string | null; setting: string | null }[] = []
  const own = [
    request("req_1", "one.example.com", "allow"),
    request("req_2", "two.example.com", "allow"),
    request("req_3", "refused.example.com", "block"),
  ].map((item) => ({ ...item, session_id: sessionID }))
  await page.route(/\/local\/egress(?:\?|$)/, (route) => {
    const query = new URL(route.request().url()).searchParams
    asked.push({ session: query.get("session"), kept: query.get("kept"), setting: query.get("setting") })
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(
        query.get("session") === sessionID ? own : [...own, request("req_4", "elsewhere.example.com", "allow")],
      ),
    })
  })
  return asked
}

for (const start of ["on now", "since this session started"] as const)
  test(`the chip says what this session sent and opens the network log with it (${start})`, async ({ page }) => {
    const sessionID = scenario().sessionID
    await open(page, {
      signature: true,
      status: { ...held, enabled: start === "on now" },
      sticky: start !== "on now",
    })
    const asked = await requests(page, sessionID)
    const chip = page.locator('[data-action="prompt-zdr-chip"]')
    await expect(chip).toHaveAccessibleName((start === "on now" ? CHIP : STICKY).title)
    expect(asked).toEqual([])
    await chip.click()
    const menu = page.getByRole("menu", { name: "Zero data retention" })
    await expect(menu).toContainText(
      "Network log for this session, its subagents and helpers: 2 requests sent, 1 not sent.",
    )
    expect(asked[0]).toEqual({ session: sessionID, kept: "true", setting: "zdr" })
    await expect(menu.getByRole("menuitem")).toHaveText(["What Vector sent", "Settings"])
    await menu.getByRole("menuitem", { name: "What Vector sent" }).click()
    const log = page.getByRole("dialog", { name: "What Vector sent" })
    await expect(log.getByRole("button", { name: "This session" })).toHaveAttribute("aria-pressed", "true")
    await expect(log).toContainText("refused.example.com")
    await expect(log).not.toContainText("elsewhere.example.com")
    await log.getByRole("button", { name: "All sessions" }).click()
    await expect(log).toContainText("elsewhere.example.com")
    // Every button keeps to the one row; the choice has 2 px of its own around it, a second row is over 30 px lower.
    const top = async (name: string) => (await log.getByRole("button", { name, exact: true }).boundingBox())!.y
    expect(Math.abs((await top("Clear")) - (await top("This session")))).toBeLessThan(10)
    await page.keyboard.press("Escape")
    await expect(log).toHaveCount(0)
    await expect(chip).toBeFocused()
    await chip.click()
    await menu.getByRole("menuitem", { name: "Settings" }).click()
    await expect(zdrPage(page)).toBeVisible()
  })

test("no chip while zero data retention holds nothing here", async ({ page }) => {
  const read = page.waitForResponse(/\/zdr(?:\?|$)/)
  await open(page, { signature: true, status: { ...held, enabled: false } })
  await (await read).finished()
  await expect(page.locator('[data-action="prompt-model"]')).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.locator('[data-action="prompt-zdr-chip"]')).toHaveCount(0)
})

test("an engine that keeps no network log for it offers Settings alone", async ({ page }) => {
  await open(page, { signature: true, status: { ...held, log: undefined } as unknown as ZdrStatus })
  const asked = await requests(page, scenario().sessionID)
  await page.locator('[data-action="prompt-zdr-chip"]').click()
  const menu = page.getByRole("menu", { name: "Zero data retention" })
  await expect(menu.getByRole("menuitem")).toHaveText(["Settings"])
  await expect(menu).not.toContainText("Network log")
  expect(asked).toEqual([])
})

test("the log and the counts are never those of the session before", async ({ page }) => {
  const setup = scenario()
  const own = setup.mock.sessions.find((row) => row.id === setup.sessionID)!
  const other = setup.mock.sessions.find(
    (row) => row.directory === own.directory && row.id !== own.id && !row.parentID,
  )!
  await open(page, { signature: true, status: held })
  const asked = await requests(page, setup.sessionID)
  const chip = page.locator('[data-action="prompt-zdr-chip"]')
  await page.getByText("Show 11 more").click()
  await page.getByText(String(other.title), { exact: true }).first().click()
  await expect(page).toHaveURL(new RegExp(`/session/${other.id}$`))
  await chip.click()
  const menu = page.getByRole("menu", { name: "Zero data retention" })
  await expect(menu).toContainText("3 requests sent, 1 not sent")
  await menu.getByRole("menuitem", { name: "What Vector sent" }).click()
  const log = page.getByRole("dialog", { name: "What Vector sent" })
  await expect(log).toContainText("Clear")
  await page.evaluate(() => history.back())
  await expect(page).toHaveURL(new RegExp(`/session/${own.id}$`))
  await expect(log).toHaveCount(0)
  await chip.click()
  await expect(menu).toContainText("2 requests sent, 1 not sent")
  expect(asked.at(-1)?.session).toBe(own.id)
})
