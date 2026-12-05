import { readFile, rm } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { README, composer, expect, newProject, newSession, openProject, sendPrompt, test, waitForReply } from "../helpers"
import { engineJSON, openSessionID } from "./support"

// Feature 74: per-step snapshots. Each step of a turn (one model request and the tools it calls) starts from a
// snapshot of the project in a hidden git store under the engine's data folder and records a patch of the files the step
// changed, whatever changed them: a file tool or a shell command. The last turn's changes and undo are built on them.
// The specs read the steps' parts from the engine, the snapshot trees from its store, the files on disk, and what the
// review panel and /undo show.

type Part = { id: string; type: string; snapshot?: string; hash?: string; files?: string[] }
type Message = { info: { id: string; role: string }; parts: Part[] }

const review = (page: Page) => page.locator('[data-component="session-review-v2"]')
const row = (page: Page, file: string) =>
  review(page).locator('[data-slot="session-review-v2-file-row"]', { hasText: file })
const revertDock = (page: Page) => page.locator('[data-component="session-revert-dock"]')

async function slash(page: Page, name: string) {
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await page.keyboard.type(`/${name}`)
  const item = page.locator("[data-slash-id]").filter({ has: page.getByText(`/${name}`, { exact: true }) })
  await expect(item).toHaveCount(1)
  await item.click()
}

const read = (file: string) => readFile(file, "utf8").catch(() => undefined)

// One turn of three steps: a file tool writes notes.txt; a shell command writes shell.txt and rewrites the README;
// then the answer.
async function twoStepTurn(page: Page, model: { queue: (...replies: object[]) => Promise<unknown> }, project: string) {
  await model.queue(
    { tools: [{ name: "write", input: { filePath: path.join(project, "notes.txt"), content: "written by a tool\n" } }] },
    {
      tools: [
        {
          name: "bash",
          input: {
            command: "printf 'written by the shell\\n' > shell.txt && printf '# Rewritten by the shell\\n' > README.md",
            description: "Write shell.txt and rewrite the README",
          },
        },
      ],
    },
    { text: "Wrote the notes, the shell file and the README." },
  )
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, "Write the notes, then use the shell for the rest")
  await waitForReply(page, "Wrote the notes, the shell file and the README.")
}

test("each step records its own snapshot and patch, a shell command's changes included, and undo restores them", async ({
  page,
  model,
}) => {
  const project = await newProject("snapshots")
  await twoStepTurn(page, model, project)
  const sessionID = await openSessionID(page)
  expect(await read(path.join(project, "shell.txt"))).toBe("written by the shell\n")

  // Three steps, each opened by a snapshot; the two that changed files each carry the patch of their own files.
  const messages = await engineJSON<Message[]>(`/session/${sessionID}/message`)
  const parts = messages.filter((message) => message.info.role === "assistant").flatMap((message) => message.parts)
  const starts = parts.filter((part) => part.type === "step-start")
  expect(starts).toHaveLength(3)
  expect(starts.every((part) => typeof part.snapshot === "string" && part.snapshot.length >= 40)).toBe(true)
  expect(new Set(starts.map((part) => part.snapshot)).size).toBe(3)
  const patches = parts.filter((part) => part.type === "patch")
  expect(patches.map((part) => (part.files ?? []).map((file) => path.basename(file)).toSorted())).toEqual([
    ["notes.txt"],
    ["README.md", "shell.txt"],
  ])
  // Each step's patch starts from that step's snapshot.
  expect(patches.map((part) => part.hash)).toEqual([starts[0].snapshot, starts[1].snapshot])

  // The last turn's changes come from the patches: the shell's files are listed with the tool's.
  await page.getByRole("button", { name: "Toggle review" }).click()
  await review(page).locator('[data-slot="session-review-v2-summary-label"]').getByRole("button").click()
  await page.getByRole("option", { name: "Last turn changes" }).click()
  await expect(row(page, "notes.txt")).toBeVisible()
  await expect(row(page, "shell.txt")).toBeVisible()
  await expect(row(page, "README.md")).toBeVisible()

  // Undo puts back the project as the first step's snapshot had it, the shell's changes too; redo brings them back.
  await slash(page, "undo")
  await expect(revertDock(page)).toBeVisible()
  await expect.poll(() => read(path.join(project, "shell.txt"))).toBeUndefined()
  await expect.poll(() => read(path.join(project, "notes.txt"))).toBeUndefined()
  await expect.poll(() => read(path.join(project, "README.md"))).toBe(README)
  await slash(page, "redo")
  await expect(revertDock(page)).toHaveCount(0)
  await expect.poll(() => read(path.join(project, "shell.txt"))).toBe("written by the shell\n")
  await expect.poll(() => read(path.join(project, "README.md"))).toBe("# Rewritten by the shell\n")
  expect(await read(path.join(project, "notes.txt"))).toBe("written by a tool\n")
})

test("undo in a folder without git says that it restores messages only", async ({ page, model }) => {
  // Known claim state-git#Undo: without git the engine takes no snapshots (snapshot/index.ts enabled() needs vcs
  // "git"), so undo only removes messages and leaves the agent's files. The decided fix is a notice in the app's
  // Revert/undo that file undo needs a git folder. Repro: open a folder with no .git, let the agent write a file, run
  // /undo: the file stays and nothing says so.
  test.fail(true, "bug: undo in a folder without git leaves the agent's files and does not say that it restores messages only")
  const project = await newProject("snapshots-no-git")
  await rm(path.join(project, ".git"), { recursive: true, force: true })
  await twoStepTurn(page, model, project)
  await slash(page, "undo")
  await expect(revertDock(page)).toBeVisible()
  await expect(page.getByText(/file undo needs a git folder|restores messages only/i).first()).toBeVisible()
})
