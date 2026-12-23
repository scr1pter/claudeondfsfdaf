// Settings > Usage & streak and Settings > Agents in the Signature shell (U42A): every control does what today's pages
// do. The account, the usage summary and the engine are stand-ins (e2e/tools/signature-scenarios/usage.ts and
// agents.ts): nothing reaches a host and no payment is made.
// Run: bunx playwright test e2e/signature/settings-usage-agents.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import agents, { type AgentsOptions } from "../tools/signature-scenarios/agents"
import { installScenario, type Scenario } from "../tools/signature-scenarios/base"
import usage, { type UsageOptions } from "../tools/signature-scenarios/usage"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function open(page: Page, setup: Scenario, sidebar = 383) {
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: sidebar }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
}

async function openUsage(page: Page, input: UsageOptions & { sidebar?: number } = {}) {
  await open(page, usage({ ...input, settings: "usage" }), input.sidebar)
  await usageView(page).waitFor()
}

async function openAgents(page: Page, input: AgentsOptions & { sidebar?: number } = {}) {
  await open(page, agents({ ...input, settings: "subagents" }), input.sidebar)
  await agentsView(page).waitFor()
}

const usageView = (page: Page) => page.locator('[data-vxs-usage="page"]')
const agentsView = (page: Page) => page.locator('[data-vxs-subagents="page"]')
const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as { planBridge: { calls: unknown[][] } }).planBridge.calls)
const saved = (page: Page) =>
  page.waitForRequest((request) => request.method() === "PATCH" && request.url().includes("/global/config"))
const fits = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => element.scrollWidth <= element.clientWidth + 1)

test("usage: the views, both refreshes and the plan buttons work", async ({ page }) => {
  await openUsage(page)
  const view = usageView(page)
  await expect(view.getByText("36% used · 64% left").first()).toBeVisible()
  await expect(view.getByText("Chats per day, last 40 weeks · Codium Auto")).toBeVisible()
  await view.getByRole("button", { name: "Weekly", exact: true }).click()
  await expect(view.getByText("Chats per week, last 40 weeks · Codium Auto")).toBeVisible()

  const again = page.waitForRequest(/\/experimental\/session\/usage/)
  await view.getByRole("button", { name: "Refresh", exact: true }).click()
  await again

  await view.getByRole("button", { name: "Manage billing", exact: true }).click()
  await expect.poll(() => calls(page)).toEqual([["billing", { kind: "portal" }]])

  const box = view.getByRole("checkbox", { name: "Notify me when 80% of this month's usage is used" })
  await expect(box).toBeChecked()
  await box.uncheck()
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("settings.v3")!).codium?.alert80))
    .toBe(false)
  // Codium never shows tokens or money.
  await expect(view).not.toContainText("$")
})

test("usage: a summary that cannot be read says so", async ({ page }) => {
  await openUsage(page, { activity: "fail" })
  await expect(usageView(page).getByRole("alert")).toBeVisible({ timeout: 30_000 })
})

test("agents: a switch saves today's patch", async ({ page }) => {
  await openAgents(page)
  const view = agentsView(page)
  const request = saved(page)
  await view.getByRole("switch", { name: "Performance", exact: true }).click()
  expect((await request).postDataJSON()).toEqual({ agent: { performance: { disable: false } } })
})

test("agents: limits, workflows and the link row", async ({ page }) => {
  await openAgents(page)
  const view = agentsView(page)
  await view.getByRole("button", { name: /^At once/ }).click()
  const limits = saved(page)
  await page.getByRole("menuitem", { name: "4" }).or(page.getByRole("menuitemradio", { name: "4" })).click()
  await confirmIfAsked(page)
  expect(JSON.stringify((await limits).postDataJSON())).toContain('"running":4')

  const workflows = saved(page)
  await view.getByRole("switch", { name: "Workflows" }).click()
  await confirmIfAsked(page)
  await workflows

  await expect(view.getByText("vector · 14 tools · 11 run on this computer")).toBeVisible()
  await view.getByRole("button", { name: "Open Connected tools" }).click()
  await expect(page).not.toHaveURL(/\/place\/settings\/subagents/)
})

/** The sample has chats working, so a save asks first, as today's page does. */
async function confirmIfAsked(page: Page) {
  const anyway = page.getByRole("button", { name: /anyway$/ })
  await anyway
    .waitFor({ timeout: 5_000 })
    .then(() => anyway.click())
    .catch(() => {})
}

test("agents: a guest sees the switches and none of the owner's settings", async ({ page }) => {
  await openAgents(page, { engine: "guest" })
  const view = agentsView(page)
  await expect(view.getByRole("switch", { name: "Explore", exact: true })).toBeVisible()
  await expect(view.getByRole("button", { name: "Save limits" })).toHaveCount(0)
  await expect(view.getByRole("switch", { name: "Workflows" })).toHaveCount(0)
})

for (const sidebar of [228, 460]) {
  test(`both pages fit with the sidebar at ${sidebar}`, async ({ page }) => {
    await openUsage(page, { sidebar })
    expect(await fits(page, '[data-vxs-usage="page"]')).toBe(true)
    await openAgents(page, { sidebar })
    expect(await fits(page, '[data-vxs-subagents="page"]')).toBe(true)
  })
}
