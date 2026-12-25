import { existsSync } from "node:fs"
import { readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { expect, newProject, newSession, openProject, pickMode, sendPrompt, test, waitForReply } from "../helpers"
import { signature } from "../../utils/app"
import { engineJSON, git, openSessionID, toast } from "./support"

// Feature 72: git in a session. The session header's branch chip lists the project's branches, switches to one and
// creates one from the current commit; the review panel shows uncommitted changes and the branch's changes against
// main; "Commit to <branch>" commits the working tree to the current branch; a folder without git gets "Create Git
// repository". Each step is checked in the project's own git and through the engine's /vcs routes.

type FileDiff = { file: string; additions: number; deletions: number; status?: string }
type Branches = { current?: string; branches: { name: string; current: boolean }[] }

function picker(page: Page) {
  return page.locator('[data-vector-branch-picker], [data-vxs-part="branch-chip"]')
}

/** The branches the open picker lists, or the one of that name: radios of a menu, or rows in the new design. */
function listed(page: Page, name?: string) {
  const rows = page.getByRole("menuitemradio").or(page.locator('[data-vxs-part="branch-row"]'))
  return name ? rows.filter({ hasText: new RegExp(`^${name}$`) }) : rows
}

/** The branch the checkout is on is marked in the open picker. */
async function expectCurrent(page: Page, name: string, current: boolean) {
  const mark = (await signature(page)) ? "aria-current" : "aria-checked"
  await expect(listed(page, name)).toHaveAttribute(mark, `${current}`)
}

function review(page: Page) {
  return page.locator('[data-component="session-review-v2"]')
}

function row(page: Page, file: string) {
  return review(page).locator('[data-slot="session-review-v2-file-row"]', { hasText: file })
}

// A session in the project, so the page has its header and review panel.
async function openSession(page: Page, model: { text: (text: string) => Promise<unknown> }, project: string) {
  await model.text("Looked at the project.")
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, "Look at the project")
  await waitForReply(page, "Looked at the project.")
}

async function head(project: string) {
  return git(project, "rev-parse", "--abbrev-ref", "HEAD")
}

test("the branch chip lists the branches, switches to one and creates one; git and the engine follow", async ({
  page,
  model,
}) => {
  const project = await newProject("branch-picker")
  git(project, "branch", "release-notes")
  await openSession(page, model, project)
  await expect(picker(page)).toHaveAttribute("aria-label", "Branch main. Switch branch")

  // The list: both branches, main checked.
  await picker(page).click()
  const search = page
    .getByRole("textbox", { name: "Branch name" })
    .or(page.getByRole("combobox", { name: "Switch to or create a branch" }))
  await expect(search).toBeVisible()
  await expect(search).toHaveAttribute("placeholder", "Switch to or create a branch")
  await expectCurrent(page, "main", true)
  await expectCurrent(page, "release-notes", false)
  // Typing filters it.
  await search.fill("release")
  await expect(listed(page)).toHaveText(["release-notes"])

  // Switch.
  await listed(page, "release-notes").click()
  await expect(toast(page, "Switched to release-notes")).toBeVisible()
  await expect(picker(page)).toHaveAttribute("aria-label", "Branch release-notes. Switch branch")
  expect(await head(project)).toBe("release-notes")
  expect((await engineJSON<{ branch?: string }>("/vcs", project)).branch).toBe("release-notes")

  // Create: a name no branch has offers "Create branch <name>", which branches from the current commit.
  const base = git(project, "rev-parse", "HEAD")
  await picker(page).click()
  await search.fill("acceptance-topic")
  await expect(listed(page)).toHaveCount(0)
  // The new design's button keeps its words, and says what it will create in its note.
  const create = page
    .getByRole("menuitem", { name: /Create branch\s*acceptance-topic/ })
    .or(page.getByTitle("Create acceptance-topic from the current commit and switch to it"))
  await expect(create).toBeVisible()
  await create.click()
  await expect(toast(page, "Created acceptance-topic")).toBeVisible()
  await expect(toast(page, "Created acceptance-topic")).toContainText("New branch from the current commit.")
  await expect(picker(page)).toHaveAttribute("aria-label", "Branch acceptance-topic. Switch branch")
  expect(await head(project)).toBe("acceptance-topic")
  expect(git(project, "rev-parse", "HEAD")).toBe(base)
  const branches = await engineJSON<Branches>("/vcs/branches", project)
  expect(branches.current).toBe("acceptance-topic")
  expect(branches.branches.map((branch) => branch.name).toSorted()).toEqual([
    "acceptance-topic",
    "main",
    "release-notes",
  ])

  // After a reload the chip still names the branch git is on.
  await page.reload()
  await expect(picker(page)).toHaveAttribute("aria-label", "Branch acceptance-topic. Switch branch")

  // Back to main from the keyboard: type, Enter.
  await picker(page).click()
  await search.fill("main")
  await search.press("Enter")
  await expect(toast(page, "Switched to main")).toBeVisible()
  expect(await head(project)).toBe("main")
})

