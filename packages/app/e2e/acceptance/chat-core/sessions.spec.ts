import type { Page } from "@playwright/test"
import {
  composer,
  engineRequests,
  expect,
  harness,
  lastUserText,
  messagesOf,
  newSession,
  openHome,
  openProject,
  sendPrompt,
  test,
  textOf,
  waitForReply,
} from "../helpers"
import { engine, openSessionID, sessionInfo, slash } from "./support"

// Feature 4: sessions: new, rename, archive, delete, and the automatic title. The app names a new session after the
// first line of its first prompt (submit.ts initialSessionTitle), which spares a title request; a session opened with
// a greeting has no such name, and its first real task gets the title the model's title helper writes.

const header = (page: Page) => page.locator("[data-vector-session-title]").first()
const timelineHeader = (page: Page) => page.locator("[data-session-title]").first()
/** Home's recent work, or the sidebar's list, which the new design has beside Home and every other page. */
const homeRows = (page: Page) =>
  page.locator(
    '[data-component="home-session-row"], [data-vxs-sidebar] [data-vxs-key^="ses_"] > [data-component="vxs-tree-row"]',
  )

async function sessionMenu(page: Page, item: string | RegExp) {
  await timelineHeader(page).getByRole("button", { name: "More options" }).click()
  await page.getByRole("menuitem", { name: item }).click()
}

/** The question before a session goes: a dialog, or an alertdialog in the new design. */
const deleteDialog = (page: Page) =>
  page.getByRole("dialog").or(page.getByRole("alertdialog")).filter({ hasText: "Delete session" })

type Model = { text: (text: string) => Promise<unknown> }

