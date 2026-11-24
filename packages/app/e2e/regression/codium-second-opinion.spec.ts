import { expect, test, type Locator, type Page } from "@playwright/test"
import { rootID, rootTitle, server, sessionHref, setup } from "../utils/multiagent"
import { expectSessionTitle } from "../utils/waits"

// Settings > General's Second opinion row (WP A35) sits under LLM-as-a-judge and shows only when vectordev.ai's status,
// read through the desktop's account bridge, says the signed-in account's plan includes Second opinion
// (secondOpinionOffered: signed in, no error, entitlements.secondOpinion === true). The web build has no account
// bridge; the second-opinion fixture is the web App with a stand-in bridge whose status each case picks.
// MODEL_PLANS_ENABLED stays off: nothing here reaches vectordev.ai or the gateway.

type Plan = "signed-out" | "error" | "absent" | "off" | "on"

const TITLE = "Second opinion"

const row = (settings: Locator) =>
  settings.locator(".settings-v2-row-modern").filter({
    has: settings.page().locator(".settings-v2-row-title", { hasText: new RegExp(`^${TITLE}$`) }),
  })

const reads = (page: Page) =>
  page.evaluate(() => (window as unknown as { secondOpinionFixture?: { codiumReads: number } }).secondOpinionFixture)

/** Opens Settings > General with LLM-as-a-judge on, so the rows under it show. */
async function openGeneral(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const settings = page.locator(".settings-v2-workspace")
  await expect(settings).toBeVisible()
  await expect(settings.locator(".settings-v2-row-title", { hasText: /^Tasks the judge checks$/ })).toBeVisible()
  return settings
}

/** The web App with the stand-in account bridge answering `plan`, on the root session's page. */
async function withBridge(page: Page, plan: Plan) {
  await setup(page, { settings: { llmJudge: true } })
  const query = new URLSearchParams({ plan, server, path: sessionHref(rootID) })
  await page.goto(`/e2e/fixtures/second-opinion.html?${query}`)
  await expectSessionTitle(page, rootTitle)
  // Settings reads the plan again when General opens; wait for that read before judging the row.
  const before = (await reads(page))?.codiumReads ?? 0
  const settings = await openGeneral(page)
  await expect.poll(async () => (await reads(page))?.codiumReads ?? 0).toBeGreaterThan(before)
  return settings
}

test("the web build, which has no account bridge, never offers Second opinion", async ({ page }) => {
  const app = await setup(page, { settings: { llmJudge: true } })
  await app.open()
  const settings = await openGeneral(page)
  await expect(row(settings)).toHaveCount(0)
})

for (const plan of ["signed-out", "error", "absent", "off"] as const)
  test(`Second opinion stays hidden when the plan status is ${plan}`, async ({ page }) => {
    const settings = await withBridge(page, plan)
    // The read has landed; give the row the time a shown one takes to render, then confirm it never did.
    await page.waitForTimeout(500)
    await expect(row(settings)).toHaveCount(0)
  })

test("Second opinion shows when the plan includes it, is off by default, and its toggle is saved", async ({ page }) => {
  const settings = await withBridge(page, "on")
  const toggle = row(settings).getByRole("switch")
  await expect(row(settings)).toHaveCount(1)
  await expect(toggle).not.toBeChecked()

  await toggle.click({ force: true })
  await expect(toggle).toBeChecked()
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (JSON.parse(localStorage.getItem("settings.v3") ?? "{}") as { general?: Record<string, unknown> }).general,
      ),
    )
    .toMatchObject({ llmJudge: true, secondOpinion: true })

  // Closing and opening Settings again reads the saved choice.
  await page.keyboard.press("Escape")
  await expect(settings).toHaveCount(0)
  const again = await openGeneral(page)
  await expect(row(again).getByRole("switch")).toBeChecked()
})