test("the review panel shows uncommitted and branch changes, and Commit commits them to the current branch", async ({
  page,
  model,
}) => {
  const project = await newProject("branch-commit")
  git(project, "config", "user.name", "Acceptance")
  git(project, "config", "user.email", "acceptance@example.invalid")
  git(project, "checkout", "-q", "-b", "topic")
  await writeFile(path.join(project, "NOTES.md"), "Committed on the topic branch.\n")
  git(project, "add", "NOTES.md")
  git(project, "commit", "-qm", "Add notes")
  const main = git(project, "rev-parse", "main")

  // The agent adds a file: an uncommitted change.
  const feature = "export const feature = true\n"
  await model.queue(
    { tools: [{ name: "write", input: { filePath: path.join(project, "feature.ts"), content: feature } }] },
    { text: "Added the feature flag." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Add a feature flag module")
  await waitForReply(page, "Added the feature flag.")
  await expect(picker(page)).toHaveAttribute("aria-label", "Branch topic. Switch branch")

  // Git status: the engine reports the new file, and the review panel lists it with its line count.
  expect(await engineJSON<FileDiff[]>("/vcs/status", project)).toEqual([
    expect.objectContaining({ file: "feature.ts", status: "added", additions: 1 }),
  ])
  await page.getByRole("button", { name: "Toggle review" }).click()
  await expect(review(page)).toBeVisible()
  await expect(row(page, "feature.ts")).toContainText("+1")
  await expect(row(page, "NOTES.md")).toHaveCount(0)
  await expect(review(page)).toContainText("Working tree vs HEAD, untracked files included")

  // Branch changes: what the branch adds over main.
  await review(page).locator('[data-slot="session-review-v2-summary-label"]').getByRole("button").click()
  await page.getByRole("option", { name: "Branch changes" }).click()
  await expect(row(page, "NOTES.md")).toBeVisible()
  await expect(review(page)).toContainText("Compared with the merge base on main")
  expect((await engineJSON<FileDiff[]>("/vcs/diff?mode=branch", project)).map((diff) => diff.file)).toContain(
    "NOTES.md",
  )

  // Back to the working tree, and commit it.
  await review(page).locator('[data-slot="session-review-v2-summary-label"]').getByRole("button").click()
  await page.getByRole("option", { name: "Git changes" }).click()
  await expect(row(page, "feature.ts")).toBeVisible()
  await page.getByRole("button", { name: "Commit to topic" }).first().click()
  const dialog = page.getByRole("dialog").filter({ hasText: "Commit message" })
  await expect(dialog).toContainText("commits it to the current branch")
  await expect(dialog.getByRole("textbox", { name: "Commit message" })).toHaveValue("Update feature.ts")
  await dialog.getByRole("textbox", { name: "Commit message" }).fill("Add the feature flag")
  await dialog.getByRole("button", { name: "Commit to topic" }).click()
  await expect(toast(page, "Committed to topic")).toBeVisible()

  // The commit is on topic; main has not moved; the working tree is clean and the list empty.
  expect(git(project, "log", "-1", "--format=%s", "topic")).toBe("Add the feature flag")
  expect(git(project, "show", "--name-only", "--format=", "topic")).toBe("feature.ts")
  expect(git(project, "rev-parse", "main")).toBe(main)
  expect(git(project, "status", "--porcelain")).toBe("")
  await expect(row(page, "feature.ts")).toHaveCount(0)
  expect(await engineJSON<FileDiff[]>("/vcs/status", project)).toEqual([])
  expect(await readFile(path.join(project, "feature.ts"), "utf8")).toBe(feature)

  // Commit with nothing left: the dialog cannot open, since the button is gone.
  await expect(page.getByRole("button", { name: "Commit to topic" })).toHaveCount(0)
})

test("the commit button names the branch it commits to", async ({ page, model }) => {
  const project = await newProject("commit-label")
  git(project, "checkout", "-q", "-b", "topic")
  await openSession(page, model, project)
  await writeFile(path.join(project, "README.md"), "# Changed on topic\n")
  await page.reload()
  await page.getByRole("button", { name: "Toggle review" }).click()
  await expect(row(page, "README.md")).toBeVisible()
  await expect(page.getByRole("button", { name: "Commit to topic" }).first()).toBeVisible()
})

test("a folder without git offers Create Git repository, which makes it a git repository", async ({ page, model }) => {
  const project = await newProject("no-git")
  await rm(path.join(project, ".git"), { recursive: true, force: true })
  // Such a folder's project has the file system's root as its own. The page asks for nothing there: the engine would
  // load and watch the whole disk.
  const asked: string[] = []
  page.on("request", (request) => asked.push(new URL(request.url()).searchParams.get("directory") ?? ""))
  await openSession(page, model, project)
  expect(asked).toContain(project)
  expect(asked).not.toContain("/")
  expect((await engineJSON<{ vcs?: string }>("/project/current", project)).vcs).toBeUndefined()
  await expect(picker(page)).toHaveCount(0)

  await page.getByRole("button", { name: "Toggle review" }).click()
  const empty = review(page)
    .locator('[data-slot="session-review-v2-empty-no-git"]')
    .or(page.locator('#review-panel [data-vxs="empty"]').filter({ hasText: "Create a Git repository" }))
  await expect(empty).toContainText(/No tracked changes|Track, review, and undo changes in this folder/)
  await empty.getByRole("button", { name: "Create Git repository" }).click()
  await expect(empty).toHaveCount(0)
  expect(existsSync(path.join(project, ".git"))).toBe(true)
  expect(git(project, "rev-parse", "--is-inside-work-tree")).toBe("true")
  expect((await engineJSON<{ vcs?: string }>("/project/current", project)).vcs).toBe("git")

  // After a reload the panel, still open, offers git's views, and the new file shows as an uncommitted change.
  await page.reload()
  await review(page).locator('[data-slot="session-review-v2-summary-label"]').getByRole("button").click()
  await expect(page.getByRole("option", { name: "Git changes" })).toBeVisible()
  await page.getByRole("option", { name: "Git changes" }).click()
  await expect(row(page, "README.md")).toBeVisible()
})

test("a folder without git runs its session there, also after Local repository is chosen", async ({ page, model }) => {
  const project = await newProject("no-git-local")
  await rm(path.join(project, ".git"), { recursive: true, force: true })
  const asked: string[] = []
  page.on("request", (request) => asked.push(new URL(request.url()).searchParams.get("directory") ?? ""))
  await openProject(page, project)
  await newSession(page)

  // Run session in: the folder is the local one from the start, and choosing it again keeps it. The new design has the
  // choice in the menu of the branch. This folder has none, so there is nothing to choose, also after the test above
  // has made another folder a repository without a commit.
  const menu = page.getByRole("button", { name: "Local", exact: true }).and(page.locator("[aria-haspopup]"))
  const now = await signature(page)
  if (now) await expect(page.locator('[data-chip="branch"]')).toHaveCount(0)
  if (!now) {
    await menu.click()
    await page.getByRole("menuitem", { name: "Local repository", exact: true }).click()
    await expect(menu).toBeVisible()
  }
  await model.text("Working in the folder.")
  await sendPrompt(page, "Work in this folder")
  await waitForReply(page, "Working in the folder.")
  const session = await engineJSON<{ directory: string }>(`/session/${await openSessionID(page)}`)
  expect(session.directory).toBe(project)
  expect(asked).toContain(project)
  expect(asked).not.toContain("/")
})
