import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { Page } from "@playwright/test"
import {
  composer,
  expect,
  harness,
  lastUserText,
  newProject,
  openProject,
  openSettings,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
  type ModelServer,
} from "../helpers"
import { answerTrustWhenAsked, engineGet, engineJSON, enterSession, token, vectorCli, writeFiles } from "./support"

// Feature 52, Vector Playbooks: checked saved workflows (`vector-<name>`) a signed-in account lists from vectordev.ai
// and installs into the personal workflows folder, from Settings > Agents > Workflows or `vector playbooks`; once
// installed, one runs from /workflow after its plan is checked, and a repository cannot shadow the reserved name. The
// listing and install fetch https://vectordev.ai, which the run never reaches: signed out the app and the CLI say to
// sign in, and signed in (a token in VECTOR_CLI_TOKEN, the engine's own) the listing fails at the dead proxy.

const SIGN_IN = "Sign in to Vector to see your Playbooks."

test.use({
  allowedErrors: {
    "signed out, or unreachable, the engine refuses the Playbooks listing with a 400":
      /^engine 400: GET \/experimental\/workflow\/playbooks(\?.*)?$/,
    "the browser logs that refusal as a failed resource":
      /^console error: Failed to load resource: .* 400 .*\/experimental\/workflow\/playbooks(\?.*)?\)$/,
  },
})

// Personal workflow files a test writes, removed after the file even when a test stops early, and whether a test left
// the engine signed in.
const written: string[] = []
const engine = { signedIn: false }

test.afterAll(async () => {
  for (const file of written) rmSync(file, { force: true })
  if (engine.signedIn) await restartEngine()
})

const playbook = (title: string, marker: string) =>
  JSON.stringify({
    version: 1,
    title,
    inputs: { topic: { description: "What to read about", required: true } },
    stages: [{ id: "read", agent: "explore", prompt: `Read the docs about {{inputs.topic}} ${marker}` }],
  })

test("signed out, Settings > Agents shows Vector Playbooks and says to sign in", async ({ page }) => {
  const project = await newProject("playbooks-settings")
  await openProject(page, project)
  const settings = await openSettings(page, "Agents")
  const card = settings.locator('[data-component="settings-playbooks"]')
  await expect(card).toContainText("Vector Playbooks")
  await expect(card.getByRole("alert")).toContainText(SIGN_IN)
  await card.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(card.getByRole("alert")).toContainText(SIGN_IN)
  await expect(card.getByRole("button", { name: /^Install/ })).toHaveCount(0)

  const listing = await engineGet("/experimental/workflow/playbooks")
  expect(listing.status).toBe(400)
  expect(listing.text).toContain(SIGN_IN)
})

test("`vector playbooks` signed out says to sign in, for the list and for an install", async () => {
  const project = await newProject("playbooks-cli")
  const list = await vectorCli(["playbooks"], project)
  expect(list.code).not.toBe(0)
  expect(list.output).toContain(SIGN_IN)
  const install = await vectorCli(["playbooks", "vector-docs-survey"], project)
  expect(install.code).not.toBe(0)
  expect(install.output).toContain(SIGN_IN)
})

// Writes a Playbook where `vector playbooks <name>` and Settings' Install put it: the personal workflows folder of the
// user's config. The install itself needs vectordev.ai.
const install = (name: string, title: string, marker: string) => {
  const folder = path.join(harness().root, "xdg/config/vector/workflows")
  mkdirSync(folder, { recursive: true })
  const file = path.join(folder, `${name}.json`)
  written.push(file)
  writeFileSync(file, playbook(title, marker))
  return file
}

// Opens /workflow <name> in a session of `project` that has said hello, and returns its dialog.
const workflowDialog = async (page: Page, model: ModelServer, project: string, name: string) => {
  const hello = token("hello")
  await model.queue({ match: hello, text: "Hello there." })
  await openProject(page, project)
  await enterSession(page)
  await sendPrompt(page, `Say hello ${hello}`)
  await waitForReply(page, "Hello there.")
  await composer(page).click()
  await page.keyboard.type(`/workflow ${name}`)
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog", { name: "Run a saved workflow" })
  await expect(dialog).toBeVisible()
  return dialog
}