/** A new session on the shared project with one exchange; the session is named after `prompt`. */
async function startSession(page: Page, model: Model, prompt: string) {
  await model.text("Here is the overview you asked for.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, prompt)
  await waitForReply(page, "Here is the overview you asked for.")
  const id = await openSessionID(page)
  await expect(header(page)).toHaveText(prompt)
  return id
}

test("a new session is named after its first prompt at once, without a title request to the model", async ({
  page,
  model,
}) => {
  await model.setTitle("A title the model should not be asked for")
  const prompt = "Explain how the README of this repository is organised and why it reads that way"
  const title = `${prompt.slice(0, 50)}...`
  await model.text("Here is the overview you asked for.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, prompt)
  await waitForReply(page, "Here is the overview you asked for.")
  const id = await openSessionID(page)
  await expect(header(page)).toHaveText(title)
  expect((await sessionInfo(id)).title).toBe(title)
  expect((await model.hits()).filter((hit) => hit.kind === "title")).toHaveLength(0)

  // Home's recent work lists it by that name and opens it.
  await openHome(page)
  await homeRows(page).filter({ hasText: title }).first().click()
  await expect(page).toHaveURL(new RegExp(`/session/${id}`))
  await expect(header(page)).toHaveText(title)
})

test("a session opened with a greeting takes the model's title for its first real task", async ({ page, model }) => {
  await model.setTitle("README layout overview")
  await model.queue({ text: "Hello! What should we work on?" }, { text: "Here is the overview you asked for." })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Hello there")
  await waitForReply(page, "Hello! What should we work on?")
  const id = await openSessionID(page)
  // A greeting is titled with what was typed, with no model request.
  await expect(header(page)).toHaveText("Hello there")
  expect((await model.hits()).filter((hit) => hit.kind === "title")).toHaveLength(0)

  await sendPrompt(page, "Explain how the README is organised")
  await waitForReply(page, "Here is the overview you asked for.")
  await expect(header(page)).toHaveText("README layout overview")
  expect((await sessionInfo(id)).title).toBe("README layout overview")
  // The title helper was asked once, about the real task.
  const titles = (await model.hits()).filter((hit) => hit.kind === "title")
  expect(titles).toHaveLength(1)
  expect(titles[0].session).toBe(id)
  expect(messagesOf(titles[0].body).map(textOf).join("\n")).toContain("Explain how the README is organised")
})

test("Rename from the session menu is stored, survives a reload, and a later turn does not retitle it", async ({
  page,
  model,
}) => {
  const id = await startSession(page, model, "Outline the testing approach")
  await sessionMenu(page, "Rename")
  const dialog = page.getByRole("dialog").filter({ hasText: "Give this session a clear name." })
  await dialog.getByRole("textbox", { name: "Rename" }).fill("Testing plan, renamed")
  await dialog.getByRole("button", { name: "Rename" }).click()
  await expect(dialog).toBeHidden()
  await expect(header(page)).toHaveText("Testing plan, renamed")
  expect((await sessionInfo(id)).title).toBe("Testing plan, renamed")

  await model.setTitle("A title nobody asked for")
  await model.text("Second answer after the rename.")
  await sendPrompt(page, "Add one more step to the plan")
  await waitForReply(page, "Second answer after the rename.")
  expect((await sessionInfo(id)).title).toBe("Testing plan, renamed")
  expect((await model.hits()).filter((hit) => hit.kind === "title")).toHaveLength(0)

  await page.reload()
  await expect(header(page)).toHaveText("Testing plan, renamed")
})

// The transcript header's own title (and its click-to-rename input) is hidden in the app shell (index.css hides
// `[data-vector-shell] [data-session-title] > div > div:first-child`); the session header shows the title as plain text,
// so a user renames from the More options menu, as above.

// The app asks the engine for nothing about a deleted session afterwards: a 404 would be a page error, which fails this.
test("Delete from the session menu, once confirmed, removes the session from the engine and Home", async ({
  page,
  model,
}) => {
  // The session Home still lists once the other is gone.
  await startSession(page, model, "Sketch the contributor guide")
  const id = await startSession(page, model, "Draft a release checklist")
  await sessionMenu(page, /^Delete(\.\.\.|…)$/)
  const dialog = deleteDialog(page)
  await expect(dialog).toContainText('Delete session "Draft a release checklist"?')
  // Cancel keeps it.
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await expect(dialog).toBeHidden()
  expect((await engine(`/session/${id}`)).status).toBe(200)

  await sessionMenu(page, /^Delete(\.\.\.|…)$/)
  await deleteDialog(page).getByRole("button", { name: "Delete session" }).click()
  await expect.poll(async () => (await engine(`/session/${id}`)).status).toBe(404)
  await expect(page).not.toHaveURL(new RegExp(`/session/${id}`))

  await openHome(page)
  await expect(homeRows(page).filter({ hasText: "Sketch the contributor guide" }).first()).toBeVisible()
  await expect(homeRows(page).filter({ hasText: "Draft a release checklist" })).toHaveCount(0)
})

test("deleting a session whose reply is still coming leaves nothing asking for it", async ({ page, model }) => {
  await model.queue({ text: "Too late to matter.", hold: 4_000 })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Take your time over this one")
  const id = await openSessionID(page)
  const directory = encodeURIComponent((await sessionInfo(id)).directory)
  const running = async () =>
    id in (await engine<Record<string, unknown>>(`/session/status?directory=${directory}`)).body
  await expect.poll(running).toBe(true)

  await sessionMenu(page, /^Delete(\.\.\.|…)$/)
  await deleteDialog(page).getByRole("button", { name: "Delete session" }).click()
  await expect.poll(async () => (await engine(`/session/${id}`)).status).toBe(404)
  await expect(page).not.toHaveURL(new RegExp(`/session/${id}`))

  // The turn ends after the delete, and the engine says so; the app must not read the session again for it.
  await expect.poll(running).toBe(false)
  await expect(homeRows(page).filter({ hasText: "Take your time over this one" })).toHaveCount(0)
})

test("/new in a session's composer opens a fresh session, and both sessions keep their own turns", async ({
  page,
  model,
}) => {
  const first = await startSession(page, model, "Map the source folders")
  await slash(page, "new")
  await expect(composer(page)).toBeVisible()
  await expect(page).not.toHaveURL(new RegExp(`/session/${first}`))
  await model.text("Answer in the second session.")
  await sendPrompt(page, "Map the test folders")
  await waitForReply(page, "Answer in the second session.")
  const second = await openSessionID(page)
  expect(second).not.toBe(first)
  await expect(header(page)).toHaveText("Map the test folders")

  const chats = await model.chats()
  expect(chats.map((hit) => hit.session)).toEqual([first, second])
  expect(JSON.stringify(chats[1].body.messages)).not.toContain("Map the source folders")
  expect(lastUserText(chats[1].body)).toContain("Map the test folders")
  const listed = await engine<{ id: string }[]>(`/session?directory=${encodeURIComponent(harness().project)}`)
  expect(listed.body.map((session) => session.id)).toEqual(expect.arrayContaining([first, second]))
})

test("an archived session leaves Home's recent work but stays in the engine", async ({ page, model }) => {
  // The session Home still lists once the other is archived.
  await startSession(page, model, "Compare the two readmes")
  const id = await startSession(page, model, "Plan the docs cleanup")
  // Archived from elsewhere, through the engine's own route; the next test archives from the session menu.
  const response = await fetch(`${harness().engine}/session/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ time: { archived: Date.now() } }),
  })
  expect(response.status).toBe(200)
  expect((await sessionInfo(id)).time.archived).toEqual(expect.any(Number))

  await openHome(page)
  await expect(homeRows(page).filter({ hasText: "Compare the two readmes" }).first()).toBeVisible()
  await expect(homeRows(page).filter({ hasText: "Plan the docs cleanup" })).toHaveCount(0)
})

test("the session menu offers Archive, which takes the session off Home and keeps it in the engine", async ({
  page,
  model,
}) => {
  const id = await startSession(page, model, "List the scripts in package.json")
  await timelineHeader(page).getByRole("button", { name: "More options" }).click()
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: /Archive/ })).toBeVisible({ timeout: 5_000 })
  await page.getByRole("menuitem", { name: /Archive/ }).click()

  // The page leaves it for another session, or a new one when it was the only one.
  await expect(page).not.toHaveURL(new RegExp(`/session/${id}`))
  expect((await sessionInfo(id)).time.archived).toEqual(expect.any(Number))
  const requests = engineRequests(page)
  await openHome(page)
  await requests.settled()
  await expect(homeRows(page).filter({ hasText: "List the scripts in package.json" })).toHaveCount(0)
})
