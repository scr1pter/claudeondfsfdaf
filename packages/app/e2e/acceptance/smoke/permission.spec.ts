import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import {
  answerPermission,
  expect,
  failedTool,
  harness,
  newProject,
  newSession,
  openProject,
  questionTakesAnswer,
  restartEngine,
  sendPrompt,
  test,
  transcript,
  waitForIdle,
  waitForReply,
} from "../helpers"
import { signature } from "../../utils/app"

// This engine's settings ask before a shell command, whatever the message box's mode (manual.spec.ts has the modes). Its
// own project keeps the files out of the shared one.
test.describe("a shell command that asks permission", () => {
  test.beforeAll(() => restartEngine({ config: { permission: { bash: "ask" } } }))
  test.afterAll(() => restartEngine())

  /** What the engine waits to be answered in this project. */
  const asked = async (project: string) => {
    const url = new URL("/permission", harness().engine)
    url.searchParams.set("directory", project)
    return ((await (await fetch(url)).json()) as { permission: string }[]).map((item) => item.permission)
  }

  test("allowing once runs it", async ({ page, model }) => {
    const project = await newProject("permission-allow")
    await model.tool("bash", { command: "echo allowed > allowed.txt", description: "Write allowed.txt" }, "Wrote it.")
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, "Write allowed.txt")
    // The message box starts in Manual, which asks about the file the command writes, and then about the command.
    await expect.poll(() => asked(project)).toEqual(["edit"])
    await questionTakesAnswer(page)
    await page.getByRole("button", { name: "Allow once", exact: true }).click()
    await expect.poll(() => asked(project)).toEqual(["bash"])
    expect(existsSync(path.join(project, "allowed.txt"))).toBe(false)
    await answerPermission(page, "once")
    await waitForReply(page, "Wrote it.")
    expect(await readFile(path.join(project, "allowed.txt"), "utf8")).toBe("allowed\n")
  })

  test("denying keeps it from running", async ({ page, model }) => {
    const project = await newProject("permission-deny")
    await model.tool("bash", { command: "echo denied > denied.txt", description: "Write denied.txt" }, "Wrote it.")
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, "Write denied.txt")
    await answerPermission(page, "deny")
    await expect(
      (await signature(page))
        ? transcript(page).getByText("Not run: you denied it")
        : await failedTool(transcript(page), "Shell", "you denied it"),
    ).toBeVisible()
    await waitForIdle(page)
    expect(existsSync(path.join(project, "denied.txt"))).toBe(false)
    // A denial ends the turn: the model is not asked again, so its follow-up reply stays queued.
    expect(await model.chats()).toHaveLength(1)
    expect(await model.pending()).toBe(1)
  })
})