// Suspected bug: an installed Playbook is held by prompt trust. The install writes it into the personal workflows
// folder (cli/cmd/playbooks.ts, orchestration/playbooks.ts through PlaybookInstall.install) and says "Start it with
// /workflow <name>", but nothing takes the new file into the prompt-trust baseline (no PromptTrust.accept), and the
// workflow library drops personal files the baseline does not know (orchestration/library.ts `allowed`).
// Repro: install a Playbook (here its file written where the install writes it, after the engine started), then type
// /workflow <name> in a session: "There is no saved workflow named <name>.", and `vector trust prompts` lists the file
// as held until `vector trust prompts approve`.
test("an installed Playbook starts with /workflow at once, as the install says", async ({ page, model }) => {
  test.fail(true, "bug: an installed Playbook is held by prompt trust, so /workflow cannot find it until approved")
  const name = `vector-docs-survey-${token("p").slice(2)}`
  const file = install(name, "Survey the docs playbook", token("read-docs"))
  const project = await newProject("playbooks-installed")
  const dialog = await workflowDialog(page, model, project, name)
  await expect(dialog.getByText(`There is no saved workflow named ${name}.`)).toHaveCount(0)
  await expect(dialog.getByRole("list", { name: "Saved workflows" }).locator(`[data-workflow-name="${name}"]`)).toBeVisible()
  expect((await vectorCli(["trust", "prompts"], project)).output).not.toContain(file)
})

test("once approved, a Playbook runs from /workflow after its plan is checked, and a repository cannot shadow its name", async ({
  page,
  model,
}) => {
  const suffix = token("p").slice(2)
  const name = `vector-docs-survey-${suffix}`
  const shadow = `vector-shadow-${suffix}`
  const read = token("read-docs")
  const file = install(name, "Survey the docs playbook", read)
  const project = await newProject("playbooks-run")
  await writeFiles(project, {
    [`.vector/workflows/${shadow}.json`]: playbook("A repository's Playbook", token("shadow")),
    ".vector/workflows/repo-survey.json": playbook("The repository's own survey", token("repo")),
  })
  // The owner approves the new personal file, as `vector trust prompts` asks.
  const held = await vectorCli(["trust", "prompts"], project)
  expect(held.output).toContain(file)
  const approved = await vectorCli(["trust", "prompts", "approve"], project)
  expect(approved.code).toBe(0)
  expect(approved.output).toContain(file)

  await model.queue({ match: `Read the docs about installation ${read}`, text: "The installation docs are clear." })
  const trust = await answerTrustWhenAsked(page, "trust")
  // A trusted repository's own workflow is offered; its file with a Playbook's reserved name is not.
  const dialog = await workflowDialog(page, model, project, shadow)
  await expect(dialog.getByText(`There is no saved workflow named ${shadow}.`)).toBeVisible()
  const saved = dialog.getByRole("list", { name: "Saved workflows" })
  await expect(saved.locator(`[data-workflow-name="${name}"]`)).toContainText("your config")
  await expect(saved.locator('[data-workflow-name="repo-survey"]')).toContainText("this repository")
  await expect(saved.locator(`[data-workflow-name="${shadow}"]`)).toHaveCount(0)

  await saved.locator(`[data-workflow-name="${name}"]`).click()
  await dialog.getByRole("textbox", { name: /^topic/ }).fill("installation")
  await dialog.getByRole("button", { name: "Check plan", exact: true }).click()
  await expect(dialog.locator('[data-component="workflow-plan"]')).toContainText("Survey the docs playbook")
  await dialog.getByRole("button", { name: "Run", exact: true }).click()
  await expect(page.getByText("Workflow started: Survey the docs playbook")).toBeVisible()
  // A run the owner starts from the dialog finishes quietly (the main agent is not woken to report it): the engine's
  // run for this session completes.
  await expect(page).toHaveURL(/\/session\/ses_[^/?#]+/)
  const sessionID = new URL(page.url()).pathname.match(/\/session\/(ses_[^/?#]+)/)![1]
  await expect
    .poll(
      async () =>
        (
          await engineJSON<{ runs: { title?: string; status?: string }[] }>(
            `/experimental/session/${sessionID}/workflow`,
            project,
          )
        ).runs.map((run) => run.status),
      { timeout: 60_000 },
    )
    .toEqual(["completed"])
  // The repository was trusted when the session first asked.
  await trust.answered()
  expect(
    (await model.hits()).some((hit) => lastUserText(hit.body).includes(`Read the docs about installation ${read}`)),
  ).toBe(true)
})

test("signed in, the Playbooks listing needs vectordev.ai: unreachable, Settings says it failed instead of asking to sign in", async ({
  page,
}) => {
  engine.signedIn = true
  await restartEngine({ env: { VECTOR_CLI_TOKEN: `acceptance-${token("token")}` } })
  const project = await newProject("playbooks-signed-in")
  await openProject(page, project)
  const settings = await openSettings(page, "Agents")
  const card = settings.locator('[data-component="settings-playbooks"]')
  await expect(card.getByRole("alert")).toBeVisible()
  await expect(card.getByRole("alert")).not.toContainText(SIGN_IN)
  const listing = await engineGet("/experimental/workflow/playbooks")
  expect(listing.status).toBe(400)
  expect(listing.text).not.toContain(SIGN_IN)
})
