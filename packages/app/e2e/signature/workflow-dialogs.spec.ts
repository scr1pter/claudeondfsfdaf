// The saved-workflow and Race dialogs (U26B): what each one says, what it sends and what the keyboard does. Nothing here
// starts a workflow or a race: the mock server answers every workflow route, and `workflowRequests` holds what the app
// asked it. Run: bunx playwright test e2e/signature/workflow-dialogs.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { RACE_MODELS } from "../tools/signature-scenarios/workflows"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { installDoorFixtures } from "./doors-fixture"
import { seedSignature } from "./flag"

async function open(
  page: Page,
  options: Parameters<typeof scenario>[0] = {},
  input: { on?: boolean; sidebar?: number; storage?: Record<string, string> } = {},
) {
  const setup = scenario(options)
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
      ...input.storage,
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
/** The app's model picker, inside the race. */
const models = (page: Page) => race(page).getByRole("dialog", { name: "Choose model", exact: true })
const search = (page: Page) => models(page).getByRole("textbox", { name: "Search models" })
/** The row Enter would take. */
const active = (page: Page) => models(page).locator("[data-option-key][data-active]")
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

/** Opens a lane's model list and highlights a model in it. */
async function find(page: Page, name: string, model: string) {
  await lane(page, name).click()
  // The list takes the focus a moment after it opens; what is typed before that is lost.
  await expect(search(page)).toBeFocused()
  await page.keyboard.type(model)
  await expect(active(page)).toContainText(model)
}

/** Picks a model from the keyboard: Enter takes the first match. */
async function choose(page: Page, name: string, model: string) {
  await find(page, name, model)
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

const actions = (requests: { action: string }[]) => requests.map((request) => request.action)

/** Holds every answer of one route until it is let go. */
async function hold(page: Page, path: RegExp) {
  const answers: (() => void)[] = []
  await page.route(path, async (route) => {
    await new Promise<void>((resolve) => answers.push(resolve))
    await route.fallback()
  })
  return answers
}
const START = /\/session\/[^/]+\/workflow(\?|$)/
const SAVED = /\/workflow\/saved/

const REFUSED = "This conversation already runs a workflow."
const STARTED = '[data-vxs="toast"]:has([data-vxs-workflow-started])'

/** The next start is refused, the ones after it are not. */
const refuseOnce = (page: Page) =>
  page.route(
    START,
    (route) =>
      route.fulfill({
        status: 429,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ code: "limit", message: REFUSED }),
      }),
    { times: 1 },
  )

/** Two presses of the mouse where `button` was, the second as soon as a hand can. */
async function pressTwice(page: Page, button: ReturnType<Page["locator"]>) {
  const box = (await button.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.up()
  await page.waitForTimeout(60)
  await page.mouse.down()
  await page.mouse.up()
}

/** Long enough for a second request to have gone out. */
const settle = (page: Page) => page.waitForTimeout(700)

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
  expect(requests).toEqual([
    expect.objectContaining({ action: "validate", body: { name: "release", inputs: { version: "2.0.1" } } }),
  ])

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
  await expect(stages.nth(1)).toContainText(
    "general · GPT-6.1 Sol High · Vector Codium · high · each in its own worktree · asks: bash",
  )
  await expect(stages.nth(2)).toContainText("checked by review, up to 2 rounds")
  // Every stage runs on Codium, so the engine's token and dollar ceilings are not named.
  await expect(workflow(page).locator('[data-slot="workflow-plan-ceilings"]')).toHaveText(
    "Up to 4 agents, 2 at once · 160 steps, 40 per agent · 30 minutes",
  )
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
  expect(actions(requests)).toEqual(["validate"])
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
  await expect(page.locator(STARTED)).toHaveCount(0)
  expect(actions(requests)).toEqual(["validate", "start"])
})

