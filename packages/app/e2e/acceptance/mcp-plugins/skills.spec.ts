import { rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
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
} from "../helpers"
import {
  enterSession,
  allText,
  answerTrustWhenAsked,
  engineGet,
  engineJSON,
  toolNames,
  token,
  vectorCli,
  writeFiles,
} from "./support"
import { closeSettings } from "../../utils/app"

// Feature 51, skills. Discovered skills are SKILL.md files: a trusted project's .vector/skills, the user's ~/.agents
// and ~/.claude skills, and config folders. Each is a slash command marked "skill" and a skill the model loads through
// the skill tool. A skill outside the repository that appeared or changed since the owner last approved the prompt
// files waits for `vector trust prompts approve`. Learned skills come from Vector's memory: a draft (here imported from
// a file, as a user brings one from another computer) waits in Settings > Memory > Skills for review, and once
// approved the agent may load it.

type SkillInfo = { name: string; description: string; location: string }

const skillFile = (name: string, marker: string) =>
  [
    "---",
    `name: ${name}`,
    "description: Check a release before it ships",
    "---",
    "",
    "# Release check",
    "",
    `${marker}: walk the release checklist, then report what is missing.`,
    "",
  ].join("\n")

// Skill folders a test writes into the run's HOME, and memory files it imports, removed after the file even when a test
// stops early.
const written: string[] = []
const writtenFiles: string[] = []

test.afterAll(() => {
  for (const folder of written) rmSync(folder, { recursive: true, force: true })
  for (const file of writtenFiles) rmSync(file, { force: true })
})

const skillNames = async (directory: string) =>
  (await engineJSON<SkillInfo[]>("/skill", directory)).map((skill) => skill.name)

test("a trusted project's skill is a slash command marked skill, and the model loads it with the skill tool", async ({
  page,
  model,
}) => {
  const marker = token("RELEASE-SKILL")
  const project = await newProject("skills-project")
  await writeFiles(project, { ".vector/skills/release-check/SKILL.md": skillFile("release-check", marker) })
  const trust = await answerTrustWhenAsked(page, "trust")
  await openProject(page, project)
  await enterSession(page)
  await trust.answered()
  await expect.poll(() => skillNames(project)).toContain("release-check")
  const found = (await engineJSON<SkillInfo[]>("/skill", project)).find((skill) => skill.name === "release-check")
  // Read from the trusted snapshot of the repository's files, so a change after trust is not loaded.
  expect(found?.location.endsWith(path.join(project, ".vector/skills/release-check/SKILL.md"))).toBe(true)

  await composer(page).click()
  await page.keyboard.type("/release")
  const item = page.locator('[data-slash-id="custom.release-check"]')
  await expect(item).toContainText("/release-check")
  await expect(item).toContainText("Check a release before it ships")
  await expect(item).toContainText(/skill/i)
  await item.click()
  await expect(composer(page)).toContainText("/release-check")
  await model.text("The release checklist is complete.")
  await page.keyboard.type("v2.1")
  await page.keyboard.press("Enter")
  await waitForReply(page, "The release checklist is complete.")
  // The command sends the skill's instructions.
  expect(lastUserText((await model.chats())[0].body)).toContain(`${marker}: walk the release checklist`)

  // The model can load it on its own through the skill tool, which returns its content.
  await model.tool("skill", { name: "release-check" }, "Loaded the release skill.")
  await sendPrompt(page, "Load the release check skill before you answer")
  await waitForReply(page, "Loaded the release skill.")
  const [, ask, after] = await model.chats()
  expect(toolNames(ask)).toContain("skill")
  expect(allText(after)).toContain('<skill_content name="release-check">')
  expect(allText(after)).toContain(`${marker}: walk the release checklist`)
})

test("an untrusted project's skill is neither loaded nor offered", async ({ page }) => {
  const project = await newProject("skills-untrusted")
  await writeFiles(project, { ".vector/skills/release-check/SKILL.md": skillFile("release-check", token("UNTRUSTED")) })
  const trust = await answerTrustWhenAsked(page, "not now")
  await openProject(page, project)
  await enterSession(page)
  await trust.answered()
  expect(await skillNames(project)).not.toContain("release-check")
  await composer(page).click()
  await page.keyboard.type("/release-check")
  await expect(page.locator('[data-slash-id="custom.release-check"]')).toHaveCount(0)
})

