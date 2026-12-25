import { spawnSync } from "node:child_process"
import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import {
  composer,
  expect,
  lastUserText,
  newProject,
  newSession,
  openProject,
  pickMode,
  sendPrompt,
  test,
  waitForIdle,
  waitForReply,
  type ModelServer,
} from "../helpers"
import { writeFiles } from "./support"

// One block of a change in the Changes view: "Undo block" puts only that block of the file on disk back, with a notice
// that undoes the undo, and "Ask to redo" puts it in the composer as a reference. The engine changes nothing while an
// agent works in the folder or when the block is no longer as it was shown.

const FILE = "src/steps.txt"
const STEPS = Array.from({ length: 30 }, (_, index) => `step ${index + 1}\n`).join("")
const FIRST = STEPS.replace("step 3\n", "step three\nstep three and a half\n")
const BOTH = FIRST.replace("step 20\n", "step twenty\n")
const SECOND = STEPS.replace("step 20\n", "step twenty\n")

function review(page: Page) {
  return page.locator('[data-component="session-review-v2"]')
}

function line(page: Page, text: string) {
  return review(page).locator('[data-component="file"][data-mode="diff"]').getByText(text, { exact: true })
}

function notice(page: Page, title: string) {
  return page.locator('[data-component="toast-v2"], [data-vxs="toast"]').filter({ hasText: title })
}

/** Opens the file again from the list: by its button, or in the new design by its lines, which are still unfolded. */
async function openAgain(page: Page) {
  await review(page)
    .getByRole("button", { name: "Open diff for steps.txt" })
    .or(review(page).locator('[data-slot="session-review-v2-snippet"]'))
    .first()
    .click()
}

// A committed file of thirty lines of which the agent changes the third and the twentieth, open in the Changes view.
async function changedFile(page: Page, model: ModelServer, name: string) {
  const project = await newProject(name)
  await writeFiles(project, { [FILE]: STEPS })
  spawnSync("git", ["config", "user.name", "Acceptance"], { cwd: project })
  spawnSync("git", ["config", "user.email", "acceptance@example.invalid"], { cwd: project })
  spawnSync("git", ["add", "."], { cwd: project })
  spawnSync("git", ["commit", "-qm", "Add the steps"], { cwd: project })
  const filePath = path.join(project, FILE)
  await model.queue(
    { tools: [{ name: "read", input: { filePath } }] },
    {
      tools: [
        {
          name: "edit",
          input: { filePath, oldString: "step 3\n", newString: "step three\nstep three and a half\n" },
        },
      ],
    },
    { tools: [{ name: "edit", input: { filePath, oldString: "step 20\n", newString: "step twenty\n" } }] },
    { text: "Spelled out two of the steps." },
  )
  await openProject(page, project)
  await newSession(page)
  await pickMode(page, "Full access")
  await sendPrompt(page, "Spell out steps three and twenty")
  await waitForReply(page, "Spelled out two of the steps.")
  expect(await readFile(filePath, "utf8")).toBe(BOTH)

  await page.getByRole("button", { name: "Toggle review" }).click()
  await review(page).locator('[data-slot="session-review-v2-file-row"]', { hasText: "steps.txt" }).click()
  await review(page).locator('[data-slot="session-review-v2-snippet"]').click()
  await expect(line(page, "step three")).toBeVisible()
  return filePath
}

