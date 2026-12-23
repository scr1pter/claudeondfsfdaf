// Zero data retention in the message box (M2A): while the engine says the picked model is not Ready, Send is off, in the
// new design and in the old one. Stop is never held, and "Use {model}" frees Send. The engine's answer is faked.
// Run: bunx playwright test e2e/signature/composer-zdr.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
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

async function open(page: Page, input: { signature: boolean; status: ZdrStatus; options?: ScenarioOptions }) {
  const setup = scenario(input.options)
  await page.setViewportSize({ width: 1520, height: 900 })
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