test("flag off: a second Enter on Run does not send the request that went to the message box", async ({ page }) => {
  await open(page, { start: "busy" }, { on: false })
  const sent: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === "POST" && /\/(prompt_async|message|command|shell)$/.test(path)) sent.push(path)
  })
  await composer(page).click()
  await composer(page).fill("/workflow release")
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("version (required)").fill("2.0.1")
  await dialog.getByRole("button", { name: "Check plan" }).click()
  await dialog.getByRole("button", { name: "Run", exact: true }).press("Enter")
  await page.waitForFunction(() => document.activeElement?.matches('[data-component="prompt-input"]'))
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  await expect(composer(page)).toContainText("release")
  expect(sent).toEqual([])
})

for (const on of [true, false])
  test(`${on ? "Signature" : "flag off"}: on a busy computer, Enter twice on Ask Vector to run it asks once and sends nothing`, async ({
    page,
  }) => {
    await open(page, { status: "busy" }, { on })
    const sent: string[] = []
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname
      if (request.method() === "POST" && /\/(prompt_async|message|command|shell)$/.test(path)) sent.push(path)
    })
    await composer(page).click()
    await composer(page).fill("/workflow deps")
    await page.keyboard.press("Enter")
    const form = page.getByRole("dialog", { name: /workflow/i })
    await form.locator('button[type="submit"]').click()
    const ask = form.getByRole("button", { name: "Ask Vector to run it" })
    await expect(ask).toBeEnabled()
    // The new design takes no press for as long as a double click on Check plan may take.
    await page.waitForTimeout(600)
    await ask.focus()
    // The next frame comes late, as on a computer that is at work, and the second Enter before it: by then the closed
    // form has given the box its focus back.
    await page.evaluate(() => {
      const frame = window.requestAnimationFrame.bind(window)
      window.requestAnimationFrame = (run) => window.setTimeout(() => frame(run), 600)
    })
    await page.keyboard.press("Enter")
    await page.waitForTimeout(400)
    await page.keyboard.press("Enter")
    await expect(form).toHaveCount(0)
    await expect(composer(page)).toBeFocused()
    await settle(page)
    expect((await composer(page).innerText()).match(/Run the saved workflow/g)).toHaveLength(1)
    expect(sent).toEqual([])
  })

test("Escape closes the form and gives the message box its focus back", async ({ page }) => {
  await open(page)
  await slash(page, "/workflow")
  await page.keyboard.press("Escape")
  await expect(workflow(page)).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
})

test("what was typed for a workflow is there again after Escape and after Back, until it runs", async ({ page }) => {
  const requests = await open(page)
  await slash(page, "/workflow release")
  const version = workflow(page).getByLabel("version (required)")
  await version.fill("2.0.1")
  await page.keyboard.press("Escape")
  await expect(workflow(page)).toHaveCount(0)

  await slash(page, "/workflow")
  await workflow(page).locator('[data-workflow-name="deps"]').click()
  await expect(workflow(page).getByText("This workflow has no inputs.")).toBeVisible()
  await workflow(page).getByRole("button", { name: "Back" }).click()
  await workflow(page).locator('[data-workflow-name="release"]').click()
  await expect(version).toHaveValue("2.0.1")

  await submit(page).click()
  await expect(submit(page)).toHaveText("Run")
  await expect(submit(page)).toBeEnabled()
  await submit(page).click()
  await expect(workflow(page)).toHaveCount(0)
  expect(requests.at(-1)).toMatchObject({ action: "start", body: { name: "release", inputs: { version: "2.0.1" } } })
  await slash(page, "/workflow release")
  await expect(version).toHaveValue("")
})

test("a list that cannot be read says so, asks again once and recovers", async ({ page }) => {
  await open(page)
  await page.route(
    SAVED,
    (route) =>
      route.fulfill({
        status: 500,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ code: "other", message: "Cannot list saved workflows: the folder is not readable." }),
      }),
    { times: 1 },
  )
  await slash(page, "/workflow")
  await expect(workflow(page).getByRole("alert")).toHaveText("Cannot list saved workflows: the folder is not readable.")
  // The app behind the dialog is still there.
  await expect(composer(page)).toBeVisible()
  const answers = await hold(page, SAVED)
  const again = workflow(page).getByRole("button", { name: "Try again" })
  await expect(again).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(workflow(page).getByRole("status")).toHaveText("Loading saved workflows…")
  await expect(workflow(page).getByRole("alert")).toHaveCount(0)
  await expect(again).toHaveCount(0)
  await page.keyboard.press("Enter")
  await expect.poll(() => answers.length).toBe(1)
  answers[0]!()
  await expect(workflow(page).locator('[data-workflow-name="release"]')).toBeFocused()
  expect(answers).toHaveLength(1)
})

