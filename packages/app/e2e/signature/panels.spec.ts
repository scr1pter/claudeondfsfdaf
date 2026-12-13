// The Signature side panel (U15): today's panel element and its panes stay, the strip is drawn from the pane
// registry, the chat column is 600 wide beside an open pane and the terminal sits under the chat column. The ids
// `#review-panel`, `#terminal-panel` and `#file-tree-panel` and the two open-a-pane events keep working. With the
// flag off, today's tab strip is untouched.
// Run: bunx playwright test e2e/signature/panels.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario from "../tools/signature-scenarios/panels"
import { installScenario, WARN_ID } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"
const OPEN_PREVIEW = "vector:open-browser-preview"
const OPEN_SOURCES = "vector:open-research-sources"

async function open(page: Page, input: { on?: boolean } = {}) {
  const setup = scenario()
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded" }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const panel = (page: Page) => page.locator("#review-panel")
const strip = (page: Page) => page.locator('#review-panel [data-vxs-part="panel-strip"]')
const chips = (page: Page) => strip(page).getByRole("tab")
const width = (page: Page, selector: string) =>
  page.locator(selector).evaluate((node) => (node as HTMLElement).offsetWidth)

test("flag on: Changes opens today's panel with one chip, no +, and a 600 wide chat column", async ({ page }) => {
  await open(page)
  await expect(panel(page)).toHaveAttribute("aria-hidden", "true")
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await expect(strip(page)).toHaveAttribute("data-kind", "changes")
  await expect(chips(page)).toHaveCount(1)
  await expect(chips(page).first()).toHaveAttribute("aria-selected", "true")
  await expect(chips(page).first()).toContainText("Changes")
  await expect(strip(page).locator('[data-vxs-part="panel-add"]')).toHaveCount(0)
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "review")
  await expect.poll(() => width(page, "[data-vector-session-conversation]")).toBe(600)
  await strip(page).getByRole("button", { name: "Close panel" }).click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "true")
})

test("flag on: the Panels menu opens a pane, + lists the panes, and the last chip closes the panel", async ({ page }) => {
  await open(page)
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Context" }).click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await expect(strip(page)).toHaveAttribute("data-kind", "panes")
  await expect(chips(page)).toHaveCount(1)
  await expect(chips(page).first()).toContainText("Context")
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "context")

  const add = strip(page).getByRole("button", { name: "Open a panel" })
  await add.click()
  const menu = page.locator("[data-vxs-panels-menu]")
  await expect(menu.getByRole("menuitemradio", { name: "Context" })).toHaveAttribute("aria-checked", "true")
  await menu.getByRole("menuitemradio", { name: "Changes" }).click()
  // The menu gives focus back to its button once it has closed.
  await expect(menu).toHaveCount(0)
  await expect(add).toBeFocused()
  await expect(chips(page)).toHaveCount(2)
  await expect(strip(page).getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true")

  // Arrow keys move along the strip.
  await strip(page).getByRole("tab", { name: "Changes" }).focus()
  await page.keyboard.press("ArrowRight")
  await expect(strip(page).getByRole("tab", { name: "Context" })).toBeFocused()

  await strip(page).getByRole("button", { name: "Close Changes" }).click()
  await expect(chips(page)).toHaveCount(1)
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await strip(page).getByRole("button", { name: "Close Context" }).click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "true")
})

test("flag on: the open-a-pane events open Browser and Sources", async ({ page }) => {
  await open(page)
  await page.evaluate((name) => window.dispatchEvent(new CustomEvent(name)), OPEN_PREVIEW)
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await expect(strip(page).getByRole("tab", { name: "Browser" })).toHaveAttribute("aria-selected", "true")
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "preview")

  await page.evaluate(
    (input) => window.dispatchEvent(new CustomEvent(input.name, { detail: { sessionID: input.sessionID } })),
    { name: OPEN_SOURCES, sessionID: WARN_ID },
  )
  await expect(strip(page).getByRole("tab", { name: "Sources" })).toHaveAttribute("aria-selected", "true")
  await expect(panel(page).locator('[data-vxs-part="panel-body"]')).toHaveAttribute("data-pane", "sources")
})

test("flag on: the terminal sits under the chat column and the file tree keeps its id", async ({ page }) => {
  await open(page)
  const terminal = page.locator("#terminal-panel")
  await expect(terminal).toHaveAttribute("aria-hidden", "true")
  await expect(page.locator("[data-vector-session-conversation] > #terminal-panel")).toHaveCount(1)
  await page.locator('[data-vxs-tool="terminal"]').click()
  await expect(terminal).toHaveAttribute("aria-hidden", "false")
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  // The pane keeps the stage's height beside the terminal.
  const heights = await page.evaluate(() => ({
    stage: document.querySelector<HTMLElement>("[data-vector-session-split]")?.offsetHeight,
    pane: document.querySelector<HTMLElement>("#review-panel")?.offsetHeight,
  }))
  expect(heights.pane).toBe(heights.stage)
  await expect(page.locator("#review-panel #file-tree-panel")).toHaveCount(1)
})

test("flag off: today's tab strip and terminal placement are unchanged", async ({ page }) => {
  await open(page, { on: false })
  await expect(page.locator('[data-vxs-part="panel-strip"], [data-vxs-part="panel-body"]')).toHaveCount(0)
  await expect(panel(page)).not.toHaveAttribute("data-vxs-panel")
  await expect(page.locator("[data-vector-session-conversation] > #terminal-panel")).toHaveCount(0)
  await expect(page.locator("#terminal-panel")).toHaveCount(1)
  await page.evaluate((name) => window.dispatchEvent(new CustomEvent(name)), OPEN_PREVIEW)
  await expect(panel(page)).toHaveAttribute("aria-hidden", "false")
  await expect(panel(page).locator('[data-component="tabs"]').first()).toBeAttached()
})
