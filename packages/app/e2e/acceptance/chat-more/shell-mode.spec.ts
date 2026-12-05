import { readFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { composer, expect, newProject, newSession, openProject, test, transcript, waitForIdle } from "../helpers"
import { openSessionID, sessionMessages } from "./support"

// Feature 9: shell mode. A "!" typed at the start of an empty composer turns it into a terminal; Enter runs the line in
// the project through the engine's shell route, with no model turn, and the transcript shows the command and its output.

function terminal(page: Page) {
  return page.getByRole("textbox", { name: /^Run a terminal command/ })
}

test("! turns the composer into a terminal and runs the command in the project without the model", async ({
  page,
  model,
}) => {
  const project = await newProject("shell-mode")
  await openProject(page, project)
  await newSession(page)
  await composer(page).click()
  await page.keyboard.type("!")
  await expect(terminal(page)).toBeVisible()
  // The "!" switches the mode and is not part of the command.
  await expect(terminal(page)).toHaveText("")
  await page.keyboard.type("echo accept-$((1+1)) | tee shell-mode.txt")
  await page.keyboard.press("Enter")

  // The composer is a normal one again, and the transcript shows the command, then its output once opened.
  await expect(composer(page)).toBeVisible()
  const card = transcript(page).getByRole("button", { name: /Shell/ }).first()
  await expect(card).toBeVisible()
  await expect(card).toContainText("echo accept-$((1+1))")
  await waitForIdle(page)
  await card.click()
  await expect(transcript(page).locator('[data-component="bash-output"]').first()).toContainText("accept-2")

  // It ran in the project's folder.
  expect(await readFile(path.join(project, "shell-mode.txt"), "utf8")).toBe("accept-2\n")
  // The engine kept it as a shell call with its output, and never asked the model.
  const parts = (await sessionMessages(await openSessionID(page))).flatMap((message) => message.parts)
  const shell = parts.find((part) => part.type === "tool" && part.tool === "bash")
  expect(shell?.state?.status).toBe("completed")
  expect(shell?.state?.input?.command).toBe("echo accept-$((1+1)) | tee shell-mode.txt")
  expect(shell?.state?.output).toContain("accept-2")
  expect(await model.chats()).toEqual([])
})

test("a failing command shows its error output", async ({ page, model }) => {
  const project = await newProject("shell-mode-fail")
  await openProject(page, project)
  await newSession(page)
  await composer(page).click()
  await page.keyboard.type("!ls no-such-folder")
  await page.keyboard.press("Enter")
  const card = transcript(page).getByRole("button", { name: /Shell/ }).first()
  await expect(card).toBeVisible()
  await waitForIdle(page)
  await card.click()
  await expect(transcript(page).locator('[data-component="bash-output"]').first()).toContainText(
    "No such file or directory",
  )
  const parts = (await sessionMessages(await openSessionID(page))).flatMap((message) => message.parts)
  const shell = parts.find((part) => part.type === "tool" && part.tool === "bash")
  expect(shell?.state?.output ?? shell?.state?.error).toContain("No such file or directory")
  expect(await model.chats()).toEqual([])
})

test("Backspace on an empty terminal and Escape each return to the normal composer", async ({ page, model }) => {
  await openProject(page)
  await newSession(page)
  await composer(page).click()

  await page.keyboard.type("!")
  await expect(terminal(page)).toBeVisible()
  await page.keyboard.press("Backspace")
  await expect(composer(page)).toBeVisible()
  await expect(terminal(page)).toHaveCount(0)

  await page.keyboard.type("!")
  await expect(terminal(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(composer(page)).toBeVisible()
  await expect(terminal(page)).toHaveCount(0)

  // A "!" after other text is just text.
  await composer(page).click()
  await page.keyboard.type("Say it loud!")
  await expect(composer(page)).toContainText("Say it loud!")
  await expect(terminal(page)).toHaveCount(0)
  expect(await model.hits()).toEqual([])
})
