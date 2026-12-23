import path from "node:path"
import {
  expect,
  harness,
  messagesOf,
  newSession,
  openProject,
  README,
  sendPrompt,
  test,
  textOf,
  transcript,
  waitForReply,
} from "../helpers"

test("a scripted read of README.md runs and its result shows", async ({ page, model }) => {
  await model.tool("read", { filePath: path.join(harness().project, "README.md") }, "The README names the project.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Read the README")
  await waitForReply(page, "The README names the project.")

  // The engine ran the read and answered the model's call with the file, line by line.
  const chats = await model.chats()
  expect(chats).toHaveLength(2)
  const result = messagesOf(chats[1].body).at(-1)
  expect(result?.role).toBe("tool")
  README.split("\n")
    .filter(Boolean)
    .forEach((line) => expect(textOf(result)).toContain(line))

  // The transcript groups the read; opening the group names the file.
  const read = transcript(page).getByRole("button", { name: /1 read/ })
  await read.click()
  await expect(read).toHaveAttribute("aria-expanded", "true")
  await expect(transcript(page).getByText("README.md", { exact: true })).toBeVisible()
})
