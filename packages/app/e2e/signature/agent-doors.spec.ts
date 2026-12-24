// The ways to start an isolated agent and to finish one (audit findings 5 and 6): New workspace… in both + menus and by
// ⇧⌘W, Open repository by ⌘O, the More row without any coordinated run, and Review & merge in the agent's own session.
// Run: bunx playwright test e2e/signature/agent-doors.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario, projects, WARN_ID } from "../tools/signature-scenarios/base"
import treeScenario from "../tools/signature-scenarios/sidebar"
import scenario, { READY_AGENT, type FakeRuns } from "../tools/signature-scenarios/workflow-runs"
import { seedSignature } from "./flag"

async function open(
  page: Page,
  input: { agent?: boolean; external?: boolean; workspaces?: "none" | "merged"; tree?: boolean } = {},
) {
  const runs = scenario({ runs: "none" })
  // Every repository in the sidebar, or only the open one.
  const tree = input.tree ? treeScenario() : undefined
  // The first agent's own session, as the desktop makes it: in the agent's copy, with its task in the metadata.
  const rows = runs.mock.sessions as { id: string }[]
  const agent = {
    ...rows.find((row) => row.id === WARN_ID),
    id: AGENT_ID,
    title: "Swarm worker 2",
    directory: `${projects[0]!.directory}-agents/ws_swarm2`,
    metadata: {
      vector: {
        kind: "parallel-agent",
        workspaceId: "ws_swarm2",
        sourcePath: projects[0]!.directory,
        parentSessionId: WARN_ID,
      },
    },
  }
  const mock = input.agent ? { ...runs.mock, sessions: [...rows, agent] } : runs.mock
  const setup = { ...runs, mock, storage: { ...runs.storage, ...tree?.storage } }
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await tree?.setup?.(page, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.addInitScript(
    (options) => {
      type Spaces = { list(): Promise<{ id: string }[]>; refresh(id: string): Promise<{ id: string }> }
      const api = (window as unknown as { api: { parallelWorkspaces: Spaces } }).api.parallelWorkspaces
      const list = api.list
      const refresh = api.refresh
      const changed = (record: { id: string }) => ({
        ...record,
        ...(options.workspaces === "merged" || (window as unknown as { merged?: boolean }).merged
          ? { mergeState: "merged", status: "complete" }
          : {}),
        ...(record.id === "ws_swarm2" && options.agent ? { agentSessionId: options.agentID } : {}),
        ...(record.id === "ws_swarm2" && options.external ? { runtime: options.runtime } : {}),
      })
      api.list = async () => {
        const counter = window as unknown as { listed?: number }
        counter.listed = (counter.listed ?? 0) + 1
        return options.workspaces === "none" ? [] : (await list()).map(changed)
      }
      api.refresh = async (id) => changed(await refresh(id))
    },
    { ...input, agentID: AGENT_ID, runtime: READY_AGENT.id },
  )
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(input.agent ? setup.paths.session.replace(WARN_ID, AGENT_ID) : setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const AGENT_ID = "ses_agent_swarm2"
const launcher = (page: Page) => page.getByRole("dialog", { name: "New isolated agent" })
const more = (page: Page) => page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]')

test("the host's + menu opens the agent launcher", async ({ page }) => {
  await open(page)
  const host = page.locator('[data-vxs-part="tree-host"]').first()
  await host.hover()
  await host
    .getByRole("button", { name: /^New session on/ })
    .first()
    .click()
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
  await drawer
    .getByRole("button", { name: /^Review/ })
    .first()
    .click()
  await expect(page.locator('[data-vxs-review="sheet"]')).toBeVisible()
})

for (const workspaces of ["none", "merged"] as const) {
  test(`with ${workspaces === "none" ? "no agent" : "only merged agents"} and no run the More row stays away`, async ({
    page,
  }) => {
    await open(page, { workspaces })
    await more(page).click()
    await expect(page.getByRole("menuitem").first()).toBeVisible()
    await expect(page.locator("[data-vector-nav-coordinated-runs]")).toHaveCount(0)
  })
}

test("the agent's own session has Review & merge, by keyboard", async ({ page }) => {
  await open(page, { agent: true })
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

test("from an agent's own session New workspace… opens its repository first", async ({ page }) => {
  await open(page, { agent: true })
  const row = page.locator('[data-vxs-part="tree-project"]').first()
  await row.hover()
  await row.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "New workspace…" }).click()
  await expect(launcher(page)).toBeVisible()
  await expect(page).toHaveURL(/draftId=/)
})

test("⇧⌘W in an installed agent's view opens the launcher over its task", async ({ page }) => {
  await open(page, { external: true })
  // The agent's view, opened from the drawer as a person does.
  await more(page).click()
  await page.locator("[data-vector-nav-coordinated-runs]").click()
  await page
    .getByRole("dialog", { name: "Coordinated runs" })
    .getByRole("button", { name: /^Review/ })
    .first()
    .click()
  await expect(page).toHaveURL(/parallel-workspaces\/ws_swarm2/)
  await page.keyboard.press("ControlOrMeta+Shift+W")
  await expect(page).toHaveURL(new RegExp(WARN_ID))
  await expect(launcher(page)).toBeVisible()
})

test("⌘O on the new-session page moves the draft to the folder, with its text", async ({ page }) => {
  await open(page)
  const headers = { "access-control-allow-origin": "*" }
  // The picker walks the folders below home, and the shared fake has none.
  await page.route(/\/file(?:\?|$)/, (route) => {
    const directory = new URL(route.request().url()).searchParams.get("directory") ?? ""
    const node = { name: "fresh", path: "fresh", absolute: `${directory}/fresh`, type: "directory", ignored: false }
    return route.fulfill({ json: directory.endsWith("/fresh") ? [] : [node], headers })
  })
  await page.route(/\/path(?:\?|$)/, (route) => route.fulfill({ json: { home: "/Users/you" }, headers }))
  // The shared fake calls every folder "vector".
  await page.route(/\/project\/current(?:\?|$)/, (route) => {
    const request = route.request()
    const directory = new URL(request.url()).searchParams.get("directory") ?? request.headers()["x-vector-directory"]
    const worktree = decodeURIComponent(directory ?? "")
    if (!worktree.endsWith("/fresh")) return route.fallback()
    return route.fulfill({ json: { id: "fresh", worktree, vcs: "git", time: { created: 1, updated: 1 } }, headers })
  })
  await page.goto("/")
  await expect(page).toHaveURL(/draftId=/)
  const draft = new URL(page.url()).searchParams.get("draftId")
  const box = page.getByRole("main").getByRole("textbox").first()
  await box.click()
  await page.keyboard.type("Keep this")
  await page.keyboard.press("ControlOrMeta+O")
  const picker = page.getByRole("dialog", { name: "Open a folder" })
  await expect(picker).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(picker).toHaveCount(0)
  await expect(page.getByText("Keep this")).toBeVisible()
  // The page's own command, which moves this draft; the shell's would start another one.
  await page.keyboard.press("ControlOrMeta+O")
  await picker.getByLabel("Folder", { exact: true }).fill("~/fresh")
  await picker.getByRole("button", { name: "Open", exact: true }).click()
  await expect(
    page
      .locator('[data-vxs-part="chip"], button')
      .filter({ hasText: /^fresh$/ })
      .first(),
  ).toBeVisible()
  await expect(page.getByText("Keep this")).toBeVisible()
  expect(new URL(page.url()).searchParams.get("draftId")).toBe(draft)
})

test("a merged agent's session opens to be read, without Review & merge", async ({ page }) => {
  await open(page, { agent: true, workspaces: "merged" })
  // Its records are in once the desktop has answered; until then nothing could send the person away.
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { listed?: number }).listed ?? 0))
    .toBeGreaterThan(1)
  await page.getByRole("button", { name: "More options" }).click()
  await expect(page.getByRole("menuitem", { name: "Share publicly…" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "Review & merge…" })).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(AGENT_ID))
})

test("merging an open agent leads back to its task; opened again later it can be read", async ({ page }) => {
  await open(page, { agent: true })
  await page.getByRole("button", { name: "More options" }).click()
  await expect(page.getByRole("menuitem", { name: "Review & merge…" })).toBeVisible()
  await page.keyboard.press("Escape")
  const own = page.url()
  // Merged meanwhile, as the next poll finds it.
  await page.evaluate(() => void ((window as unknown as { merged?: boolean }).merged = true))
  await expect(page).toHaveURL(new RegExp(WARN_ID))
  // The same window, as from a row in the sidebar.
  await page.evaluate((href) => {
    history.pushState(null, "", href)
    dispatchEvent(new PopStateEvent("popstate"))
  }, own)
  await expect(page).toHaveURL(new RegExp(AGENT_ID))
  const lists = () => page.evaluate(() => (window as unknown as { listed?: number }).listed ?? 0)
  const before = await lists()
  await expect.poll(lists).toBeGreaterThan(before)
  await expect(page).toHaveURL(new RegExp(AGENT_ID))
})
