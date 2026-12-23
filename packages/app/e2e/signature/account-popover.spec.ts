// The account popover over the sidebar's account row (U56.16; the Chat board). The account is a stand-in for the
// desktop's bridge (e2e/tools/signature-scenarios/account.ts); it reaches no host.
// Run: bunx playwright test e2e/signature/account-popover.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { type AccountOptions } from "../tools/signature-scenarios/account"
import { installScenario } from "../tools/signature-scenarios/base"
import { settingsSample } from "../tools/signature-scenarios/settings"
import { seedSignature } from "./flag"

const date = (ago: number) => {
  const day = new Date()
  day.setDate(day.getDate() - ago)
  return [day.getFullYear(), `${day.getMonth() + 1}`.padStart(2, "0"), `${day.getDate()}`.padStart(2, "0")].join("-")
}
const usage = {
  currentStreak: 5,
  lifetimeTokens: 987654,
  codiumResponses: 40,
  favoriteModels: [
    { providerID: "vector-plan", modelID: "Codium Auto", tokens: 987654, responses: 40, percentage: 90 },
  ],
  // Five days of the last seven, and one that is no longer in the week.
  days: [3, 2, 4, 1, 4]
    .map((tasks, ago) => ({ date: date(ago), tokens: 5, cost: 0, tasks }))
    .concat([{ date: date(9), tokens: 5, cost: 0, tasks: 50 }]),
}

async function open(page: Page, input: AccountOptions & { failing?: boolean } = {}) {
  const setup = scenario(input)
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/\/experimental\/session\/usage/, (route) =>
    input.failing ? route.fulfill({ status: 500, json: {} }) : route.fulfill({ json: usage }),
  )
  // The sample without its account, so the row says what the stand-in bridge says.
  const key = "vector.signature.sample.v1"
  const sample = JSON.parse(settingsSample("general").storage![key]!) as Record<string, unknown>
  await seedSignature(page, { storage: { ...setup.storage, [key]: JSON.stringify({ ...sample, account: undefined }) } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await chip(page).click()
}

const chip = (page: Page) => page.locator("[data-vector-account-chip]")
const popover = (page: Page) => page.getByRole("dialog", { name: "Account", exact: true })
const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as { accountBridge: { calls: unknown[][] } }).accountBridge.calls)

test("it says the share left and this week's activity, where the board draws it", async ({ page }) => {
  await open(page)
  await expect(popover(page).getByRole("meter")).toHaveAttribute("aria-valuenow", "64")
  await expect(popover(page)).toContainText("You · Codium Max")
  await expect(popover(page)).toContainText("64% of this month left · renews Dec 1")
  await expect(popover(page)).toContainText("5 day streak")
  await expect(popover(page)).toContainText("Favourite model: Codium Auto")
  await expect(popover(page)).toContainText("14 tasks this week")
  await expect(popover(page).locator("[data-active]")).toHaveCount(5)
  // Shares only: never tokens or a price.
  await expect(popover(page)).not.toContainText(/token|\$|987/i)
  // A browser has no phone pairing.
  await expect(popover(page).getByRole("button")).toHaveText(["Account settings", "Plans", "Sign out"])
  await page.waitForTimeout(300)
  const footer = (await page.locator("[data-vector-nav-footer]").boundingBox())!
  const box = (await popover(page).boundingBox())!
  expect(box.width).toBe(280)
  expect(box.x - footer.x).toBe(8)
  expect(footer.y - (box.y + box.height)).toBe(4)
  await page.keyboard.press("Escape")
  await expect(popover(page)).toHaveCount(0)
  await expect(chip(page)).toBeFocused()
})

test("Account settings opens the page, and Sign out signs out", async ({ page }) => {
  await open(page)
  await popover(page).getByRole("button", { name: "Sign out" }).click()
  await expect(chip(page)).toHaveText("Sign in to Vector")
  await expect(chip(page)).toBeFocused()
  await expect(popover(page)).toHaveCount(0)
  expect((await calls(page)).map((call) => call[0])).toEqual(["logout"])
  await open(page)
  await popover(page).getByRole("button", { name: "Account settings" }).click()
  await expect(page).toHaveURL(/\/place\/settings\/account/)
  await expect(popover(page)).toHaveCount(0)
})

test("without a plan there is no meter, an ending plan ends, and a failed read says so", async ({ page }) => {
  await open(page, { codium: "none", failing: true })
  await expect(popover(page)).toContainText("You · Free")
  await expect(popover(page).getByRole("meter")).toHaveCount(0)
  await expect(popover(page)).toContainText("Activity could not be loaded")
  await open(page, { codium: "ending" })
  await expect(popover(page)).toContainText("64% of this month left · ends Dec 1")
})

test("a sign-out that could not finish says so", async ({ page }) => {
  await open(page, { stuck: true })
  await popover(page).getByRole("button", { name: "Sign out" }).click()
  await expect(page.getByText("Could not sign out. Try again.")).toBeVisible()
  await expect(chip(page)).toContainText("You · Codium Max")
})

test("a paused plan says why, and a later read that fails leaves what was read", async ({ page }) => {
  await open(page, { codium: "update-card" })
  await expect(popover(page)).toContainText("Your Codium plan is paused until its payment goes through.")
  await page.keyboard.press("Escape")
  await expect(popover(page)).toHaveCount(0)
  // Over a minute later, so that opening reads the plan again.
  await page.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + 61_000
    Object.assign((window as unknown as { accountBridge: object }).accountBridge, { offline: true })
  })
  await chip(page).press("Enter")
  await expect(popover(page).getByRole("button", { name: "Account settings" })).toBeFocused()
  await expect.poll(() => calls(page)).toEqual([["codium"]])
  await page.keyboard.press("Tab")
  await expect(popover(page).getByRole("button", { name: "Plans" })).toBeFocused()
  await expect(popover(page).getByRole("meter")).toHaveAttribute("aria-valuenow", "64")
  await expect(chip(page)).toContainText("You · Codium Max")
})
