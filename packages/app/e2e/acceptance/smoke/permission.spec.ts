import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import {
  allowWritingCommand,
  answerPermission,
  expect,
  newProject,
  newSession,
  openProject,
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

  test("allowing once runs it", async ({ page, model }) => {
    const project = await newProject("permission-allow")
    await model.tool("bash", { command: "echo allowed > allowed.txt", description: "Write allowed.txt" }, "Wrote it.")
    await openProject(page, project)
    await newSession(page)
    await sendPrompt(page, "Write allowed.txt")
    await allowWritingCommand(page)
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
    // The call's row: today's says Failed, the new design's who refused it.
    const refused = (await signature(page)) ? "Not run: you denied it" : "Shell Failed"
    await expect(transcript(page).getByRole("button", { name: refused })).toBeVisible()
    await waitForIdle(page)
    expect(existsSync(path.join(project, "denied.txt"))).toBe(false)
    // A denial ends the turn: the model is not asked again, so its follow-up reply stays queued.
    expect(await model.chats()).toHaveLength(1)
    expect(await model.pending()).toBe(1)
  })
})
