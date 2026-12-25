import { existsSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import type { Page } from "@playwright/test"
import { seedSignature } from "../../signature/flag"
import { busySessions } from "../chat-core/support"
import { expect, harness, newProject, newSession, openProject, pickMode, questionTakesAnswer, test } from "../helpers"

// Manual, the mode a new conversation starts in, asks before every change to a file and every command. The real message
// box against the real engine with its default rules, in both designs.

/** The question over the message box: a command has its own dock in the new design, an edit the same one in both. */
const question = (page: Page) =>
  page.locator('[data-component="dock-prompt"][data-kind="permission"], [data-vxs-composer="permission"]')
async function answer(page: Page, name: "Allow once" | "Allow always" | "Deny") {
  await questionTakesAnswer(page)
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

const post = (route: string, body: unknown) =>
  fetch(`${harness().engine}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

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
        { tools: [command("ls")] },
        { tools: [command("ls -a")] },
        write("c.txt"),
        write("d.txt"),
        { tools: [command("mkdir e")] },
        { text: "All three are there." },
      )
      await start(page, project, on)
      await send(page, "Look around and make three things")
      await expect(question(page)).toContainText("ls")
      await answer(page, "Allow always")
      await expect(question(page)).toContainText("c.txt")
      await answer(page, "Allow always")
      await expect(question(page)).toContainText("mkdir e")
      for (const file of ["c.txt", "d.txt"]) expect(existsSync(path.join(project, file))).toBe(true)
      await answer(page, "Allow once")
      await replied(page, project, "All three are there.")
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

    test("the box says Manual once the engine asks, and not while it has yet to take the choice", async ({
      page,
      model,
    }) => {
      const project = await newProject(name("slow"))
      await model.queue(
        { tools: [command("sleep 3; touch before.txt")] },
        { tools: [command("touch started.txt; sleep 5; touch meanwhile.txt")] },
        { tools: [command("touch after.txt")] },
        { text: "All are there." },
      )
      await start(page, project, on)
      await pickMode(page, "Full access")
      await send(page, "Make three files")
      await expect(page).toHaveURL(/\/session\/ses_/)
      const taken = Promise.withResolvers<void>()
      await page.route(/\/session\/[^/]+\/mode/, async (route) => {
        await taken.promise
        await route.continue()
      })
      await expect.poll(() => busySessions(project)).toHaveLength(1)
      await pickMode(page, "Manual", "Full access")
      // The second command starts without a question too, as the engine has not taken Manual yet.
      await expect.poll(() => existsSync(path.join(project, "started.txt"))).toBe(true)
      await expect(mode(page)).toContainText("Full access")
      taken.resolve()
      await expect(mode(page)).toContainText("Manual")
      await expect(question(page)).toContainText("touch after.txt")
      expect(existsSync(path.join(project, "after.txt"))).toBe(false)
      await answer(page, "Allow once")
      await replied(page, project, "All are there.")
    })

    test("work started elsewhere runs without questions: the box says so, and Manual makes it ask", async ({
      page,
      model,
    }) => {
      const project = await newProject(name("elsewhere"))
      await model.queue(
        // Works until Manual is picked, however long the page takes to open.
        { tools: [command("until [ -e picked.txt ]; do sleep 0.1; done; touch first.txt")] },
        { tools: [command("cd . && touch second.txt")] },
        { text: "Both are there." },
      )
      await start(page, project, on)
      // As an automation, a paired phone or `vector run` does: no message box told the engine a mode.
      const made = await post(`/session?directory=${encodeURIComponent(project)}`, { title: "Made elsewhere" })
      const { id } = (await made.json()) as { id: string }
      await post(`/session/${id}/prompt_async`, {
        agent: "build",
        model: { providerID: "scripted", modelID: "test-model" },
        parts: [{ type: "text", text: "Make two files" }],
      })
      await page.goto(`/${Buffer.from(project).toString("base64url")}/session/${id}`)
      await expect(mode(page)).toContainText("Full access")
      await pickMode(page, "Manual")
      expect(existsSync(path.join(project, "first.txt"))).toBe(false)
      await writeFile(path.join(project, "picked.txt"), "")
      await expect(question(page)).toContainText("cd . && touch second.txt")
      expect(existsSync(path.join(project, "first.txt"))).toBe(true)
      expect(existsSync(path.join(project, "second.txt"))).toBe(false)
      await answer(page, "Allow once")
      await replied(page, project, "Both are there.")
      await expect(mode(page)).toContainText("Manual")
    })

    test("Manual picked where nothing works and nobody sent holds for a message from elsewhere", async ({
      page,
      model,
    }) => {
      const project = await newProject(name("idle"))
      await model.queue({ tools: [command("touch f.txt")] }, { text: "It is there." })
      await start(page, project, on)
      const made = await post(`/session?directory=${encodeURIComponent(project)}`, { title: "Made elsewhere" })
      const { id } = (await made.json()) as { id: string }
      await page.goto(`/${Buffer.from(project).toString("base64url")}/session/${id}`)
      await expect(mode(page)).toContainText("Manual")
      const told = page.waitForResponse((response) => response.url().includes(`/session/${id}/mode`))
      await pickMode(page, "Manual")
      expect((await told).ok()).toBe(true)
      await post(`/session/${id}/prompt_async`, {
        agent: "build",
        model: { providerID: "scripted", modelID: "test-model" },
        parts: [{ type: "text", text: "Make a file" }],
      })
      await expect(question(page)).toContainText("touch f.txt")
      expect(existsSync(path.join(project, "f.txt"))).toBe(false)
      await answer(page, "Allow once")
      await replied(page, project, "It is there.")
    })
  })
