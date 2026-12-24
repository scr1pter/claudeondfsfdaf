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
import {
  answerTrustWhenAsked,
  engineGet,
  engineJSON,
  enterSession,
  playbookSite,
  token,
  vectorCli,
  writeFiles,
} from "./support"
import { signature } from "../../utils/app"

// Feature 52, Vector Playbooks: checked saved workflows (`vector-<name>`) a signed-in account lists from vectordev.ai
// and installs into the personal workflows folder, from Settings > Agents > Workflows or `vector playbooks`; once
// installed, one runs from /workflow after its plan is checked, and a repository cannot shadow the reserved name. The
// listing and install fetch https://vectordev.ai, which the run never reaches: signed out the app and the CLI say to
// sign in, and signed in (a token in VECTOR_CLI_TOKEN, the engine's own) the listing fails at the dead proxy. The
// installs go through a stand-in for the site on loopback (playbookSite), and are otherwise the product's own.

const SIGN_IN = "Sign in to Vector to see your Playbooks."

test.use({
  allowedErrors: {
    "signed out, or unreachable, the engine refuses the Playbooks listing with a 400":
      /^engine 400: GET \/experimental\/workflow\/playbooks(\?.*)?$/,
    "the browser logs that refusal as a failed resource":
      /^console error: Failed to load resource: .* 400 .*\/experimental\/workflow\/playbooks(\?.*)?\)$/,
  },
})

// Personal workflow files a test writes, removed after it even when it stops early, and whether it left the engine
// signed in, with the stand-in site it used.
const written: string[] = []
const engine: { signedIn: boolean; site?: Awaited<ReturnType<typeof playbookSite>> } = { signedIn: false }

test.afterEach(async () => {
  for (const file of written.splice(0)) rmSync(file, { force: true })
  if (engine.signedIn) await restartEngine()
  engine.signedIn = false
  await engine.site?.close()
  engine.site = undefined
})

const playbook = (title: string, marker: string) =>
  JSON.stringify({
    version: 1,
    title,
    inputs: { topic: { description: "What to read about", required: true } },
    stages: [{ id: "read", agent: "explore", prompt: `Read the docs about {{inputs.topic}} ${marker}` }],
  })

/** Vector Playbooks under Settings > Agents: a card there, and in the new design a page of their own. */
const openPlaybooks = async (page: Page) => {
  const settings = await openSettings(page, "Agents")
  if (!(await signature(page))) return settings.locator('[data-component="settings-playbooks"]')
  const link = settings.locator("[data-vxs-link-row]").filter({ hasText: "Workflow limits and Vector Playbooks" })
  await link.getByRole("button", { name: "Open", exact: true }).click()
  return settings.locator('[data-part="playbooks"]')
}

test("signed out, Settings > Agents shows Vector Playbooks and says to sign in", async ({ page }) => {
  const project = await newProject("playbooks-settings")
  await openProject(page, project)
  const card = await openPlaybooks(page)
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

// Writes a Playbook's file into the personal workflows folder by hand, not by an install.
const write = (name: string, title: string, marker: string) => {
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

test("an installed Playbook starts with /workflow at once, as the install says", async ({ page, model }) => {
  const suffix = token("p").slice(2)
  const names = { app: `vector-docs-survey-${suffix}`, cli: `vector-cli-survey-${suffix}`, hand: `vector-hand-${suffix}` }
  const folder = path.join(harness().root, "xdg/config/vector/workflows")
  const file = (name: string) => path.join(folder, `${name}.json`)
  const site = await playbookSite(`acceptance-${token("token")}`, [
    { name: names.app, version: "1.0.0", body: playbook("Survey the docs playbook", token("read-docs")) },
    { name: names.cli, version: "1.2.0", body: playbook("Survey the docs from the CLI", token("read-docs")) },
  ])
  engine.site = site
  engine.signedIn = true
  await restartEngine({ env: site.env })
  const project = await newProject("playbooks-installed")
  await openProject(page, project)

  // The owner installs one from Settings and one from the terminal.
  const card = await openPlaybooks(page)
  const row = card.locator(".settings-v2-row-modern, li").filter({ hasText: names.app })
  await expect(row).toContainText("Version 1.0.0")
  written.push(file(names.app), file(names.cli))
  await row.getByRole("button", { name: /^Install( vector-|$)/ }).click()
  await expect(row.getByText("Installed", { exact: true })).toBeVisible()
  const installed = await vectorCli(["playbooks", names.cli], project, undefined, site.env)
  expect(installed.output).toContain(`Installed ${names.cli} 1.2.0. Start it with /workflow ${names.cli}.`)
  // The account's sign-in never goes to the download host.
  expect(site.downloads()).toEqual([names.app, names.cli].map((name) => ({ path: `/${name}.json` })))
  // A file that appears beside them any other way stays held.
  write(names.hand, "A file no install wrote", token("hand"))

  const dialog = await workflowDialog(page, model, project, names.app)
  await expect(dialog.getByText(`There is no saved workflow named ${names.app}.`)).toHaveCount(0)
  // Found by its name, it is ready to fill in and check; the list behind it has both installs.
  await expect(dialog.getByText("Survey the docs playbook", { exact: true })).toBeVisible()
  await expect(dialog.getByRole("textbox", { name: /^topic/ })).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Check plan", exact: true })).toBeVisible()
  await dialog.getByRole("button", { name: "Back", exact: true }).click()
  const saved = dialog.getByRole("list", { name: "Saved workflows" })
  await expect(saved.locator(`[data-workflow-name="${names.app}"]`)).toBeVisible()
  await expect(saved.locator(`[data-workflow-name="${names.cli}"]`)).toBeVisible()
  await expect(saved.locator(`[data-workflow-name="${names.hand}"]`)).toHaveCount(0)
  const held = (await vectorCli(["trust", "prompts"], project)).output
  expect(held).not.toContain(file(names.app))
  expect(held).not.toContain(file(names.cli))
  expect(held).toContain(file(names.hand))
})

test("once approved, a Playbook runs from /workflow after its plan is checked, and a repository cannot shadow its name", async ({
  page,
  model,
}) => {
  const suffix = token("p").slice(2)
  const name = `vector-docs-survey-${suffix}`
  const shadow = `vector-shadow-${suffix}`
  const read = token("read-docs")
  const file = write(name, "Survey the docs playbook", read)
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
  const card = await openPlaybooks(page)
  await expect(card.getByRole("alert")).toBeVisible()
  await expect(card.getByRole("alert")).not.toContainText(SIGN_IN)
  const listing = await engineGet("/experimental/workflow/playbooks")
  expect(listing.status).toBe(400)
  expect(listing.text).not.toContain(SIGN_IN)
})