test("a skill that appears in ~/.agents/skills waits for `vector trust prompts approve`, then loads from the next start", async ({
  page,
}) => {
  const home = path.join(harness().root, "home")
  const first = `agents-first-${token("a").slice(2)}`
  const later = `agents-later-${token("b").slice(2)}`
  const folder = (name: string) => path.join(home, ".agents/skills", name)
  written.push(folder(first), folder(later))
  await writeFiles(home, { [`.agents/skills/${first}/SKILL.md`]: skillFile(first, token("FIRST")) })
  // An engine start records the folder as the owner had it.
  const seen = await newProject("skills-agents-seen")
  await skillNames(seen)

  // A skill that appears after that is held until the owner approves it.
  await writeFiles(home, { [`.agents/skills/${later}/SKILL.md`]: skillFile(later, token("LATER")) })
  const project = await newProject("skills-agents")
  expect(await skillNames(project)).not.toContain(later)
  const held = await vectorCli(["trust", "prompts"], project)
  expect(held.code).toBe(0)
  expect(held.output).toContain(path.join(folder(later), "SKILL.md"))
  expect(held.output).toContain("vector trust prompts approve")

  const approved = await vectorCli(["trust", "prompts", "approve"], project)
  expect(approved.code).toBe(0)
  expect(approved.output).toContain("Approved")
  expect(approved.output).toContain(path.join(folder(later), "SKILL.md"))
  const none = await vectorCli(["trust", "prompts"], project)
  expect(none.output).toContain("No prompt files outside this repository are waiting for your approval.")

  await restartEngine()
  const reopened = await newProject("skills-agents-approved")
  expect(await skillNames(reopened)).toContain(later)
  await openProject(page, reopened)
  await enterSession(page)
  await composer(page).click()
  await page.keyboard.type(`/${later}`)
  await expect(page.locator(`[data-slash-id="custom.${later}"]`)).toContainText(/skill/i)
})

// A learned skill as an export from another computer brings it: imported from Settings > Memory, it waits under Needs
// review; Approve puts it in use. Returns the Memory settings on the Skills tab and the skill's row.
const approveLearned = async (page: Page, project: string, name: string) => {
  const file = path.join(harness().root, "tmp", `${name}.md`)
  writtenFiles.push(file)
  writeFileSync(
    file,
    [
      "## Skills",
      "",
      `### ${name}`,
      "",
      "When bun typecheck fails in src: steps that made it pass here before.",
      "",
      "- checks: `bun typecheck`",
      "- commands: `git diff src`",
      "- paths: `src/a.ts`",
      "",
      "```markdown",
      "## Steps",
      "1. Run `bun typecheck`.",
      "2. Read src/a.ts and fix the type.",
      "```",
      "",
    ].join("\n"),
  )
  const settings = await openSettings(page, "Memory")
  await settings.getByLabel("Import memory from a file").setInputFiles(file)
  await expect(settings.getByRole("status").filter({ hasText: /\S/, visible: true }).first()).toBeVisible()
  await settings.getByRole("tablist", { name: "Memory sections" }).getByRole("tab", { name: "Skills" }).click()
  const row = settings.locator(SKILL).filter({ hasText: name })
  await expect(skillIn(settings, "Needs review", name)).toBeVisible()
  await expect(about(row, "When bun typecheck fails in src")).toBeVisible()
  await act(row, "Approve")
  await expect(settings.getByText("Approved. The agent may load it.")).toBeVisible()
  await expect(skillIn(settings, "In use", name)).toBeVisible()
  await expect.poll(async () => (await engineGet("/memory/skills", project)).text).toContain(name)
  return { settings, row }
}

/** A learned skill: a row in the old design, a draft or an item of a list in the new one. */
const SKILL = '[data-component="settings-memory-skill"], [data-brain="draft"], [data-brain="item"]'

const skillIn = (settings: Locator, title: string, name: string) =>
  settings
    .locator('[data-component="settings-memory-skill-section"]')
    .filter({ hasText: title })
    .or(settings.locator(`[data-brain="caption"]:has-text("${title}") + [data-brain]`))
    .locator(SKILL)
    .filter({ hasText: name })

/** What a skill is for: a line of its row, or the note on its name in the new design. */
const about = (skill: Locator, text: string) => skill.getByText(text).or(skill.getByTitle(text)).first()

/** One of a skill's actions: a button of its row, or an entry of its menu in the new design once it is in use. */
const act = async (skill: Locator, name: string) => {
  const more = skill.getByRole("button", { name: /^More actions for/ })
  await expect(skill).toBeVisible()
  if (!(await more.isVisible())) return skill.getByRole("button", { name, exact: true }).click()
  await more.click()
  await skill.page().getByRole("menuitem", { name: new RegExp(`^${name}…?$`) }).click()
}

