// The Signature session header (U10): row 1 is 44 tall and row 2 32, the toolbar keeps today's hooks, the menus and
// popovers take the keyboard, and the labels fold away at 1100. With the flag off, today's header is untouched.
// Run: bunx playwright test e2e/signature/header.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/header"
import { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function open(page: Page, input: { on?: boolean; mode?: "expanded" | "rail"; width?: number } = {}) {
  const setup = scenario()
  await page.setViewportSize({ width: input.width ?? 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: input.mode ?? "expanded" }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

// Layout size, so a popover measured while it scales in reads its final width.
const box = (page: Page, selector: string) =>
  page
    .locator(selector)
    .evaluate((node) => ({ width: (node as HTMLElement).offsetWidth, height: (node as HTMLElement).offsetHeight }))

const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("data-vxs-part") ?? document.activeElement?.tagName)

test("flag on: two rows, and the toolbar keeps today's hooks", async ({ page }) => {
  await open(page)
  expect((await box(page, "[data-vxs-header]")).height).toBe(44)
  expect((await box(page, "[data-vxs-row2]")).height).toBe(32)
  // Today's three tools keep the hook; Panels joins them once a pane file is registered.
  expect(
    await page
      .locator("[data-vxs-header] [data-vector-session-tool]")
      .evaluateAll((tools) => tools.map((tool) => tool.getAttribute("data-vxs-tool"))),
  ).toEqual(["tasks", "changes", "terminal", "panels"])
  const tasks = page.locator('[data-vxs-tool="tasks"]')
  await expect(tasks).toHaveAttribute("aria-pressed", "false")
  await expect(tasks).toHaveAttribute("aria-controls", "vector-bg-tasks")
  const chip = page.locator('[data-vxs-part="branch-chip"]')
  await expect(chip).toHaveAttribute("aria-haspopup", "dialog")
  expect((await box(page, '[data-vxs-part="branch-chip"]')).width).toBeLessThanOrEqual(180)
})

test("flag on: the session menu takes the keyboard and gives focus back", async ({ page }) => {
  await open(page)
  const trigger = page.getByRole("button", { name: "More options" })
  await trigger.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitem").first()).toBeFocused()
  await page.keyboard.press("End")
  await expect(page.getByRole("menuitem").last()).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

test("flag on: the branch chip opens Switch branch with the search field focused", async ({ page }) => {
  await open(page)
  await page.locator('[data-vxs-part="branch-chip"]').click()
  const dialog = page.getByRole("dialog", { name: "Switch branch" })
  await expect(dialog).toBeVisible()
  expect((await box(page, "[data-vxs-branch-popover]")).width).toBe(300)
  await expect(dialog.getByRole("searchbox")).toBeFocused()
  await expect(dialog.locator('[data-vxs-part="branch-row"][aria-current="true"]')).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
})

test("flag on, rail: the Live pill opens its list from the keyboard, needs-you first", async ({ page }) => {
  await open(page, { mode: "rail" })
  const pill = page.locator('[data-vxs-part="live-pill"]')
  await expect(pill).toHaveAttribute("aria-label", "Live: 1 needs you, 3 running")
  await pill.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog", { name: "Live" })).toBeVisible()
  expect((await box(page, "[data-vxs-live-popover]")).width).toBe(320)
  await expect(page.locator('[data-vxs-part="live-row"]')).toHaveCount(4)
  await expect(page.locator('[data-vxs-part="live-row"]').first()).toHaveAttribute("data-state", "needs")
  expect(await focused(page)).toBe("live-close")
  await page.keyboard.press("Tab")
  expect(await focused(page)).toBe("live-row")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog", { name: "Live" })).toHaveCount(0)
  await expect(pill).toBeFocused()
})

test("flag on, 1100 wide: the toolbar labels fold away and the branch chip stays", async ({ page }) => {
  await open(page, { width: 1100 })
  expect((await box(page, '[data-vxs-tool="tasks"]')).width).toBe(29)
  expect((await box(page, '[data-vxs-tool="changes"]')).width).toBe(48)
  expect((await box(page, '[data-vxs-tool="terminal"]')).width).toBe(29)
  await expect(page.locator('[data-vxs-part="branch-chip"]')).toBeVisible()
})

test("flag off: today's session header is unchanged", async ({ page }) => {
  await open(page, { on: false })
  await expect(page.locator("[data-vxs-header], [data-vxs-row2], [data-vxs-header-surface]")).toHaveCount(0)
  await expect(page.locator("[data-vector-session-header]").first()).toBeAttached()
  await expect(page.locator("[data-vector-session-tool]").first()).toBeAttached()
})
