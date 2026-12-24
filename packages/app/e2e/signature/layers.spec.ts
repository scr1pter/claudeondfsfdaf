// What lies above what in the new design (U53). The shell keeps its layers to itself (frame.css, `isolation`), so
// everything the page draws beside it (menus, dialogs, drawers, messages) lies above everything in it, whatever the
// numbers in either say. Each check asks the browser what a press at that spot would reach.
// Run: bunx playwright test e2e/signature/layers.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import runsScenario, { SIGNED_OUT_AGENT } from "../tools/signature-scenarios/workflow-runs"
import { seedSignature } from "./flag"

type Setup = ReturnType<typeof runsScenario>

async function start(page: Page, setup: Setup, input: { width?: number; storage?: Record<string, string> } = {}) {
  await page.setViewportSize({ width: input.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: { ...setup.storage, ...input.storage } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

/**
 * The spots of `box` (its middle and just inside its corners) where something else lies over it, by name. An open modal
 * switches presses off for all that is outside it, wherever that lies; they are on for `box` while it is asked.
 */
const covered = (box: Locator) =>
  box.evaluate((element: HTMLElement) => {
    const before = element.style.getPropertyValue("pointer-events")
    const priority = element.style.getPropertyPriority("pointer-events")
    element.style.setProperty("pointer-events", "auto", "important")
    const { left, top, right, bottom } = element.getBoundingClientRect()
    const inside = (value: number, size: number) => Math.min(Math.max(value, 1), size - 1)
    const found = [
      [(left + right) / 2, (top + bottom) / 2],
      [left + 14, top + 14],
      [right - 14, top + 14],
      [left + 14, bottom - 14],
      [right - 14, bottom - 14],
    ].flatMap(([x, y]) => {
      const hit = document.elementFromPoint(inside(x!, innerWidth), inside(y!, innerHeight))
      return hit && element.contains(hit) ? [] : [hit?.outerHTML.slice(0, 120) ?? "nothing"]
    })
    element.style.setProperty("pointer-events", before, priority)
    return found
  })

const onTop = (box: Locator) => expect.poll(() => covered(box)).toEqual([])
const under = (box: Locator) => expect.poll(async () => (await covered(box)).length).toBe(5)

const runs = (page: Page) => page.getByRole("dialog", { name: "Coordinated runs" })
const palette = (page: Page) => page.getByRole("dialog", { name: "Search", exact: true })
const models = (page: Page) => page.getByRole("dialog", { name: "Choose model" })
const tasks = (page: Page) => page.locator("#vector-bg-tasks")
const poppedOut = {
  "vector.backgroundTasks.pane.v2": JSON.stringify({ open: true, floating: true, expanded: false }),
}

async function openRuns(page: Page) {
  await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').click()
  await page.locator("[data-vector-nav-coordinated-runs]").click()
  await expect(runs(page)).toBeVisible()
}

async function openLauncher(page: Page) {
  await openRuns(page)
  await runs(page).getByRole("button", { name: "New coordinated run" }).click()
  await page.getByRole("dialog", { name: "Coordinate agents" }).getByRole("radio", { name: "One agent" }).click()
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  await expect(launcher).toBeVisible()
  return launcher
}

test("the coordinated runs drawer covers the sidebar, the chat and the popped-out Tasks panel", async ({ page }) => {
  await start(page, runsScenario({}), { storage: poppedOut })
  await onTop(tasks(page))
  await openRuns(page)
  await onTop(runs(page))
  await under(tasks(page))
  await under(page.locator("[data-vxs-sidebar]"))
  await under(page.locator("[data-vector-main-stage]"))
})

test("the agent launcher lies above the popped-out Tasks panel, and its model list above the launcher", async ({
  page,
}) => {
  await start(page, runsScenario({}), { storage: poppedOut })
  const launcher = await openLauncher(page)
  await onTop(launcher)
  await under(tasks(page))
  await launcher.getByRole("button", { name: /^Model: / }).click()
  await onTop(models(page))
})

test("today's dialog lies above the launcher it was opened from", async ({ page }) => {
  await start(page, runsScenario({}))
  const launcher = await openLauncher(page)
  await launcher.getByRole("radio", { name: /^Host locally/ }).click()
  await launcher.getByRole("radio", { name: new RegExp(`^${SIGNED_OUT_AGENT.name}, Sign in needed`) }).click()
  await onTop(page.getByRole("dialog", { name: "Coding agents", exact: true }))
})

// An open drawer owns the keyboard, as every dialog of the new design does: the app's shortcuts wait until it is closed.
test("the runs drawer keeps Search's shortcut to itself, and Search is what a press reaches after it", async ({
  page,
}) => {
  await start(page, runsScenario({}))
  await openRuns(page)
  await page.keyboard.press("ControlOrMeta+k")
  await onTop(runs(page))
  await expect(palette(page)).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(runs(page)).toHaveCount(0)
  await page.keyboard.press("ControlOrMeta+k")
  await onTop(palette(page))
})

test("a menu left open goes away when a sheet opens by keyboard", async ({ page }) => {
  await start(page, runsScenario({}))
  await page.locator('[data-chip="model"]').click()
  await onTop(models(page))
  await page.keyboard.press("ControlOrMeta+Shift+w")
  await onTop(page.getByRole("dialog", { name: "New isolated agent" }))
  // Hidden ones count: the launcher hides everything outside it from assistive technology.
  await expect(page.getByRole("dialog", { name: "Choose model", includeHidden: true })).toHaveCount(0)
})

test("a message stays above a sheet opened after it", async ({ page }) => {
  await start(page, runsScenario({ refusePairing: true }))
  const launcher = await openLauncher(page)
  await launcher.getByRole("radio", { name: /^Together/ }).click()
  await launcher.getByRole("radio", { name: "Join Menu keyboard pass" }).click()
  await launcher.getByRole("radio", { name: "Coordinator" }).click()
  await launcher.getByRole("textbox", { name: "Agent instructions" }).fill("Fix the focus order.")
  await launcher.getByRole("button", { name: "Launch agent" }).click()
  const message = page
    .locator('[data-component="toast"], [data-component="toast-v2"], [data-vxs="toast"]')
    .filter({ hasText: "Pairing was not saved: No such member." })
  await onTop(message)
  await openRuns(page)
  await onTop(message)
})

test("in a narrow window the Tasks pane covers the chat and the open sidebar, and the launcher covers the pane", async ({
  page,
}) => {
  await start(page, runsScenario({}), {
    width: 760,
    storage: { ...poppedOut, "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: 300 }) },
  })
  await expect(page.locator("[data-vxs-sidebar]")).toHaveAttribute("data-mode", "expanded")
  await onTop(tasks(page))
  await page.keyboard.press("ControlOrMeta+Shift+w")
  await onTop(page.getByRole("dialog", { name: "New isolated agent" }))
  await under(tasks(page))
})
