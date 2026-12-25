import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { signature } from "../../utils/app"
import {
  composer,
  expect,
  lastUserText,
  newProject,
  newSession,
  openProject,
  pickMode,
  README,
  sendPrompt,
  test,
  transcript,
  waitForIdle,
  waitForReply,
} from "../helpers"
import { messageText, openSessionID, sessionInfo, sessionMessages, slash } from "./support"

// Feature 6: undo (Rewind code + chat), redo (Move rewind forward) and per-message Revert, with the files the agent
// changed rolled back on disk and brought back.

const EDITED = README.replace("The scripted model reads this file", "The agent rewrote this line")

/**
 * A project of the test's own with two requests: the first writes alpha.txt; the second reads and edits README.md and
 * writes beta.txt.
 */
async function twoRequests(page: Page, model: { queue: (...replies: object[]) => Promise<unknown> }) {
  const project = await newProject("revert")
  const file = (name: string) => path.join(project, name)
  await model.queue(
    { tools: [{ name: "write", input: { filePath: file("alpha.txt"), content: "alpha\n" } }] },
    { text: "Created alpha.txt." },
    { tools: [{ name: "read", input: { filePath: file("README.md") } }] },
    {
      tools: [
        {
          name: "edit",
          input: {
            filePath: file("README.md"),
            oldString: "The scripted model reads this file",
            newString: "The agent rewrote this line",
          },
        },
        { name: "write", input: { filePath: file("beta.txt"), content: "beta\n" } },
      ],
    },
    { text: "Rewrote the README and created beta.txt." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Create alpha.txt")
  await waitForReply(page, "Created alpha.txt.")
  await sendPrompt(page, "Rewrite the README line and create beta.txt")
  await waitForReply(page, "Rewrote the README and created beta.txt.")
  const id = await openSessionID(page)
  expect(await disk(file)).toEqual(CHANGED)
  const users = (await sessionMessages(id)).filter((message) => message.info.role === "user")
  return { project, file, id, first: users[0].info.id, second: users[1].info.id }
}

/** The agent's files as they are on disk; a missing file reads as undefined. */
async function disk(file: (name: string) => string) {
  const read = (name: string) => readFile(file(name), "utf8").catch(() => undefined)
  return { alpha: await read("alpha.txt"), beta: await read("beta.txt"), readme: await read("README.md") }
}

// Both requests' changes; the first request's only; neither.
const CHANGED = { alpha: "alpha\n", beta: "beta\n", readme: EDITED }
const FIRST_ONLY = { alpha: "alpha\n", beta: undefined, readme: README }
const NONE = { alpha: undefined, beta: undefined, readme: README }

const revertDock = (page: Page) => page.locator('[data-component="session-revert-dock"]')
const userBubble = (page: Page, text: string) =>
  transcript(page).locator('[data-component="user-message"]').filter({ hasText: text })

test("/undo rolls back the last request's files and messages, and /redo brings them back", async ({ page, model }) => {
  const run = await twoRequests(page, model)

  await slash(page, "undo")
  await expect(revertDock(page)).toBeVisible()
  await expect(revertDock(page)).toContainText("1 rolled back message")
  await expect.poll(() => disk(run.file)).toEqual(FIRST_ONLY)
  await expect.poll(async () => (await sessionInfo(run.id)).revert?.messageID).toBe(run.second)
  // The rolled-back prompt goes back into the composer, and its answer leaves the transcript.
  await expect(composer(page)).toHaveText("Rewrite the README line and create beta.txt")
  await expect(transcript(page).getByText("Rewrote the README and created beta.txt.")).toHaveCount(0)
  await expect(transcript(page).getByText("Created alpha.txt.")).toBeVisible()

  await slash(page, "redo")
  await expect(revertDock(page)).toHaveCount(0)
  await expect.poll(() => disk(run.file)).toEqual(CHANGED)
  await expect.poll(async () => (await sessionInfo(run.id)).revert).toBeUndefined()
  await expect(transcript(page).getByText("Rewrote the README and created beta.txt.")).toBeVisible()
})

test("Revert message on the first prompt rolls back both requests, and Restore message brings one back", async ({
  page,
  model,
}) => {
  const run = await twoRequests(page, model)

  const first = userBubble(page, "Create alpha.txt")
  await first.hover()
  await first.getByRole("button", { name: "Revert message" }).click()
  await expect(revertDock(page)).toContainText("2 rolled back messages")
  await expect.poll(() => disk(run.file)).toEqual(NONE)
  // The engine records the rewind once the files are back.
  await expect.poll(async () => (await sessionInfo(run.id)).revert?.messageID).toBe(run.first)

  // The dock lists both; restoring the first brings back its file only, the second stays rolled back.
  // Today's dock starts folded, the new design's open.
  if (!(await signature(page)))
    await revertDock(page).getByRole("button", { name: "Expand rolled back messages", exact: true }).click()
  const rows = revertDock(page).getByRole("button", { name: "Restore message" })
  await expect(rows).toHaveCount(2)
  await rows.first().click()
  await expect(revertDock(page)).toContainText("1 rolled back message")
  await expect.poll(() => disk(run.file)).toEqual(FIRST_ONLY)
  await expect.poll(async () => (await sessionInfo(run.id)).revert?.messageID).toBe(run.second)
})

test("/redo keeps a file changed since the undo, unless its old version is picked", async ({ page, model }) => {
  const run = await twoRequests(page, model)
  const question = page
    .locator('[role="dialog"], [role="alertdialog"]')
    .filter({ hasText: "Some files changed since the undo" })
  const undo = async () => {
    await slash(page, "undo")
    await expect.poll(async () => (await sessionInfo(run.id)).revert?.messageID).toBe(run.second)
    expect(await disk(run.file)).toEqual(FIRST_ONLY)
  }

  await undo()
  await writeFile(run.file("README.md"), "by hand\n")
  await slash(page, "redo")
  await expect(question.getByRole("checkbox")).toHaveCount(1)
  await expect(question.getByRole("checkbox", { name: "README.md" })).not.toBeChecked()
  await question.getByRole("button", { name: "Cancel" }).click()
  await expect(question).toHaveCount(0)
  await expect(revertDock(page)).toContainText("1 rolled back message")
  expect(await disk(run.file)).toEqual({ ...FIRST_ONLY, readme: "by hand\n" })

  await slash(page, "redo")
  await question.getByRole("button", { name: "Restore", exact: true }).click()
  await expect(revertDock(page)).toHaveCount(0)
  await expect.poll(async () => (await sessionInfo(run.id)).revert).toBeUndefined()
  expect(await disk(run.file)).toEqual({ ...CHANGED, readme: "by hand\n" })

  await undo()
  await writeFile(run.file("README.md"), "by hand again\n")
  await slash(page, "redo")
  await question.getByRole("checkbox", { name: "README.md" }).focus()
  await page.keyboard.press("Space")
  await question.getByRole("button", { name: "Restore", exact: true }).click()
  await expect.poll(async () => (await sessionInfo(run.id)).revert).toBeUndefined()
  expect(await disk(run.file)).toEqual({ ...CHANGED, readme: "by hand\n" })
})

test("a new prompt after a rewind drops the rolled-back request from the session and the model's history", async ({
  page,
  model,
}) => {
  const run = await twoRequests(page, model)
  await slash(page, "undo")
  await expect(revertDock(page)).toContainText("1 rolled back message")
  await expect.poll(() => disk(run.file)).toEqual(FIRST_ONLY)

  await model.text("Took the other direction.")
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await sendPrompt(page, "Leave the README alone instead")
  await waitForReply(page, "Took the other direction.")
  await waitForIdle(page)
  await expect(revertDock(page)).toHaveCount(0)

  const chats = await model.chats()
  const last = chats.at(-1)!
  expect(lastUserText(last.body)).toContain("Leave the README alone instead")
  const history = JSON.stringify(last.body.messages)
  expect(history).toContain("Create alpha.txt")
  expect(history).not.toContain("Rewrite the README line and create beta.txt")
  const texts = (await sessionMessages(run.id)).map(messageText)
  expect(texts).not.toContain("Rewrite the README line and create beta.txt")
  expect(texts).toContain("Leave the README alone instead")
  expect((await sessionInfo(run.id)).revert).toBeUndefined()
  // The rolled-back files stay rolled back.
  expect(await disk(run.file)).toEqual(FIRST_ONLY)
})