// Bug (minor): once a learned skill the agent used is forgotten, the transcript's learned chip (features/memory/
// learned-chip.tsx `entries`) reads it again with GET /memory/skills/<id>, and the engine answers 400 instead of a not
// found the chip could expect; the chip drops it (throwOnError: false), but the page logs a failed request.
// Repro: approve a learned skill, let a turn load it, then Forget it in Settings > Memory > Skills: the console shows
// "Failed to load resource: ... 400 (Bad Request)" for /memory/skills/<id>.
test.describe("a learned skill", () => {
  test.use({
    allowedErrors: {
      "the learned chip rereads the forgotten skill (reported bug)": /\/memory\/skills\/[A-Za-z0-9_]+\?directory=/,
    },
  })

  test("a learned skill waits for review in Settings > Memory > Skills; approved, edited, archived and restored, the agent loads it, and Forget removes it", async ({
    page,
    model,
  }) => {
    const name = `learned-acceptance-${token("x").slice(2)}`
    const project = await newProject("skills-learned")
    await openProject(page, project)
    await enterSession(page)
    const { settings, row } = await approveLearned(page, project, name)

    // Edit saves a new version, which the agent loads from now on.
    await act(row, "Edit")
    await row.getByLabel(/^(Edit the skill's description|Description)$/).fill("When the typecheck of src fails, an edited description.")
    await row.getByRole("button", { name: "Save", exact: true }).click()
    await expect(settings.getByText("Saved your edit as a new version.")).toBeVisible()
    await expect(about(row, "an edited description")).toBeVisible()
    await expect(row).toContainText("v2")
    await expect.poll(async () => (await engineGet("/memory/skills", project)).text).toContain("an edited description")

    // Archive puts it away; Restore brings it back into use.
    await act(row, "Archive")
    await expect(settings.getByText("Archived. Restore it any time.")).toBeVisible()
    await expect(skillIn(settings, "Archived and shared", name)).toBeVisible()
    await act(row, "Restore")
    await expect(settings.getByText("Restored.")).toBeVisible()
    await expect(skillIn(settings, "In use", name)).toBeVisible()
    await closeSettings(page)

    // A session's first step lists it for a request it bears on; the model loads it with the skill tool and gets its
    // steps.
    await model.tool("skill", { name }, "Loaded the learned typecheck skill.")
    await sendPrompt(page, "bun typecheck fails in src: what made it pass here before?")
    await waitForReply(page, "Loaded the learned typecheck skill.")
    const [ask, after] = await model.chats()
    expect(allText(ask)).toContain(name)
    expect(allText(after)).toContain("Read src/a.ts and fix the type.")

    // Forget removes every version.
    const again = await openSettings(page, "Memory")
    await again.getByRole("tablist", { name: "Memory sections" }).getByRole("tab", { name: "Skills" }).click()
    const forget = again.locator(SKILL).filter({ hasText: name })
    await act(forget, "Forget")
    await expect(forget).toContainText("Forget every version of this skill?")
    await forget.getByRole("button", { name: "Forget", exact: true }).click()
    await expect(again.getByText("Forgotten.")).toBeVisible()
    await expect(forget).toHaveCount(0)
    await expect.poll(async () => (await engineGet("/memory/skills", project)).text).not.toContain(name)
  })
})

test("Undo latest version after an edit puts the version the edit replaced back in use", async ({ page }) => {
  const name = `learned-undo-${token("x").slice(2)}`
  const project = await newProject("skills-learned-undo")
  await openProject(page, project)
  const { settings, row } = await approveLearned(page, project, name)
  await act(row, "Edit")
  await row.getByLabel(/^(Edit the skill's description|Description)$/).fill("When the typecheck of src fails, an edited description.")
  await row.getByRole("button", { name: "Save", exact: true }).click()
  await expect(settings.getByText("Saved your edit as a new version.")).toBeVisible()
  await expect(row).toContainText("v2")

  await act(row, "Undo latest version")
  await expect(settings.getByText(/^Undone\./)).toBeVisible()
  await expect(
    about(skillIn(settings, "In use", name), "When bun typecheck fails in src: steps that made it pass here before."),
  ).toBeVisible()
  await expect
    .poll(async () => (await engineGet("/memory/skills", project)).text)
    .toContain("When bun typecheck fails in src: steps that made it pass here before.")
})

test("Undo latest version after an earlier version is restored puts the edit it replaced back in use", async ({
  page,
}) => {
  const name = `learned-restore-${token("x").slice(2)}`
  const project = await newProject("skills-learned-restore")
  await openProject(page, project)
  const { settings, row } = await approveLearned(page, project, name)
  await act(row, "Edit")
  await row.getByLabel(/^(Edit the skill's description|Description)$/).fill("When the typecheck of src fails, an edited description.")
  await row.getByRole("button", { name: "Save", exact: true }).click()
  await expect(settings.getByText("Saved your edit as a new version.")).toBeVisible()

  await act(row, "Versions")
  await row.getByRole("button", { name: /^Restore( version 1)?$/ }).click()
  await expect(settings.getByText("Restored version 1 as a new version.")).toBeVisible()
  await expect(about(row, "steps that made it pass here before.")).toBeVisible()

  await act(row, "Undo latest version")
  await expect(settings.getByText(/^Undone\./)).toBeVisible()
  await expect(about(skillIn(settings, "In use", name), "an edited description")).toBeVisible()
  await expect.poll(async () => (await engineGet("/memory/skills", project)).text).toContain("an edited description")
})