test("Undo block puts one block back, its notice brings the change back, and the agent hears of it", async ({
  page,
  model,
}) => {
  const filePath = await changedFile(page, model, "review-block-undo")
  const header = review(page).locator('[data-slot="session-review-v2-file-header"]')
  await expect(header).toContainText("+3")
  const first = review(page).getByRole("group", { name: "Changed block, lines 3-4" })
  const undo = first.getByRole("button", { name: "Undo block" })

  // Out of the way until the pointer is on the block.
  await expect(first).toHaveCSS("opacity", "0")
  await line(page, "step three and a half").hover()
  await expect(first).toHaveCSS("opacity", "1")
  // And there to stay while the pointer rests on them, away from the lines.
  await undo.hover()
  await page.waitForTimeout(500)
  await expect(first).toHaveCSS("opacity", "1")
  await undo.click()
  await expect(notice(page, "Block undone")).toContainText(FILE)
  expect(await readFile(filePath, "utf8")).toBe(SECOND)
  await expect(line(page, "step three")).toHaveCount(0)
  await expect(line(page, "step twenty")).toBeVisible()
  await expect(header).toContainText("+1")

  await notice(page, "Block undone").getByRole("button", { name: "Undo" }).click()
  await expect(notice(page, "The change is back")).toBeVisible()
  expect(await readFile(filePath, "utf8")).toBe(BOTH)
  await expect(line(page, "step three")).toBeVisible()
  await expect(header).toContainText("+3")

  // With the keyboard alone: Tab meets the block's actions, which show while they have the focus.
  await review(page).getByRole("button", { name: "More actions" }).focus()
  await expect(async () => {
    await page.keyboard.press("Tab")
    await expect(undo).toBeFocused({ timeout: 100 })
  }).toPass()
  await expect(first).toHaveCSS("opacity", "1")
  await page.keyboard.press("Enter")
  await expect(line(page, "step three")).toHaveCount(0)
  expect(await readFile(filePath, "utf8")).toBe(SECOND)
  // The keyboard is on the diff then, not on the next block's button, and stays there when the diff is drawn again.
  const reader = review(page).locator('[data-component="file"][data-mode="diff"]')
  await expect(reader).toBeFocused()
  await page.waitForTimeout(1000)
  await expect(reader).toBeFocused()

  await model.text("Understood, step 3 stays as it was.")
  await sendPrompt(page, "What is next?")
  await waitForReply(page, "Understood, step 3 stays as it was.")
  const prompt = JSON.stringify((await model.chats()).at(-1)!.body)
  expect(prompt).toContain("step three and a half")
  expect(prompt).toContain("undid")
})

test("a change put back from the notice while the session is not open is there on return", async ({ page, model }) => {
  const filePath = await changedFile(page, model, "review-block-away")
  const file = review(page).locator('[data-slot="session-review-v2-file-row"]', { hasText: "steps.txt" })
  const header = review(page).locator('[data-slot="session-review-v2-file-header"]')
  await line(page, "step three").hover()
  await review(page)
    .getByRole("group", { name: "Changed block, lines 3-4" })
    .getByRole("button", { name: "Undo block" })
    .click()
  await expect(header).toContainText("+1")

  await page
    .locator("button[data-vector-nav-item]")
    .filter({ hasText: /^\s*Home\s*$/ })
    .or(page.getByRole("button", { name: "New session", exact: true }))
    .filter({ visible: true })
    .first()
    .click()
  await expect(review(page)).toHaveCount(0)
  await notice(page, "Block undone").getByRole("button", { name: "Undo" }).click()
  await expect(notice(page, "The change is back")).toBeVisible()
  expect(await readFile(filePath, "utf8")).toBe(BOTH)

  await page.goBack()
  await expect(review(page)).toBeVisible()
  // The file is open as it was left, or its row is there to open it.
  await expect(header.or(file).first()).toContainText("+3")
})

test("a block of the last turn's changes goes back, and returns, in the view of that turn", async ({ page, model }) => {
  const filePath = await changedFile(page, model, "review-block-turn")
  await page.getByRole("button", { name: "Back to Changes", exact: true }).click()
  await review(page).getByRole("button", { name: "1 file changed" }).click()
  await page.getByRole("option", { name: "Last turn changes" }).click()
  await openAgain(page)
  const header = review(page).locator('[data-slot="session-review-v2-file-header"]')
  await expect(header).toContainText("+3")

  await line(page, "step twenty").hover()
  await review(page)
    .getByRole("group", { name: "Changed block, line 21" })
    .getByRole("button", { name: "Undo block" })
    .click()
  await expect(notice(page, "Block undone")).toContainText(FILE)
  expect(await readFile(filePath, "utf8")).toBe(FIRST)
  await expect(line(page, "step twenty")).toHaveCount(0)
  await expect(header).toContainText("+2")

  await notice(page, "Block undone").getByRole("button", { name: "Undo" }).click()
  await expect(notice(page, "The change is back")).toBeVisible()
  expect(await readFile(filePath, "utf8")).toBe(BOTH)
  await expect(line(page, "step twenty")).toBeVisible()
  await expect(header).toContainText("+3")
})

test("a block undone among the uncommitted changes leaves the last turn's changes too", async ({ page, model }) => {
  const filePath = await changedFile(page, model, "review-block-both")
  await line(page, "step three").hover()
  await review(page)
    .getByRole("group", { name: "Changed block, lines 3-4" })
    .getByRole("button", { name: "Undo block" })
    .click()
  await expect(notice(page, "Block undone")).toContainText(FILE)
  expect(await readFile(filePath, "utf8")).toBe(SECOND)

  await page.getByRole("button", { name: "Back to Changes", exact: true }).click()
  await review(page).getByRole("button", { name: "1 file changed" }).click()
  await page.getByRole("option", { name: "Last turn changes" }).click()
  await openAgain(page)
  await expect(line(page, "step twenty")).toBeVisible()
  await expect(line(page, "step three")).toHaveCount(0)
  await expect(review(page).locator('[data-slot="session-review-v2-file-header"]')).toContainText("+1")
})

