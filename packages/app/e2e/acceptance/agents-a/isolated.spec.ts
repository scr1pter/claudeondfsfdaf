import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import {
  expect,
  newProject,
  newSession,
  openProject,
  pickMode,
  sendPrompt,
  test,
  waitForReply,
  type ModelServer,
} from "../helpers"
import { childTurns, openTasks, rootSession, taskList, token } from "./support"

// Feature 31, as the engine runs it: a subagent with isolation "worktree" edits its own git worktree, and its change
// reaches the repository only when the user merges it from Background tasks; Discard drops it. (The desktop's Parallel
// workspaces, which run whole agents side by side in worktrees, need the Electron shell; see parallel.spec.ts.)

async function isolatedHelper(page: Page, model: ModelServer, name: string) {
  const project = await newProject(name)
  const ask = token("isolate")
  const brief = token("brief")
  await model.queue(
    {
      match: ask,
      tools: [
        {
          name: "task",
          input: {
            description: "Add the feature file",
            prompt: `${brief}: create feature.txt saying it came from the helper.`,
            isolation: "worktree",
          },
        },
      ],
    },
    { match: ask, text: "An isolated helper is adding the file." },
    {
      match: brief,
      tools: [{ name: "write", input: { filePath: "feature.txt", content: "from the isolated helper\n" } }],
    },
    { match: brief, text: "Wrote feature.txt in my worktree." },
    { match: "<task-notification", text: "The helper's change is ready to review." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, `${ask}: add feature.txt in an isolated helper`)
  await waitForReply(page, "The helper's change is ready to review.")
  const root = await rootSession(model)
  // The helper wrote in its own worktree, never in the repository.
  const turns = await childTurns(model, root)
  expect(turns).toHaveLength(2)
  expect(existsSync(path.join(project, "feature.txt"))).toBe(false)
  const listed = await taskList(root, project)
  expect(listed.tasks[0].isolation).toMatchObject({ mode: "worktree", state: "changed", files: 1 })

  const panel = await openTasks(page)
  await panel.getByRole("button", { name: /^Finished \d+$/ }).click()
  await panel.locator(".vector-bg-tasks-card-toggle", { hasText: "Add the feature file" }).click()
  const phase = panel.locator(".vector-bg-tasks-phase-toggle").first()
  if ((await phase.getAttribute("aria-expanded")) !== "true") await phase.click()
  const worktree = panel.locator(".vector-bg-tasks-worktree")
  await expect(worktree).toContainText(/Worktree: \S+ · changed · 1 file changed/)
  return { project, root, worktree, branch: listed.tasks[0].isolation?.branch }
}

test("Review shows an isolated subagent's change and Merge brings it into the repository", async ({ page, model }) => {
  const { project, root, worktree } = await isolatedHelper(page, model, "isolated-merge")

  await worktree.getByRole("button", { name: "Review", exact: true }).click()
  await expect(worktree).toContainText("feature.txt")
  await expect(worktree).toContainText("+from the isolated helper")
  expect(existsSync(path.join(project, "feature.txt"))).toBe(false)

  // Merge is armed by its first click and runs on the second.
  await worktree.getByRole("button", { name: "Merge", exact: true }).click()
  await worktree.getByRole("button", { name: "Confirm merge", exact: true }).click()
  await expect(worktree).toContainText("Merged 1 file.")
  expect(await readFile(path.join(project, "feature.txt"), "utf8")).toBe("from the isolated helper\n")
  await expect.poll(async () => (await taskList(root, project)).tasks[0].isolation?.state).toBe("merged")
})

test("Discard drops an isolated subagent's change", async ({ page, model }) => {
  const { project, root, worktree } = await isolatedHelper(page, model, "isolated-discard")

  await worktree.getByRole("button", { name: "Discard", exact: true }).click()
  await worktree.getByRole("button", { name: "Confirm discard", exact: true }).click()
  await expect(worktree).toContainText("Discarded its changes.")
  await expect.poll(async () => (await taskList(root, project)).tasks[0].isolation?.state).toBe("discarded")
  expect(existsSync(path.join(project, "feature.txt"))).toBe(false)
})
