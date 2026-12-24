import { existsSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { seedSignature } from "../../signature/flag"
import { readPermission } from "../../utils/app"
import { busySessions } from "../chat-core/support"
import { expect, newProject, newSession, openProject, pickMode, test } from "../helpers"

// Manual, the mode a new conversation starts in, asks before every change to a file and every command. The real message
// box against the real engine with its default rules, in both designs.

/** The question over the message box: a command has its own dock in the new design, an edit the same one in both. */
const question = (page: Page) =>
  page.locator('[data-component="dock-prompt"][data-kind="permission"], [data-vxs-composer="permission"]')
async function answer(page: Page, name: "Allow once" | "Allow always" | "Deny") {
  await readPermission(page)
  await question(page).getByRole("button", { name, exact: true }).click()
}
const box = (page: Page) => page.locator('[data-component="prompt-input"]')
const mode = (page: Page) => page.locator('[data-action="prompt-mode"]').filter({ visible: true })

/** A new conversation's empty message box in this design. The way there is the same in both, so today's Home opens it. */
async function start(page: Page, project: string, on: boolean) {
  await openProject(page, project)
  await newSession(page)
  await seedSignature(page, { on })
  await page.reload()
  await expect(box(page)).toBeVisible()
  await expect(mode(page)).toContainText("Manual")
}

async function send(page: Page, text: string) {
  await box(page).click()
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
}

/** The turn is over with these words. */
async function replied(page: Page, project: string, text: string) {
  await expect(page.getByText(text).filter({ visible: true }).first()).toBeVisible()
  await expect.poll(() => busySessions(project)).toEqual([])
}

const command = (line: string) => ({ name: "bash", input: { command: line, description: `Run ${line}` } })

for (const on of [false, true])
  test.describe(on ? "Manual in the new design" : "Manual with the switch off", () => {
    const name = (part: string) => `manual-${on ? "new" : "today"}-${part}`

    test("shows the change and the command before it makes them, and a refusal makes neither", async ({
      page,
      model,
    }) => {
      const project = await newProject(name("asks"))
      await writeFile(path.join(project, "notes.txt"), "before\n")
      await model.queue(
        { tools: [{ name: "read", input: { filePath: path.join(project, "notes.txt") } }] },
        {
          tools: [
            {
              name: "edit",
              input: { filePath: path.join(project, "notes.txt"), oldString: "before", newString: "after" },
            },
          ],
        },
        { tools: [command("touch made.txt")] },
        { text: "Both are done." },
        { tools: [command("touch refused.txt")] },
      )
      await start(page, project, on)
      await send(page, "Change notes.txt and make made.txt")
      await expect(question(page)).toContainText("notes.txt")
      await expect(question(page)).toContainText("-before")
      await expect(question(page)).toContainText("+after")
      expect(await readFile(path.join(project, "notes.txt"), "utf8")).toBe("before\n")
      await answer(page, "Allow once")
      await expect(question(page)).toContainText("touch made.txt")
      expect(await readFile(path.join(project, "notes.txt"), "utf8")).toBe("after\n")
      expect(existsSync(path.join(project, "made.txt"))).toBe(false)
      await answer(page, "Allow once")
      await replied(page, project, "Both are done.")
      expect(existsSync(path.join(project, "made.txt"))).toBe(true)

      await send(page, "Make refused.txt")
      await expect(question(page)).toContainText("touch refused.txt")
      await answer(page, "Deny")
      await expect.poll(() => busySessions(project)).toEqual([])
      expect(existsSync(path.join(project, "refused.txt"))).toBe(false)
    })

    test("Allow always holds for the command's pattern and for the repository's edits", async ({ page, model }) => {
      const project = await newProject(name("always"))
      const write = (file: string) => ({
        tools: [{ name: "write", input: { filePath: path.join(project, file), content: file } }],
      })
      await model.queue(
        { tools: [command("touch a.txt")] },
        { tools: [command("touch b.txt")] },
        write("c.txt"),
        write("d.txt"),
        { tools: [command("mkdir e")] },
        { text: "All five are there." },
      )
      await start(page, project, on)
      await send(page, "Make five things")
      await expect(question(page)).toContainText("touch a.txt")
      await answer(page, "Allow always")
      await expect(question(page)).toContainText("c.txt")
      await answer(page, "Allow always")
      await expect(question(page)).toContainText("mkdir e")
      for (const file of ["a.txt", "b.txt", "c.txt", "d.txt"]) expect(existsSync(path.join(project, file))).toBe(true)
      await answer(page, "Allow once")
      await replied(page, project, "All five are there.")
    })

    test("a waiting question outlives a reload, and Full access answers it and asks no more", async ({
      page,
      model,
    }) => {
      const project = await newProject(name("changes"))
      await model.queue(
        { tools: [command("touch waits.txt")] },
        { tools: [command("touch free.txt")] },
        { text: "Ran without you." },
        { tools: [command("touch again.txt")] },
        { text: "Asked again." },
      )
      await start(page, project, on)
      await send(page, "Make two files")
      await expect(question(page)).toContainText("touch waits.txt")
      await page.reload()
      await expect(question(page)).toContainText("touch waits.txt")
      expect(existsSync(path.join(project, "waits.txt"))).toBe(false)

      // Today's design takes the message box away while a question waits. The command that switches the mode stays.
      if (on) await pickMode(page, "Full access")
      if (!on) await page.keyboard.press("ControlOrMeta+Shift+A")
      await replied(page, project, "Ran without you.")
      await expect(mode(page)).toContainText("Full access")
      await expect(question(page)).toHaveCount(0)
      for (const file of ["waits.txt", "free.txt"]) expect(existsSync(path.join(project, file))).toBe(true)
      // The conversation keeps its mode, here and in the engine.
      await page.reload()
      await expect(mode(page)).toContainText("Full access")

      await pickMode(page, "Manual")
      await send(page, "Make one more")
      await expect(question(page)).toContainText("touch again.txt")
      await answer(page, "Allow once")
      await replied(page, project, "Asked again.")
    })
  })
