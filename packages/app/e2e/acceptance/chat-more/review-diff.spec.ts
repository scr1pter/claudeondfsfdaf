import { spawnSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import {
  README,
  composer,
  expect,
  lastUserText,
  newProject,
  newSession,
  openProject,
  pickMode,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"
import { engineJSON, openSessionID, sessionMessages } from "./support"

// Feature 11: the changes (review) panel. "Toggle review" opens the list of what changed in the project with each
// file's added and removed lines; a row opens the file's diff, a line of it takes a comment that goes to the agent with
// the next prompt, the panel switches between the working tree and the last turn, and "Commit to main" commits it.

const GREETING = "export function greeting(name: string) {\n  return `Hello, ${name}`\n}\n"

type FileDiff = { file: string; additions: number; deletions: number; status?: string }

function review(page: Page) {
  return page.locator('[data-component="session-review-v2"]')
}

function row(page: Page, file: string) {
  return review(page).locator('[data-slot="session-review-v2-file-row"]', { hasText: file })
}

// The agent reads the README, then adds a module and edits the README in one step.
async function agentChanges(page: Page, model: { queue: (...replies: object[]) => Promise<void> }, project: string) {
  const readme = path.join(project, "README.md")
  await model.queue(
    { tools: [{ name: "read", input: { filePath: readme } }] },
    {
      tools: [
        { name: "write", input: { filePath: path.join(project, "src/greeting.ts"), content: GREETING } },
        { name: "edit", input: { filePath: readme, oldString: "reads this file", newString: "edits this file" } },
      ],
    },
    { text: "Added the greeting module and updated the README." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Add a greeting module under src and update the README to say so")
  await waitForReply(page, "Added the greeting module and updated the README.")
  expect(await readFile(readme, "utf8")).toBe(README.replace("reads this file", "edits this file"))
  expect(await readFile(path.join(project, "src/greeting.ts"), "utf8")).toBe(GREETING)
}

test("the review panel lists what the agent changed, with line counts and each file's diff", async ({ page, model }) => {
  const project = await newProject("review-diff")
  await agentChanges(page, model, project)
  const sessionID = await openSessionID(page)

  await page.getByRole("button", { name: "Toggle review" }).click()
  await expect(review(page)).toBeVisible()
  await expect(row(page, "greeting.ts")).toContainText("+3")
  await expect(row(page, "greeting.ts")).toContainText("−0")
  await expect(row(page, "README.md")).toContainText("+1")
  await expect(row(page, "README.md")).toContainText("−1")

  // A row shows a snippet of its change; the snippet opens the whole diff.
  await row(page, "README.md").click()
  const snippet = review(page).locator('[data-slot="session-review-v2-snippet"]')
  await expect(snippet).toContainText("The scripted model edits this file in the acceptance suite.")
  await snippet.click()
  const diff = review(page).locator('[data-component="file"][data-mode="diff"]')
  await expect(diff).toBeVisible()
  await expect(diff.getByText("The scripted model edits this file in the acceptance suite.", { exact: true })).toBeVisible()

  // What the panel shows is the engine's own view of the working tree and of the session.
  const git = await engineJSON<FileDiff[]>(`/vcs/diff?mode=git`, project)
  expect(git.map((item) => [item.file, item.additions, item.deletions]).sort()).toEqual([
    ["README.md", 1, 1],
    ["src/greeting.ts", 3, 0],
  ])
  // The session keeps what each prompt's turn changed with that prompt.
  const user = (await sessionMessages(sessionID)).find((message) => message.info.role === "user")
  const turn = await engineJSON<FileDiff[]>(`/session/${sessionID}/diff?messageID=${user?.info.id}`, project)
  expect(turn.map((item) => item.file).sort()).toEqual(["README.md", "src/greeting.ts"])

  // The last turn's changes are the same two files here.
  await page.getByRole("button", { name: "Back to Changes" }).click()
  const summary = review(page).locator('[data-slot="session-review-v2-summary-label"]')
  await expect(summary).toHaveText("2 files changed")
  await summary.getByRole("button", { name: "2 files changed" }).click()
  await page.getByRole("option", { name: "Last turn changes" }).click()
  await expect(summary).toHaveText("2 files changed last turn")
  await expect(row(page, "greeting.ts")).toContainText("+3")
  await expect(row(page, "README.md")).toContainText("+1")
})

test("a comment on a line of the diff goes to the agent with the next prompt", async ({ page, model }) => {
  const project = await newProject("review-comment")
  await agentChanges(page, model, project)
  await page.getByRole("button", { name: "Toggle review" }).click()
  await row(page, "README.md").click()
  await review(page).locator('[data-slot="session-review-v2-snippet"]').click()
  const line = review(page).getByText("The scripted model edits this file in the acceptance suite.", { exact: true })
  await line.click()
  await review(page).getByRole("textbox").fill("Name the suite this refers to.")
  await review(page)
    .locator('[data-component="line-comment-v2"][data-variant="editor"]')
    .getByRole("button", { name: "Comment", exact: true })
    .click()
  await expect(review(page).getByText("Name the suite this refers to.", { exact: true })).toBeVisible()

  // The comment waits beside the composer, pointing at the line.
  await page.getByRole("button", { name: "Toggle review" }).click()
  const chip = page.getByText("Name the suite this refers to.", { exact: true }).last()
  await expect(chip).toBeVisible()
  await expect(chip.locator("..")).toContainText("README.md:3")

  await model.text("I will name the acceptance suite in the README.")
  await composer(page).click()
  await sendPrompt(page, "Please address my review comment")
  await waitForReply(page, "I will name the acceptance suite in the README.")
  const chats = await model.chats()
  const prompt = lastUserText(chats.at(-1)!.body)
  expect(prompt).toContain("Please address my review comment")
  expect(prompt).toContain(
    "The user made the following comment regarding line 3 of README.md: Name the suite this refers to.",
  )
})

test("Commit to main commits the reviewed changes and empties the list", async ({ page, model }) => {
  const project = await newProject("review-commit")
  // The user's own git identity, as a real checkout would have it.
  spawnSync("git", ["config", "user.name", "Acceptance"], { cwd: project })
  spawnSync("git", ["config", "user.email", "acceptance@example.invalid"], { cwd: project })
  await agentChanges(page, model, project)
  await page.getByRole("button", { name: "Toggle review" }).click()
  await expect(row(page, "README.md")).toBeVisible()
  await page.getByRole("button", { name: "Commit to main" }).first().click()

  const dialog = page.getByRole("dialog").filter({ hasText: "Commit to main" })
  await expect(dialog.getByRole("textbox", { name: "Commit message" })).toHaveValue("Update 2 files")
  await dialog.getByRole("textbox", { name: "Commit message" }).fill("Add the greeting module")
  await dialog.getByRole("button", { name: "Commit to main" }).click()
  await expect(page.getByText("Committed to main", { exact: true })).toBeVisible()

  const log = spawnSync("git", ["log", "-1", "--format=%s", "--name-only"], { cwd: project, encoding: "utf8" })
  expect(log.stdout.split("\n").filter(Boolean)).toEqual(["Add the greeting module", "README.md", "src/greeting.ts"])
  expect(spawnSync("git", ["status", "--porcelain"], { cwd: project, encoding: "utf8" }).stdout).toBe("")
  await expect(row(page, "README.md")).toHaveCount(0)
  expect(await engineJSON<FileDiff[]>(`/vcs/diff?mode=git`, project)).toEqual([])
})