test("Ask to redo puts the block in the composer and sends nothing by itself", async ({ page, model }) => {
  await changedFile(page, model, "review-block-redo")
  const before = (await model.chats()).length
  await composer(page).click()
  await page.keyboard.type("Two things. ")
  await line(page, "step twenty").hover()
  await review(page)
    .getByRole("group", { name: "Changed block, line 21" })
    .getByRole("button", { name: "Ask to redo" })
    .click()
  await expect(composer(page)).toBeFocused()
  const chip = page.getByText("Redo this part", { exact: true })
  await expect(chip.locator("..")).toContainText("steps.txt:21")

  // Lines picked for a comment can be asked to redo instead of commented on.
  await line(page, "step three and a half").click()
  await review(page).getByRole("button", { name: "Ask to redo this line" }).click()
  await expect(composer(page)).toBeFocused()
  await expect(chip).toHaveCount(2)
  await expect(review(page).getByRole("textbox")).toHaveCount(0)
  expect((await model.chats()).length).toBe(before)

  await model.text("I will write both again.")
  await page.keyboard.type("Use capital letters")
  await page.keyboard.press("Enter")
  await waitForReply(page, "I will write both again.")
  const prompt = lastUserText((await model.chats()).at(-1)!.body)
  expect(prompt).toContain("Two things. Use capital letters")
  expect(prompt).toContain(`at line 21 of ${FILE}`)
  expect(prompt).toContain("@@ -20,1 +21,1 @@\n-step 20\n+step twenty")
  expect(prompt).toContain("+step three and a half")
  expect(prompt).not.toContain("+step three\n")
})

test.describe("refused", () => {
  test.use({
    allowedErrors: {
      "the engine refuses the undo": /engine 400: POST \/file\/undo\?|status of 400 .*\/file\/undo\?/,
    },
  })

  test("a block that changed on disk, or a folder an agent works in, is left alone", async ({ page, model }) => {
    const filePath = await changedFile(page, model, "review-block-refused")
    const undo = review(page)
      .getByRole("group", { name: "Changed block, lines 3-4" })
      .getByRole("button", { name: "Undo block" })

    // The view is kept from drawing the file again, so it still shows the block as it was.
    const gate = Promise.withResolvers<void>()
    await page.route("**/vcs/diff**", async (route) => {
      await gate.promise
      await route.continue()
    })
    const edited = BOTH.replace("step three and a half\n", "step three and three quarters\n")
    await writeFile(filePath, edited)
    await line(page, "step three").hover()
    await undo.click()
    await expect(notice(page, "Nothing was changed")).toContainText("no longer as it was shown")
    expect(await readFile(filePath, "utf8")).toBe(edited)
    gate.resolve()
    await expect(line(page, "step three and three quarters")).toBeVisible()

    await model.queue({ text: "Thinking it over.", hold: 7_000 })
    await sendPrompt(page, "Take your time")
    await line(page, "step three").hover()
    await expect(undo).toHaveAttribute("aria-disabled", "true")
    await undo.hover()
    await expect(page.getByRole("tooltip")).toContainText("An agent is working in this folder")
    // Pressed all the same, the engine refuses.
    await undo.click({ force: true })
    await expect(notice(page, "Nothing was changed").last()).toContainText("An agent is working in this folder")
    await waitForIdle(page)
    expect(await readFile(filePath, "utf8")).toBe(edited)
    await expect(undo).not.toHaveAttribute("aria-disabled", "true")
  })
})

test.describe("unanswered", () => {
  test.use({
    allowedErrors: { "the answer to the undo is dropped": /ERR_CONNECTION_RESET .*\/file\/undo\?/ },
  })

  test("an undo that got no answer does not say that nothing was changed", async ({ page, model }) => {
    const filePath = await changedFile(page, model, "review-block-unanswered")
    await page.route(/\/file\/undo(?:\?|$)/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      await route.fetch()
      await route.abort("connectionreset")
    })
    await line(page, "step three").hover()
    await review(page)
      .getByRole("group", { name: "Changed block, lines 3-4" })
      .getByRole("button", { name: "Undo block" })
      .click()
    await expect(notice(page, "No answer from Vector")).toContainText("may have been changed all the same")
    expect(await readFile(filePath, "utf8")).toBe(SECOND)
    await expect(notice(page, "Nothing was changed")).toHaveCount(0)
    await expect(line(page, "step three")).toHaveCount(0)
  })
})
