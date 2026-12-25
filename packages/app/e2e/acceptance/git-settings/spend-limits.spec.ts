import { mkdir, readFile } from "node:fs/promises"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { settingsRows, signature } from "../../utils/app"
import {
  expect,
  harness,
  newSession,
  openProject,
  pickMode,
  openSettings,
  restartEngine,
  sendPrompt,
  settingsPanel,
  test,
  transcript,
} from "../helpers"
import { createSpendLedger, SPEND_LEDGER_FILE } from "../../../../desktop/src/main/spend-limits"
import { promptBodies } from "./support"

// Feature 81: Settings > Spend limits. The limits live in the desktop app's spend ledger (desktop main process,
// spend-limits.ts), which the renderer reaches through window.api.spendLimits; the web build has no ledger and hides the
// page. These specs stand in for the desktop preload with a bridge whose four calls run the desktop's own ledger code in
// the test process, on a ledger file in the run's temporary folder. A chat's per-run cap goes with the prompt as its
// budget, and the engine stops the run at it; for that the scripted model is priced in a temporary engine.

/** window.api.spendLimits, answered by a real desktop spend ledger on `dir`. Off until `enable()`, as the web build. */
async function installSpendBridge(page: Page, dir: string) {
  await mkdir(dir, { recursive: true })
  const ledger = createSpendLedger({ userDataPath: dir })
  await page.exposeFunction("__spendLimits", (method: string, arg: unknown) => {
    if (method === "limits") return ledger.policy()
    if (method === "setLimits") return ledger.setPolicy(arg as Parameters<typeof ledger.setPolicy>[0])
    if (method === "status") return ledger.summary()
    if (method === "recent") return ledger.recentEvents(arg as number | undefined)
    throw new Error(`Unknown spend limits call ${method}`)
  })
  await page.addInitScript(() => {
    const call = (window as unknown as { __spendLimits: (method: string, arg?: unknown) => Promise<unknown> })
      .__spendLimits
    const api = {
      spendLimits: {
        limits: () => call("limits"),
        setLimits: (next: unknown) => call("setLimits", next),
        status: () => call("status"),
        recent: (limit?: number) => call("recent", limit),
      },
    }
    const state = { on: false }
    Object.defineProperty(window, "__spendBridge", { value: state })
    Object.defineProperty(window, "api", { configurable: true, get: () => (state.on ? api : undefined) })
  })
  return {
    ledger,
    file: path.join(dir, SPEND_LEDGER_FILE),
    enable: () =>
      page.evaluate(() => {
        ;(window as unknown as { __spendBridge: { on: boolean } }).__spendBridge.on = true
      }),
  }
}

async function spendPanel(page: Page) {
  const settings = await openSettings(page, "Spend limits")
  return settingsPanel(settings, "Spend limits")
}

function field(panel: Locator, column: string, label: string) {
  const own = panel.getByRole("group", { name: column, exact: true }).getByRole("textbox", { name: label, exact: true })
  return panel
    .locator(".settings-v2-card")
    .filter({ has: panel.page().getByRole("heading", { name: column, exact: true }) })
    .locator("label.settings-v2-field")
    .filter({ hasText: label })
    .locator("input")
    .or(own)
}

/** What a cap's field shows: the new design writes it as an amount, "$5.00". */
async function amount(page: Page, usd: string) {
  return (await signature(page)) ? `$${Number(usd).toFixed(2)}` : usd
}

test("the web build has no spend ledger, so Settings leaves Spend limits out", async ({ page }) => {
  await openProject(page)
  const settings = await openSettings(page)
  await expect(settingsRows(settings, "Usage & streak")).toBeVisible()
  await expect(settingsRows(settings, "Spend limits")).toHaveCount(0)
})

test.describe("with the desktop spend ledger", () => {
  // $1,000 per million tokens: the scripted reply's 12 prompt and 8 completion tokens cost $0.02 a step.
  test.beforeAll(() =>
    restartEngine({
      config: { provider: { scripted: { models: { "test-model": { cost: { input: 1000, output: 1000 } } } } } },
    }),
  )
  test.afterAll(() => restartEngine())

  test("limits save to the ledger, show after a reload, refuse a bad amount, and a chat stops at its per-run cap", async ({
    page,
    model,
  }) => {
    const bridge = await installSpendBridge(page, path.join(harness().root, `spend-ledger-${Date.now()}`))
    await openProject(page)
    await bridge.enable()

    // A fresh ledger: no runs yet, the unattended defaults, nothing for chats.
    const panel = await spendPanel(page)
    await expect(panel.getByRole("heading", { name: "Spend limits" })).toBeVisible()
    await expect(panel.getByText("No runs recorded yet.")).toBeVisible()
    await expect(
      panel
        .getByRole("heading", { name: /^Today: .* · This month: / })
        .or(panel.getByRole("region", { name: "Totals", exact: true }).locator("dl", { hasText: /Today.*This month/ })),
    ).toBeVisible()
    await expect(field(panel, "Left alone", "Per run")).toHaveValue(await amount(page, "5"))
    await expect(field(panel, "Left alone", "Per day")).toHaveValue(await amount(page, "25"))
    await expect(field(panel, "While you watch", "Per run")).toHaveValue("")

    // A per-run cap and its warning for chats.
    await field(panel, "While you watch", "Per run").fill("0.01")
    await field(panel, "While you watch", "Per run").press("Tab")
    await expect.poll(async () => (await bridge.ledger.policy()).interactive.perRun?.usd).toBe(0.01)
    await field(panel, "While you watch", "Warn at").fill("50%")
    await field(panel, "While you watch", "Warn at").press("Tab")
    await expect.poll(async () => (await bridge.ledger.policy()).interactive.perRun?.warnAt).toBe(0.5)
    // The ledger answers from memory a moment before its file is written.
    await expect
      .poll(async () => JSON.parse(await readFile(bridge.file, "utf8")).policy.interactive)
      .toEqual({ perRun: { usd: 0.01, warnAt: 0.5 } })

    // A negative amount is refused and changes nothing.
    await field(panel, "While you watch", "Per day").fill("-3")
    await field(panel, "While you watch", "Per day").press("Tab")
    await expect(panel.getByRole("alert")).toHaveText(
      "Enter a dollar amount above zero, or leave the field empty for no limit.",
    )
    expect((await bridge.ledger.policy()).interactive.perDay).toBeUndefined()

    // After a reload the page reads the same limits back.
    await page.reload()
    await bridge.enable()
    const reloaded = await spendPanel(page)
    await expect(field(reloaded, "While you watch", "Per run")).toHaveValue(await amount(page, "0.01"))
    await expect(field(reloaded, "While you watch", "Warn at")).toHaveValue("50%")
    await page.keyboard.press("Escape")

    // A chat sends the cap as its run budget, and the engine stops the run there instead of going on to the next step.
    const prompts = promptBodies(page)
    await model.tool("bash", { command: "echo first step", description: "First step" }, "Should never be reached.")
    await newSession(page)
    await pickMode(page, "Full access")
    await sendPrompt(page, "Run a command, then answer")
    await expect(page.locator("[data-budget-stop]")).toBeVisible()
    expect(prompts.map((body) => body.budget)).toEqual([{ usd: 0.01, warnAt: 0.5 }])
    expect((await model.chats()).length).toBeLessThanOrEqual(1)
    await expect(transcript(page).getByText("Should never be reached.")).toHaveCount(0)
  })
})