test("Run answers once: Enter twice and a double click start one workflow", async ({ page }) => {
  const requests = await open(page)
  await slash(page, "/workflow deps")
  await submit(page).click()
  await expect(submit(page)).toHaveText("Run")
  await expect(submit(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(60)
  await page.keyboard.press("Enter")
  await expect(workflow(page)).toHaveCount(0)
  await settle(page)
  expect(actions(requests)).toEqual(["validate", "start"])

  await slash(page, "/workflow deps")
  await submit(page).click()
  await expect(submit(page)).toHaveText("Run")
  await expect(submit(page)).toBeEnabled()
  await pressTwice(page, submit(page))
  await expect(workflow(page)).toHaveCount(0)
  await settle(page)
  expect(actions(requests)).toEqual(["validate", "start", "validate", "start"])
})

test("a second press on Check plan does not run the plan it brings", async ({ page }) => {
  const requests = await open(page)
  await slash(page, "/workflow deps")
  // Pressed again in the moment the button says Run, however slow the machine is.
  const again = submit(page).evaluate(
    (button: HTMLButtonElement) =>
      new Promise<void>((resolve) => {
        new MutationObserver((_, observer) => {
          if (button.textContent?.trim() !== "Run") return
          observer.disconnect()
          button.click()
          resolve()
        }).observe(button, { childList: true, characterData: true, subtree: true })
      }),
  )
  await submit(page).click()
  await again
  await settle(page)
  expect(actions(requests)).toEqual(["validate"])
  await expect(submit(page)).toHaveText("Run")
  await submit(page).click()
  await expect(workflow(page)).toHaveCount(0)
  expect(actions(requests)).toEqual(["validate", "start"])
})

test("an Enter held down on a workflow only opens its form", async ({ page }) => {
  const requests = await open(page)
  await slash(page, "/workflow")
  await expect(workflow(page).locator('[data-workflow-name="release"]')).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.down("Enter")
  await expect(submit(page)).toBeFocused()
  // As a keyboard repeats it, for a second.
  for (const _ of Array.from({ length: 30 })) {
    await page.keyboard.down("Enter")
    await page.waitForTimeout(33)
  }
  await page.keyboard.up("Enter")
  await expect(submit(page)).toHaveText("Check plan")
  expect(requests).toEqual([])
})

test("an answer after the dialog was closed leaves the next dialog alone", async ({ page }) => {
  const requests = await open(page)
  await slash(page, "/workflow deps")
  await submit(page).click()
  await expect(submit(page)).toHaveText("Run")
  const starts = await hold(page, START)
  await submit(page).click()
  await expect(submit(page)).toHaveText("Starting…")
  await page.keyboard.press("Escape")
  await expect(workflow(page)).toHaveCount(0)
  await slash(page, "/workflow release")
  const version = workflow(page).getByLabel("version (required)")
  await version.fill("9.9.9")
  starts[0]!()
  // The workflow runs, so the person is told; the form they opened meanwhile stays.
  await expect(page.locator(STARTED)).toContainText("Workflow started: Dependency sweep")
  await settle(page)
  await expect(version).toHaveValue("9.9.9")
  expect(actions(requests)).toEqual(["validate", "start"])
})

for (const [start, reason] of [
  ["busy", "The session was working. Run it again once Vector has finished."],
  ["fails", REFUSED],
] as const)
  test(`a start that did not happen (${start}) is told after the dialog was closed`, async ({ page }) => {
    await open(page, { start })
    await slash(page, "/workflow deps")
    await submit(page).click()
    await expect(submit(page)).toHaveText("Run")
    const starts = await hold(page, START)
    await submit(page).click()
    await expect(submit(page)).toHaveText("Starting…")
    await page.keyboard.press("Escape")
    await expect(workflow(page)).toHaveCount(0)
    await composer(page).fill("Something else")
    starts[0]!()
    await expect(page.getByText("The workflow did not start", { exact: true })).toBeVisible()
    await expect(page.getByText(reason)).toBeVisible()
    await expect(composer(page)).toHaveText("Something else")
    await expect(page.locator(STARTED)).toHaveCount(0)
  })

test("in a session that works, Run asks Vector to run it", async ({ page }) => {
  const requests = await open(page, { status: "busy" })
  await slash(page, "/workflow deps")
  await submit(page).click()
  await expect(submit(page)).toHaveText("Ask Vector to run it")
  await submit(page).click()
  await expect(workflow(page)).toHaveCount(0)
  await expect(composer(page)).toContainText("deps")
  expect(actions(requests)).toEqual(["validate"])
})

for (const on of [true, false])
  test(`${on ? "Signature" : "the older design"}: that request is a message, also over a terminal command half typed`, async ({
    page,
  }) => {
    await open(page, { status: "busy" }, { on })
    const sent: string[] = []
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname
      if (request.method() === "POST" && /\/session\/[^/]+\/(?:shell|prompt_async)$/.test(path))
        sent.push(path.split("/").at(-1)!)
    })
    await composer(page).click()
    await page.keyboard.type("!git status")
    await expect(composer(page)).toHaveText("git status")
    await page.keyboard.press("Meta+k")
    await expect(page.getByRole("dialog").getByRole(on ? "combobox" : "textbox")).toBeFocused()
    await page.keyboard.type("Run a saved workflow")
    await page.getByRole("dialog").getByText("Run a saved workflow", { exact: true }).click()
    const form = page.getByRole("dialog", { name: /workflow/i })
    await form.getByText("Dependency sweep").click()
    await form.locator('button[type="submit"]').click()
    await form.getByRole("button", { name: "Ask Vector to run it" }).click()
    await expect(form).toHaveCount(0)
    await expect(composer(page)).toHaveText(/^git status\s*Run the saved workflow .*deps/)
    await page.locator('[data-action="prompt-submit"]').click()
    await expect.poll(() => sent).toEqual(["prompt_async"])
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
  // Not on Run: a second Enter must not start a race that was only asked to be shown.
  await expect(preview).toBeFocused()
  await expect(run).toBeEnabled()
  const spec = JSON.parse(String((requests[0]!.body as { spec: string }).spec))
  expect(JSON.stringify(spec)).toContain("vector-plan/gemini-4-argon")

  // A changed request is another race: it has to be previewed again.
  await race(page).getByLabel("Request").fill("Make the plan cards stack on phones.")
  await expect(run).toBeDisabled()
  await preview.click()
  await expect(run).toBeEnabled()
  await run.click()
  await expect(race(page)).toHaveCount(0)
  expect(actions(requests)).toEqual(["validate", "validate", "start"])
  expect(requests[2]!.body).toEqual({ spec: (requests[1]!.body as { spec: string }).spec, quiet: false })
})

