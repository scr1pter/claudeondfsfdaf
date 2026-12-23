// The saved-workflow and Race dialogs (U26B): what each one says, what it sends and what the keyboard does. Nothing here
// starts a workflow or a race: the mock server answers every workflow route, and `workflowRequests` holds what the app
// asked it. Run: bunx playwright test e2e/signature/workflow-dialogs.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { RACE_MODELS } from "../tools/signature-scenarios/workflows"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

async function open(
  page: Page,
  options: Parameters<typeof scenario>[0] = {},
  input: { on?: boolean; width?: number; height?: number; sidebar?: number } = {},
) {
  const setup = scenario(options)
  await page.setViewportSize({ width: input.width ?? 1360, height: input.height ?? 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return setup.workflowRequests
}

const composer = (page: Page) => page.locator('[data-component="prompt-input"]')
const workflow = (page: Page) => page.locator('[data-vxs-session-dialog="workflow"]')
const race = (page: Page) => page.locator('[data-vxs-session-dialog="race"]')
const submit = (page: Page) => workflow(page).locator('button[type="submit"]')
const lane = (page: Page, name: string) => race(page).getByRole("button", { name: new RegExp(`^${name}: `) })

async function slash(page: Page, text: string) {
  await composer(page).click()
  await composer(page).fill(text)
  await page.keyboard.press("Enter")
  await expect(workflow(page)).toBeVisible()
}

async function openRace(page: Page) {
  await page.locator("[data-vector-bg-tasks-launch]").click()
  await page.getByRole("button", { name: "Race models" }).click()
  await expect(race(page)).toBeVisible()
}

/** Picks a model from the keyboard: the search has the focus, Enter takes the first match. */
async function choose(page: Page, name: string, model: string) {
  await lane(page, name).click()
  await page.keyboard.type(model)
  await expect(race(page).locator("[data-option-key][data-active]")).toContainText(model)
  await page.keyboard.press("Enter")
  await expect(lane(page, name)).toHaveAccessibleName(`${name}: ${model}`)
  await expect(lane(page, name)).toBeFocused()
}

async function fillRace(page: Page, request = "Make the plan cards stack.") {
  await race(page).getByLabel("Request").fill(request)
  await choose(page, "First lane", RACE_MODELS[0]!.name)
  await choose(page, "Second lane", RACE_MODELS[1]!.name)
  await choose(page, "Judge from a third lab", RACE_MODELS[2]!.name)
}

test("the list says where each workflow comes from and what is wrong with one", async ({ page }) => {
  await open(page)
  await slash(page, "/workflow")
  const rows = workflow(page).getByRole("list", { name: "Saved workflows" }).getByRole("button")
  await expect(rows.first()).toBeFocused()
  expect(await rows.evaluateAll((all) => all.map((row) => row.getAttribute("data-workflow-name")))).toEqual([
    "release",
    "deps",
    "vector-docs",
    "docs",
  ])
  await expect(rows.nth(0)).toContainText("release · this repository")
  await expect(rows.nth(1)).toContainText("deps · your config")
  await expect(rows.nth(2).getByTitle("Installed from Vector Playbooks")).toHaveText("Playbook")
  await expect(rows.nth(3)).toBeDisabled()
  await expect(rows.nth(3)).toContainText("Input ‘branch’ has no default")
  await expect(workflow(page).getByText("More in Settings › Agents › Vector Playbooks.")).toBeVisible()
})

test("the arrow keys move between the workflows that can run, and Back returns to the row", async ({ page }) => {
  await open(page)
  await slash(page, "/workflow")
  const row = (name: string) => workflow(page).locator(`[data-workflow-name="${name}"]`)
  await expect(row("release")).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(row("deps")).toBeFocused()
  await page.keyboard.press("End")
  await expect(row("vector-docs")).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(row("release")).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(row("vector-docs")).toBeFocused()
  await page.keyboard.press("Home")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(workflow(page).getByText("This workflow has no inputs.")).toBeVisible()
  await expect(submit(page)).toBeFocused()
  await workflow(page).getByRole("button", { name: "Back" }).click()
  await expect(row("deps")).toBeFocused()
})

test("a workflow is checked before it runs, and an edit asks for a new check", async ({ page }) => {
  const requests = await open(page)
  await slash(page, "/workflow release")
  const version = workflow(page).getByLabel("version (required)")
  await expect(version).toBeFocused()
  await expect(submit(page)).toHaveText("Check plan")

  await page.keyboard.press("Enter")
  await expect(workflow(page).getByRole("alert")).toHaveText("version: This input is required.")
  await expect(version).toHaveAttribute("aria-invalid", "true")
  expect(requests).toEqual([])

  await version.fill("2.0.1")
  await expect(workflow(page).getByRole("alert")).toHaveCount(0)
  await page.keyboard.press("Enter")
  const plan = workflow(page).locator('[data-component="workflow-plan"]')
  await expect(plan).toContainText("Release checklist · 2.0.1")
  await expect(plan).toContainText("Up to 4 agents, 2 at once · 160 steps, 40 per agent · 30 minutes")
  await expect(plan.getByRole("listitem")).toHaveText([
    "Bump versions in 6 packages · 1 agent",
    "Run the packaging dry run on macOS and Windows · 2 agents",
    "Draft the release notes from merged pull requests · 1 agent",
  ])
  await expect(version).toBeFocused()
  await expect(submit(page)).toHaveText("Run")
  expect(requests).toEqual([expect.objectContaining({ action: "validate", body: { name: "release", inputs: { version: "2.0.1" } } })])

  await version.fill("2.0.2")
  await expect(plan).toHaveCount(0)
  await expect(submit(page)).toHaveText("Check plan")
  await submit(page).click()
  await expect(plan).toContainText("Release checklist · 2.0.2")
  await submit(page).click()
  await expect(workflow(page)).toHaveCount(0)
  expect(requests.at(-1)).toMatchObject({ action: "start", body: { name: "release", inputs: { version: "2.0.2" } } })

  const toast = page.getByRole("status").filter({ hasText: "Workflow started: Release checklist" })
  await expect(toast).toContainText("Its stages show in Background tasks. Vector tells you when it ends.")
  await toast.getByRole("button", { name: "Show tasks" }).click()
  await expect(page.locator("[data-vector-bg-tasks-launch]")).toHaveAttribute("aria-expanded", "true")
  await expect(toast).toHaveCount(0)
})

test("the engine's own details, ceilings and warnings are all shown", async ({ page }) => {
  await open(page, { engine: true })
  await slash(page, "/workflow release")
  await workflow(page).getByLabel("version (required)").fill("2.0.1")
  await submit(page).click()
  const stages = workflow(page).locator('[data-component="workflow-plan"] li')
  await expect(stages.nth(1)).toContainText("general · GPT-6.1 Sol High · Vector Codium · high · each in its own worktree · asks: bash")
  await expect(stages.nth(2)).toContainText("checked by review, up to 2 rounds")
  await expect(workflow(page).locator('[data-slot="workflow-plan-ceilings"]')).toContainText("2,000,000 tokens · $5.00 for this run")
  await expect(workflow(page).locator('[data-part="warnings"]')).toContainText("is estimated at 2–5% of your month")
})

test("a problem stays in the dialog in the engine's words", async ({ page }) => {
  const requests = await open(page, { check: "invalid" })
  await slash(page, "/workflow release")
  await workflow(page).getByLabel("version (required)").fill("2.0.1")
  await submit(page).click()
  await expect(workflow(page).getByRole("alert")).toContainText('Agent "release" is unavailable.')
  await expect(submit(page)).toHaveText("Check plan")
  await expect(submit(page)).toBeFocused()
  expect(requests.map((request) => request.action)).toEqual(["validate"])
})

test("while the session works, the request goes to the message box instead", async ({ page }) => {
  const requests = await open(page, { start: "busy" })
  await slash(page, "/workflow release")
  await workflow(page).getByLabel("version (required)").fill("2.0.1")
  await submit(page).click()
  await expect(submit(page)).toHaveText("Run")
  await submit(page).click()
  await expect(workflow(page)).toHaveCount(0)
  await expect(composer(page)).toContainText("release")
  await expect(page.getByText("The request to run this workflow is in the composer.")).toBeVisible()
  await expect(page.locator("[data-vxs-workflow-started]")).toHaveCount(0)
  expect(requests.map((request) => request.action)).toEqual(["validate", "start"])
})

test("Escape closes the form and gives the message box its focus back", async ({ page }) => {
  await open(page)
  await slash(page, "/workflow")
  await page.keyboard.press("Escape")
  await expect(workflow(page)).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
})

test("a list that cannot be read says so, tries again and leaves the app alone", async ({ page }) => {
  await open(page, { saved: "error" })
  const answers: (() => void)[] = []
  await page.route(/\/workflow\/saved/, async (route) => {
    await new Promise<void>((resolve) => answers.push(resolve))
    await route.fallback()
  })
  await slash(page, "/workflow")
  await expect(workflow(page).getByRole("status")).toHaveText("Loading saved workflows…")
  await expect.poll(() => answers.length).toBe(1)
  answers[0]!()
  await expect(workflow(page).getByRole("alert")).toHaveText("Cannot list saved workflows: the folder is not readable.")
  await workflow(page).getByRole("button", { name: "Try again" }).click()
  await expect.poll(() => answers.length).toBe(2)
  answers[1]!()
  await expect(workflow(page).getByRole("alert")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(workflow(page)).toHaveCount(0)
  await expect(composer(page)).toBeVisible()
})

test("race: models come from the picker, and only a previewed race can run", async ({ page }) => {
  const requests = await open(page)
  await openRace(page)
  await expect(race(page).getByLabel("Request")).toBeFocused()
  const preview = race(page).getByRole("button", { name: "Preview race" })
  const run = race(page).getByRole("button", { name: "Run race" })
  await expect(preview).toBeDisabled()
  await expect(run).toBeDisabled()

  await race(page).getByLabel("Request").fill("Make the plan cards stack.")
  await preview.click()
  await expect(race(page).getByRole("alert")).toHaveText("Choose a model for both lanes and for the judge.")
  expect(requests).toEqual([])

  await fillRace(page)
  await expect(race(page).getByRole("alert")).toHaveCount(0)
  await preview.click()
  await expect(race(page).locator('[data-component="workflow-plan"] li')).toHaveText([
    "First lane · Claude Sonnet 5.5 · its own worktree",
    "Second lane · GPT-6.1 Sol High · its own worktree",
    "Compare both reports · Gemini 4 Argon · read only",
  ])
  await expect(run).toBeFocused()
  const spec = JSON.parse(String((requests[0]!.body as { spec: string }).spec))
  expect(JSON.stringify(spec)).toContain("vector-plan/gemini-4-argon")

  // A changed request is another race: it has to be previewed again.
  await race(page).getByLabel("Request").fill("Make the plan cards stack on phones.")
  await expect(run).toBeDisabled()
  await preview.click()
  await expect(run).toBeEnabled()
  await run.click()
  await expect(race(page)).toHaveCount(0)
  expect(requests.map((request) => request.action)).toEqual(["validate", "validate", "start"])
  expect(requests[2]!.body).toEqual({ spec: (requests[1]!.body as { spec: string }).spec, quiet: false })
})

test("race: Escape closes the model list first and the dialog second", async ({ page }) => {
  await open(page)
  await openRace(page)
  await lane(page, "Second lane").click()
  await expect(race(page).getByPlaceholder("Search models")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(race(page).getByPlaceholder("Search models")).toHaveCount(0)
  await expect(race(page)).toBeVisible()
  await expect(lane(page, "Second lane")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(race(page)).toHaveCount(0)
})

test("race: a refused start keeps the plan and says why", async ({ page }) => {
  await open(page, { start: "fails" })
  await openRace(page)
  await fillRace(page)
  await race(page).getByRole("button", { name: "Preview race" }).click()
  await race(page).getByRole("button", { name: "Run race" }).click()
  await expect(race(page).getByRole("alert")).toHaveText("This conversation already runs a workflow.")
  await expect(race(page).getByRole("button", { name: "Run race" })).toBeEnabled()
})

test("the close buttons, Back and Show tasks work from the mouse and the keyboard", async ({ page }) => {
  await open(page)
  await slash(page, "/workflow deps")
  await workflow(page).getByRole("button", { name: "Back" }).press("Enter")
  await expect(workflow(page).getByRole("list", { name: "Saved workflows" })).toBeVisible()
  await workflow(page).getByRole("button", { name: "Close" }).click()
  await expect(workflow(page)).toHaveCount(0)

  await slash(page, "/workflow")
  await workflow(page).locator('[data-workflow-name="deps"]').click()
  await expect(submit(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(submit(page)).toHaveText("Run")
  await expect(submit(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await page.getByRole("button", { name: "Show tasks" }).press("Enter")
  await expect(page.locator("[data-vector-bg-tasks-launch]")).toHaveAttribute("aria-expanded", "true")

  await page.getByRole("button", { name: "Race models" }).click()
  await race(page).getByRole("button", { name: "Close" }).press("Enter")
  await expect(race(page)).toHaveCount(0)
})

test("race: Connect provider opens the provider list in the race's place", async ({ page }) => {
  await open(page)
  await openRace(page)
  await lane(page, "First lane").press("Enter")
  await race(page).getByText("Connect provider").click()
  await expect(race(page)).toHaveCount(0)
  await expect(page.getByRole("dialog")).toBeVisible()
})

test("a narrow window and every sidebar width hold the dialogs and the notice", async ({ page }) => {
  await open(page, { engine: true }, { width: 480, height: 640 })
  await slash(page, "/workflow release")
  await workflow(page).getByLabel("version (required)").fill("2.0.1")
  await submit(page).click()
  await expect(submit(page)).toHaveText("Run")
  const inside = async (selector: string) => {
    const box = (await page.locator(selector).boundingBox())!
    const size = page.viewportSize()!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(size.width)
    expect(box.y + box.height).toBeLessThanOrEqual(size.height)
  }
  await inside('[data-vxs-session-dialog="workflow"]')
  await submit(page).click()
  await expect(page.locator("[data-vxs-workflow-started]")).toBeVisible()
  await inside("[data-vxs-workflow-started]")
})

for (const sidebar of [228, 460])
  test(`the notice stays over the chat beside a ${sidebar} px sidebar`, async ({ page }) => {
    await open(page, {}, { sidebar })
    await slash(page, "/workflow deps")
    await submit(page).click()
    await expect(submit(page)).toHaveText("Run")
    await submit(page).click()
    const notice = page.locator("[data-vxs-workflow-started]")
    await expect(notice).toBeVisible()
    const box = (await notice.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(sidebar)
    expect(box.x + box.width).toBeLessThanOrEqual(1360)
    const message = (await page.locator('[data-component="prompt-input"]').boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual(message.y)
  })

test("switch off: today's dialogs stay", async ({ page }) => {
  await open(page, {}, { on: false })
  await composer(page).click()
  await composer(page).fill("/workflow")
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-component="workflow-dialog"]')).toBeVisible()
  await expect(page.locator("[data-vxs-session-dialog]")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await page.locator("[data-vector-bg-tasks-launch]").click()
  await page.getByRole("button", { name: "Race models" }).click()
  await expect(page.getByLabel("First lane")).toHaveAttribute("placeholder", "provider/model")
  await expect(page.locator("[data-vxs-session-dialog]")).toHaveCount(0)
})
