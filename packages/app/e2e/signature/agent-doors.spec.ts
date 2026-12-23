// The ways to start an isolated agent and to finish one (audit findings 5 and 6): New workspace… in both + menus and by
// ⇧⌘W, Open repository by ⌘O, the More row without any coordinated run, and Review & merge in the agent's own session.
// Run: bunx playwright test e2e/signature/agent-doors.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario, WARN_ID } from "../tools/signature-scenarios/base"
import treeScenario from "../tools/signature-scenarios/sidebar"
import scenario, { type FakeRuns } from "../tools/signature-scenarios/workflow-runs"
import { seedSignature } from "./flag"

async function open(page: Page, input: { session?: string; workspaces?: boolean; tree?: boolean } = {}) {
  const runs = scenario({ runs: "none" })
  // Every repository in the sidebar, or only the open one.
  const tree = input.tree ? treeScenario() : undefined
  const setup = { ...runs, storage: { ...runs.storage, ...tree?.storage } }
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await tree?.setup?.(page, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // The fake desktop's first agent gets the open session, or there is no agent at all.
  await page.addInitScript((options) => {
    const api = (window as unknown as { api: { parallelWorkspaces: { list(): Promise<object[]> } } }).api
    const list = api.parallelWorkspaces.list
    api.parallelWorkspaces.list = async () => {
      if (options.workspaces === false) return []
      return (await list()).map((record, index) =>
        index === 0 && options.session ? { ...record, agentSessionId: options.session } : record,
      )
    }
  }, input)
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const launcher = (page: Page) => page.getByRole("dialog", { name: "New isolated agent" })
const more = (page: Page) => page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]')

test("the host's + menu opens the agent launcher", async ({ page }) => {
  await open(page)
  const host = page.locator('[data-vxs-part="tree-host"]').first()
  await host.hover()
  await host.getByRole("button", { name: /^New session on/ }).first().click()
  await page.getByRole("menuitem", { name: /^New workspace…/ }).click()
  await expect(launcher(page)).toBeVisible()
})

test("New workspace… on another repository starts the agent in that repository", async ({ page }) => {
  await open(page, { tree: true })
  // Launching from a new session creates that session first, as the engine answers it.
  await page.route(/\/session(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    const asked = new URL(route.request().url()).searchParams.get("directory")
    const directory = asked ?? decodeURIComponent((await route.request().headerValue("x-vector-directory")) ?? "")
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        id: "ses_parent",
        slug: "parent",
        projectID: "proj_site",
        directory,
        title: "New session",
        version: "dev",
        time: { created: 1, updated: 1 },
      }),
    })
  })
  const row = page.locator('[data-vxs-part="tree-project"]', { hasText: "vectordev.ai" }).first()
  await row.hover()
  await row.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "New workspace…" }).click()
  await expect(launcher(page)).toBeVisible()
  await launcher(page).getByRole("textbox", { name: "Workspace name" }).fill("Fix the footer")
  await launcher(page).getByRole("textbox", { name: "Agent instructions" }).fill("Fix the footer links")
  await launcher(page).getByRole("button", { name: "Launch agent" }).click()
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as unknown as { workflowRuns: FakeRuns }).workflowRuns
          .calls()
          .filter((call) => call.method === "workspace.create")
          .map((call) => (call.input as { sourcePath?: string }).sourcePath?.split("/").pop()),
      ),
    )
    .toEqual(["vectordev.ai"])
})

test("⇧⌘W opens the launcher and ⌘O asks for a folder", async ({ page }) => {
  await open(page)
  await page.keyboard.press("ControlOrMeta+Shift+W")
  await expect(launcher(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(launcher(page)).toHaveCount(0)
  await page.keyboard.press("ControlOrMeta+O")
  await expect(page.getByRole("dialog", { name: /Open a folder/ })).toBeVisible()
})

test("a finished agent without any run has the More row and its review", async ({ page }) => {
  await open(page)
  await more(page).click()
  const row = page.locator("[data-vector-nav-coordinated-runs]")
  await expect(row).toContainText("2 agents")
  await row.click()
  const drawer = page.getByRole("dialog", { name: "Coordinated runs" })
  await drawer.getByRole("button", { name: /^Review/ }).first().click()
  await expect(page.locator('[data-vxs-review="sheet"]')).toBeVisible()
})

test("without an agent or a run the More row stays away", async ({ page }) => {
  await open(page, { workspaces: false })
  await more(page).click()
  await expect(page.getByRole("menuitem").first()).toBeVisible()
  await expect(page.locator("[data-vector-nav-coordinated-runs]")).toHaveCount(0)
})

test("the agent's own session has Review & merge, by keyboard; another session has not", async ({ page }) => {
  await open(page, { session: WARN_ID })
  await page.getByRole("button", { name: "More options" }).focus()
  await page.keyboard.press("Enter")
  const review = page.getByRole("menuitem", { name: "Review & merge…" })
  await expect(review).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-vxs-review="sheet"]')).toBeVisible()
})

test("a session that is no agent's has no Review & merge", async ({ page }) => {
  await open(page)
  await page.getByRole("button", { name: "More options" }).click()
  await expect(page.getByRole("menuitem", { name: "Share publicly…" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "Review & merge…" })).toHaveCount(0)
})