test("race: the arrow keys move in the model list; Escape closes it first and the dialog second", async ({ page }) => {
  await open(page)
  await openRace(page)
  await lane(page, "Second lane").click()
  await expect(search(page)).toBeFocused()
  const key = () => active(page).getAttribute("data-option-key")
  const first = await key()
  await page.keyboard.press("ArrowDown")
  expect(await key()).not.toBe(first)
  await page.keyboard.press("ArrowUp")
  expect(await key()).toBe(first)
  await page.keyboard.press("Escape")
  await expect(models(page)).toHaveCount(0)
  await expect(race(page)).toBeVisible()
  await expect(lane(page, "Second lane")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(race(page)).toHaveCount(0)
})

test("race: Enter twice and a double click start one race", async ({ page }) => {
  const requests = await open(page)
  await openRace(page)
  const preview = race(page).getByRole("button", { name: "Preview race" })
  const run = race(page).getByRole("button", { name: "Run race" })
  await fillRace(page)
  await preview.click()
  await expect(run).toBeEnabled()
  await run.focus()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(60)
  await page.keyboard.press("Enter")
  await expect(race(page)).toHaveCount(0)
  await settle(page)
  expect(actions(requests)).toEqual(["validate", "start"])

  await page.getByRole("button", { name: "Race models" }).click()
  await expect(race(page).getByLabel("Request")).toHaveValue("")
  await fillRace(page)
  await preview.click()
  await expect(run).toBeEnabled()
  await pressTwice(page, run)
  await expect(race(page)).toHaveCount(0)
  await settle(page)
  expect(actions(requests)).toEqual(["validate", "start", "validate", "start"])
})

/**
 * A model list that was told to close stays on the page until it is let go, however slow the machine is. It is gone for
 * the mouse, so that a press reaches the button behind it.
 */
async function holdList(page: Page) {
  await page.addStyleTag({
    content: `[data-vxs-picker][data-closed] { animation-play-state: paused !important }
      :has(> [data-vxs-picker][data-closed]),
      [data-vxs-picker][data-closed],
      [data-vxs-picker][data-closed] * { pointer-events: none !important }`,
  })
  const list = page.locator("[data-vxs-picker][data-closed]")
  return {
    list,
    letGo: () => list.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish())),
  }
}

