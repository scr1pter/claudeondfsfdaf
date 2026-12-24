import { existsSync } from "node:fs"
import { readFile, realpath, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { expect, newProject, newSession, openProject, sendPrompt, test, waitForReply } from "../helpers"
import { signature } from "../../utils/app"
import { engineJSON, engineSend, git, openSessionID, toast } from "./support"

// Feature 73: workspaces, git worktrees of a project. The new-session page's "Run session in" menu runs a session in
// the project ("Local"), in a "New workspace" made for it, or in an existing one ("Workspace…"). The engine keeps them
// under its data folder and lists them at /experimental/worktree; its reset puts one back on the default branch and its
// delete removes it. The specs check the worktree in git and on disk, and which folder the session's turn ran in.

type Worktree = { name: string; branch?: string; directory: string }

// The menu's button carries the choice as its name. The sidebar has a "New workspace" button too, which opens no menu.
function workspaceMenu(page: Page, label: string) {
  return page.getByRole("button", { name: label, exact: true }).and(page.locator("[aria-haspopup]"))
}

/**
 * Chooses where the new session runs: the menu "Run session in", or in the new design the menu of the branch's chip,
 * which calls a workspace a worktree and lists the ones there are beside it.
 */
async function runIn(page: Page, place: string) {
  if (await signature(page)) {
    await page.locator('[data-chip="branch"]').click()
    const row = page.getByRole("menuitemradio", { name: place === "New workspace" ? "New worktree…" : place, exact: true })
    await row.click()
    await expect(row).toBeHidden()
    // The choice is there when the menu opens again.
    await page.locator('[data-chip="branch"]').click()
    await expect(row).toBeChecked()
    return page.keyboard.press("Escape")
  }
  await workspaceMenu(page, "Local").click()
  await expect(page.getByText("Run session in")).toBeVisible()
  if (place !== "New workspace") await page.getByRole("menuitem", { name: "Workspace…" }).hover()
  await page.getByRole("menuitem", { name: place, exact: true }).click()
  await expect(workspaceMenu(page, place)).toBeVisible()
}

async function sessionDirectory(page: Page) {
  return (await engineJSON<{ directory: string }>(`/session/${await openSessionID(page)}`)).directory
}

async function worktrees(project: string) {
  return Promise.all((await engineJSON<string[]>("/experimental/worktree", project)).map((dir) => realpath(dir)))
}

test("New workspace runs the session in a git worktree of its own, which the next session can pick", async ({
  page,
  model,
}) => {
  const project = await newProject("workspaces")
  expect(await engineJSON<string[]>("/experimental/worktree", project)).toEqual([])
  await model.queue({ text: "Working in the new workspace." }, { text: "Back in the same workspace." })
  await openProject(page, project)
  await newSession(page)

  // Run session in: New workspace.
  await runIn(page, "New workspace")
  await sendPrompt(page, "Work in a workspace of your own")
  await waitForReply(page, "Working in the new workspace.")

  // The session runs in a new worktree of the project, on a branch of its own, with the project's files.
  const directory = await realpath(await sessionDirectory(page))
  expect(directory).not.toBe(await realpath(project))
  expect(await worktrees(project)).toEqual([directory])
  expect(git(project, "worktree", "list", "--porcelain")).toContain(`worktree ${directory}`)
  expect(await readFile(path.join(directory, "README.md"), "utf8")).toBe(
    await readFile(path.join(project, "README.md"), "utf8"),
  )
  expect(git(directory, "rev-parse", "--abbrev-ref", "HEAD")).not.toBe("main")
  // The model's turn was told to work there.
  const chats = await model.chats()
  expect(JSON.stringify(chats[0].body)).toContain(directory)

  // A later session picks it from Workspace… and runs there too.
  await openProject(page, project)
  await newSession(page)
  await runIn(page, path.basename(directory))
  await sendPrompt(page, "Carry on in the same workspace")
  await waitForReply(page, "Back in the same workspace.")
  expect(await realpath(await sessionDirectory(page))).toBe(directory)
  expect(await worktrees(project)).toEqual([directory])
})

test("the engine resets a workspace to the default branch and deletes it", async () => {
  const project = await newProject("workspace-reset")
  const created = await engineSend<Worktree>("POST", "/experimental/worktree", { name: "reset-me" }, project)
  // The worktree is ready once its checkout has the project's files.
  await expect.poll(() => existsSync(path.join(created.directory, "README.md"))).toBe(true)

  // Work in it: a change and a commit of its own.
  git(created.directory, "commit", "--allow-empty", "-qm", "Work in the workspace")
  await writeFile(path.join(created.directory, "scratch.txt"), "left over\n")
  expect(git(created.directory, "rev-parse", "HEAD")).not.toBe(git(project, "rev-parse", "main"))

  // Reset: back to main, the stray file gone.
  expect(await engineSend("POST", "/experimental/worktree/reset", { directory: created.directory }, project)).toBe(true)
  expect(git(created.directory, "rev-parse", "HEAD")).toBe(git(project, "rev-parse", "main"))
  expect(existsSync(path.join(created.directory, "scratch.txt"))).toBe(false)
  expect(git(created.directory, "status", "--porcelain")).toBe("")

  // Delete: the folder and git's worktree entry go.
  expect(await engineSend("DELETE", "/experimental/worktree", { directory: created.directory }, project)).toBe(true)
  await expect.poll(() => existsSync(created.directory)).toBe(false)
  expect(git(project, "worktree", "list", "--porcelain")).not.toContain(created.directory)
  expect(await engineJSON<string[]>("/experimental/worktree", project)).toEqual([])
})

test("a workspace can be reset or deleted from the app", async ({ page }) => {
  const project = await newProject("workspace-controls")
  const created = await engineSend<Worktree>("POST", "/experimental/worktree", { name: "controls" }, project)
  await expect.poll(() => existsSync(path.join(created.directory, "README.md"))).toBe(true)
  await writeFile(path.join(created.directory, "scratch.txt"), "left over\n")
  await openProject(page, project)
  await newSession(page)

  // A right click on a workspace in the menu shows Reset and Delete under it.
  // The new design has it in the menu of the branch's chip.
  const name = path.basename(created.directory)
  const design = await signature(page)
  const open = async () => {
    if (design) return page.locator('[data-chip="branch"]').click()
    await workspaceMenu(page, "Local").click()
    await expect(page.getByText("Run session in")).toBeVisible()
  }
  const manage = async () => {
    await open()
    if (!design) await page.getByRole("menuitem", { name: "Workspace…" }).hover()
    const item = page.getByRole(design ? "menuitemradio" : "menuitem", { name, exact: true })
    await expect(item).toBeVisible()
    await item.click({ button: "right" })
    await expect(
      page
        .getByRole("menuitem", { name: /^(Reset|Delete) workspace$/ })
        .or(page.getByRole("button", { name: /^(Reset|Delete) workspace$/ })),
    ).toHaveCount(2)
  }
  const confirm = async (action: "Reset workspace" | "Delete workspace") => {
    await page.getByRole("menuitem", { name: action, exact: true }).click()
    const dialog = page
      .getByRole("dialog")
      .or(page.getByRole("alertdialog"))
      .filter({ hasText: `${action} "${name}"?` })
    await expect(dialog).toContainText("Unmerged changes detected in this workspace.")
    return { dialog, button: dialog.getByRole("button", { name: action, exact: true }) }
  }

  // Cancel changes nothing; Reset puts the workspace back on the default branch.
  await manage()
  const cancelled = await confirm("Reset workspace")
  await cancelled.dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(cancelled.dialog).toBeHidden()
  expect(existsSync(path.join(created.directory, "scratch.txt"))).toBe(true)
  await manage()
  await (await confirm("Reset workspace")).button.click()
  await expect(toast(page, "Workspace now matches the default branch.")).toBeVisible()
  expect(existsSync(path.join(created.directory, "scratch.txt"))).toBe(false)
  expect(git(created.directory, "status", "--porcelain")).toBe("")

  // Delete removes the folder, git's entry and the menu's, also after a reload.
  await writeFile(path.join(created.directory, "scratch.txt"), "left over again\n")
  await manage()
  await (await confirm("Delete workspace")).button.click()
  await expect.poll(() => existsSync(created.directory)).toBe(false)
  await expect.poll(() => git(project, "worktree", "list", "--porcelain")).not.toContain(created.directory)
  const gone = async () => {
    await open()
    if (design) {
      await expect(page.getByRole("menuitemradio", { name: "New worktree…" })).toBeVisible()
      return expect(page.getByRole("menuitemradio", { name, exact: true })).toHaveCount(0)
    }
    await expect(page.getByRole("menuitem", { name: "New workspace" })).toBeVisible()
    await expect(page.getByRole("menuitem", { name: "Workspace…" })).toHaveCount(0)
  }
  await gone()
  await page.reload()
  await gone()
})