test("race: a press between choosing a model and seeing it chosen never uses the model before", async ({ page }) => {
  const requests = await open(page)
  await openRace(page)
  await fillRace(page)
  const preview = race(page).getByRole("button", { name: "Preview race" })
  const run = race(page).getByRole("button", { name: "Run race" })
  await preview.click()
  await expect(run).toBeEnabled()
  const held = await holdList(page)
  for (const [button, model, before] of [
    [run, "Claude Haiku 5.5", "Claude Sonnet 5.5"],
    [preview, "Claude Sonnet 5.5", "Claude Haiku 5.5"],
  ] as const) {
    await find(page, "First lane", model)
    await page.keyboard.press("Enter")
    await expect(held.list).toBeAttached()
    // The pick is made, and the lane does not know it yet.
    await expect(lane(page, "First lane")).toHaveAccessibleName(`First lane: ${before}`)
    const box = (await button.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await settle(page)
    expect(actions(requests)).toEqual(["validate"])
    await held.letGo()
    await expect(lane(page, "First lane")).toHaveAccessibleName(`First lane: ${model}`)
    if (button === preview) continue
    // What Run would have started is no longer what the lanes show, so nothing starts.
    await expect(run).toBeDisabled()
    await settle(page)
    expect(actions(requests)).toEqual(["validate"])
  }
  // Preview waited for the pick, and asked about the model the lane shows.
  await expect(run).toBeEnabled()
  expect(actions(requests)).toEqual(["validate", "validate"])
  expect(JSON.stringify(requests.at(-1)!.body)).toContain("vector-plan/claude-sonnet-5-5")
  expect(JSON.stringify(requests.at(-1)!.body)).not.toContain("claude-haiku-5-5")
})

test("race: a second Enter on a model, while its list closes, still chooses it", async ({ page }) => {
  await open(page)
  await openRace(page)
  const held = await holdList(page)
  await find(page, "First lane", "Claude Sonnet 5.5")
  await page.keyboard.press("Enter")
  await expect(held.list).toBeAttached()
  await page.keyboard.press("Enter")
  await settle(page)
  await held.letGo()
  await expect(lane(page, "First lane")).toHaveAccessibleName("First lane: Claude Sonnet 5.5")
  await expect(models(page)).toHaveCount(0)
  await expect(lane(page, "First lane")).toBeFocused()
})

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true })
  test("race: a tap beside an open model list goes where it was meant to go", async ({ page }) => {
    await open(page)
    await openRace(page)
    await lane(page, "First lane").tap()
    await expect(search(page)).toBeFocused()
    await race(page).getByLabel("Request").tap()
    await expect(models(page)).toHaveCount(0)
    await settle(page)
    await expect(race(page).getByLabel("Request")).toBeFocused()
  })
})

test("race: with a model list open, one click on Preview or Run is enough", async ({ page }) => {
  const requests = await open(page)
  await openRace(page)
  await fillRace(page)
  for (const [name, asked] of [
    ["Preview race", ["validate"]],
    ["Run race", ["validate", "start"]],
  ] as const) {
    await lane(page, "Judge from a third lab").click()
    await expect(search(page)).toBeFocused()
    await race(page).getByRole("button", { name }).click()
    await expect(models(page)).toHaveCount(0)
    await expect.poll(() => actions(requests)).toEqual(asked)
  }
  await expect(race(page)).toHaveCount(0)
})

test("race: what was typed and chosen is there again after another dialog and after closing it", async ({ page }) => {
  await open(page)
  await openRace(page)
  await race(page).getByLabel("Request").fill("A long request typed by hand.")
  await choose(page, "First lane", RACE_MODELS[0]!.name)
  await lane(page, "Second lane").click()
  await expect(search(page)).toBeFocused()
  await page.keyboard.type("no such model")
  // An Enter after a search that finds nothing opens nothing: the arrow goes to what stands under the list.
  await expect(models(page).getByRole("status")).toHaveText("No model results")
  await expect(active(page)).toHaveCount(0)
  await page.keyboard.press("ArrowDown")
  await expect(active(page)).toHaveText("Connect a provider…")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("heading", { name: "Connect provider" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("heading", { name: "Connect provider" })).toHaveCount(0)
  const same = async () => {
    await expect(race(page).getByLabel("Request")).toHaveValue("A long request typed by hand.")
    await expect(lane(page, "First lane")).toHaveAccessibleName("First lane: Claude Sonnet 5.5")
    await expect(lane(page, "Second lane")).toHaveAccessibleName("Second lane: Choose a model")
  }
  await same()
  await expect(lane(page, "Second lane")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(race(page)).toHaveCount(0)
  await page.getByRole("button", { name: "Race models" }).click()
  await same()
})

test("race: a model the plan does not include opens the plans and changes nothing", async ({ page }) => {
  await open(page, { locked: true })
  await openRace(page)
  await race(page).getByLabel("Request").fill("A long request typed by hand.")
  // A web build has no billing window: the plans are a page of the site, answered here so no real host is asked. With an
  // icon of its own, or the browser asks the site for one.
  await page
    .context()
    .route(ModelPlanStatus.MANAGE_URL, (route) =>
      route.fulfill({ contentType: "text/html", body: '<link rel="icon" href="data:,">Plans' }),
    )
  await find(page, "Judge from a third lab", RACE_MODELS[2]!.name)
  const popup = page.waitForEvent("popup")
  await page.keyboard.press("Enter")
  const plans = await popup
  await plans.waitForURL(ModelPlanStatus.MANAGE_URL)
  await plans.close()
  await expect(models(page)).toHaveCount(0)
  await expect(race(page).getByLabel("Request")).toHaveValue("A long request typed by hand.")
  await expect(lane(page, "Judge from a third lab")).toHaveAccessibleName("Judge from a third lab: Choose a model")
  await expect(lane(page, "Judge from a third lab")).toBeFocused()
})

test("race: zero data retention keeps its models out, and an agreement opens over the race", async ({ page }) => {
  await open(page, { zdr: true })
  await openRace(page)
  await race(page).getByLabel("Request").fill("A long request typed by hand.")
  await lane(page, "First lane").click()
  await models(page).getByRole("button", { name: "Not zero data retention (2)" }).click()
  const kept = models(page).locator('[data-slot="row"][data-off]')
  await expect(kept).toHaveCount(2)
  await kept.nth(0).click({ force: true })
  await expect(models(page)).toBeVisible()
  await kept.nth(1).click()
  const agreement = page.getByRole("dialog", { name: "Add your agreement with Anthropic" })
  await expect(agreement).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(agreement).toHaveCount(0)
  await expect(race(page).getByLabel("Request")).toHaveValue("A long request typed by hand.")
  await expect(lane(page, "First lane")).toHaveAccessibleName("First lane: Choose a model")
  await expect(lane(page, "First lane")).toBeFocused()
})

test("race: for a chat that began under zero data retention the lanes keep to it once it is off", async ({ page }) => {
  await open(page, { zdr: true, zdrStarted: true })
  await openRace(page)
  await lane(page, "First lane").click()
  await expect(models(page).getByRole("button", { name: "Not zero data retention (2)" })).toBeVisible()
})

test("race: a model hidden in Manage models can still be chosen", async ({ page }) => {
  await open(
    page,
    {},
    {
      storage: {
        "vector.global.dat:model": JSON.stringify({
          user: [{ providerID: "vector-plan", modelID: RACE_MODELS[2]!.id, visibility: "hide" }],
          recent: [],
          variant: {},
        }),
      },
    },
  )
  await openRace(page)
  await choose(page, "Judge from a third lab", RACE_MODELS[2]!.name)
})

test("race: an answer after it was closed leaves the next dialog alone", async ({ page }) => {
  const requests = await open(page)
  await openRace(page)
  await fillRace(page)
  await race(page).getByRole("button", { name: "Preview race" }).click()
  const starts = await hold(page, START)
  await race(page).getByRole("button", { name: "Run race" }).click()
  await expect(race(page).getByRole("button", { name: "Starting…" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(race(page)).toHaveCount(0)
  await slash(page, "/workflow release")
  const version = workflow(page).getByLabel("version (required)")
  await version.fill("9.9.9")
  starts[0]!()
  await settle(page)
  await expect(version).toHaveValue("9.9.9")
  expect(actions(requests)).toEqual(["validate", "start"])
})

test("race: a refusal after it was closed is told, and the race is there again", async ({ page }) => {
  await open(page, { start: "fails" })
  await openRace(page)
  await fillRace(page)
  await race(page).getByRole("button", { name: "Preview race" }).click()
  const starts = await hold(page, START)
  await race(page).getByRole("button", { name: "Run race" }).click()
  await expect(race(page).getByRole("button", { name: "Starting…" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(race(page)).toHaveCount(0)
  starts[0]!()
  await expect(page.getByText("The race did not start", { exact: true })).toBeVisible()
  await expect(page.getByText(REFUSED)).toBeVisible()
  await page.getByRole("button", { name: "Race models" }).click()
  await expect(race(page).getByLabel("Request")).toHaveValue("Make the plan cards stack.")
  await expect(lane(page, "Second lane")).toHaveAccessibleName(`Second lane: ${RACE_MODELS[1]!.name}`)
})

test("a refused start says why, and the next Run starts it", async ({ page }) => {
  const requests = await open(page)
  await slash(page, "/workflow deps")
  await submit(page).click()
  await expect(submit(page)).toHaveText("Run")
  await refuseOnce(page)
  await submit(page).click()
  await expect(workflow(page).getByRole("alert")).toHaveText(REFUSED)
  await expect(submit(page)).toHaveText("Run")
  await submit(page).click()
  await expect(workflow(page)).toHaveCount(0)
  await expect(page.locator(STARTED)).toContainText("Workflow started: Dependency sweep")
  // The refused one was answered before it reached the fake engine.
  expect(actions(requests)).toEqual(["validate", "start"])
})

test("race: a refused start keeps the plan and says why, and the next one starts it", async ({ page }) => {
  const requests = await open(page)
  await openRace(page)
  await fillRace(page)
  const run = race(page).getByRole("button", { name: "Run race" })
  await race(page).getByRole("button", { name: "Preview race" }).click()
  await expect(run).toBeEnabled()
  await refuseOnce(page)
  await run.click()
  await expect(race(page).getByRole("alert")).toHaveText(REFUSED)
  await expect(run).toBeEnabled()
  await run.click()
  await expect(race(page)).toHaveCount(0)
  expect(actions(requests)).toEqual(["validate", "start"])
})

test("the close buttons, Back and Show tasks work from the mouse and the keyboard", async ({ page }) => {
  await open(page)
  await slash(page, "/workflow deps")
  await workflow(page).getByRole("button", { name: "Back" }).press("Enter")
  await expect(workflow(page).getByRole("list", { name: "Saved workflows" })).toBeVisible()
  await workflow(page).getByRole("button", { name: "Close saved workflows" }).click()
  await expect(workflow(page)).toHaveCount(0)

  await slash(page, "/workflow")
  await workflow(page).locator('[data-workflow-name="deps"]').click()
  await expect(submit(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(submit(page)).toHaveText("Run")
  await expect(submit(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(workflow(page)).toHaveCount(0)
  // The Enter that closed the dialog is not followed by a second one for a moment (answerOnce in
  // session-dialogs/frame.tsx). A timer of the page that starts later ends later, however slow the machine is.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 350)))
  await page.getByRole("button", { name: "Show tasks" }).press("Enter")
  await expect(page.locator("[data-vector-bg-tasks-launch]")).toHaveAttribute("aria-expanded", "true")
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("#vector-bg-tasks"))).toBe(true)

  await page.getByRole("button", { name: "Race models" }).click()
  await race(page).getByRole("button", { name: "Close Race models" }).press("Enter")
  await expect(race(page)).toHaveCount(0)
})

const NARROW = { width: 480, height: 640 }

test("a narrow window holds the list, the form, the race and the notice", async ({ page }) => {
  await open(page, { engine: true })
  await page.setViewportSize(NARROW)
  const inside = async (selector: string) => {
    const box = await page.locator(selector).evaluate((element) => element.getBoundingClientRect().toJSON())
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.top).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(NARROW.width)
    expect(box.bottom).toBeLessThanOrEqual(NARROW.height)
  }
  await slash(page, "/workflow")
  await expect(workflow(page).locator('[data-workflow-name="release"]')).toBeFocused()
  await inside('[data-vxs-session-dialog="workflow"]')
  await page.keyboard.press("Enter")
  await workflow(page).getByLabel("version (required)").fill("2.0.1")
  await submit(page).click()
  await expect(submit(page)).toHaveText("Run")
  await inside('[data-vxs-session-dialog="workflow"]')
  await submit(page).click()
  await inside(STARTED)

  // The Tasks pane fills a narrow window, so the race is opened in a wide one.
  await page.setViewportSize({ width: 1360, height: 860 })
  await openRace(page)
  await page.setViewportSize(NARROW)
  await inside('[data-vxs-session-dialog="race"]')
  await lane(page, "Judge from a third lab").click()
  await expect(search(page)).toBeFocused()
  await inside("[data-vxs-picker]")
  await page.keyboard.press("Escape")
  await expect(lane(page, "Judge from a third lab")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(race(page)).toHaveCount(0)
})

for (const sidebar of [228, 383, 460])
  test(`the notice stays over the chat beside a ${sidebar} px sidebar`, async ({ page }) => {
    await open(page, {}, { sidebar })
    const message = (await composer(page).boundingBox())!
    await slash(page, "/workflow deps")
    await submit(page).click()
    await expect(submit(page)).toHaveText("Run")
    await submit(page).click()
    // One read as soon as it is there: the notice goes by itself.
    const box = await page.locator(STARTED).evaluate((element) => element.getBoundingClientRect().toJSON())
    expect(box.left).toBeGreaterThanOrEqual(sidebar)
    expect(box.right).toBeLessThanOrEqual(1360)
    expect(box.bottom).toBeLessThanOrEqual(message.y)
  })

test("the notice takes its turn with the others, one at a time, and what waited comes back", async ({ page }) => {
  await installDoorFixtures(page, { toast: true })
  await open(page)
  await page.evaluate(() =>
    (globalThis as unknown as { showVxsToast(options: Record<string, unknown>): void }).showVxsToast({
      title: "Permission required",
      persistent: true,
      actions: [{ label: "Go to session", onClick() {} }],
    }),
  )
  const seen = page.locator('[data-vxs="toast"]:visible')
  await expect(seen).toContainText("Permission required")
  await slash(page, "/workflow deps")
  await submit(page).click()
  await expect(submit(page)).toHaveText("Run")
  await submit(page).click()
  const started = page.locator(STARTED)
  await expect(started).toBeVisible()
  await expect(seen).toHaveCount(1)
  // Beside the words, as the board draws it.
  const words = (await started.locator('[data-part="content"]').boundingBox())!
  const button = (await started.getByRole("button", { name: "Show tasks" }).boundingBox())!
  expect(button.x).toBeGreaterThanOrEqual(words.x + words.width)
  await started.getByRole("button", { name: "Dismiss" }).click()
  await expect(seen).toContainText("Permission required")
  await expect(seen).toHaveCount(1)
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
