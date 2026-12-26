import {
  composer,
  expect,
  lastUserText,
  newSession,
  openProject,
  sendPrompt,
  test,
  transcript,
  waitForReply,
} from "../helpers"
import { signature } from "../../utils/app"
import { messageText, openSessionID, sessionInfo, sessionMessages, slash } from "./support"

// Feature 5: fork from a message. /fork (the "Fork from message" command) lists the session's prompts; picking one
// opens a new session holding everything before it, with that prompt back in the composer to edit and send.

test("forking from the second prompt opens a copy of the first exchange, and the original keeps both", async ({
  page,
  model,
}) => {
  await model.queue({ text: "First exchange answer." }, { text: "Second exchange answer." }, { text: "Answer inside the fork." })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Propose a folder layout")
  await waitForReply(page, "First exchange answer.")
  await sendPrompt(page, "Now propose names for the tests")
  await waitForReply(page, "Second exchange answer.")
  const original = await openSessionID(page)
  // The app named the session after its first prompt.
  expect((await sessionInfo(original)).title).toBe("Propose a folder layout")

  await slash(page, "fork")
  const dialog = page.getByRole("dialog").filter({ hasText: /Fork from (a )?message/ })
  await expect(dialog).toBeVisible()
  // Newest first: both prompts are offered.
  await expect(dialog.getByText("Now propose names for the tests")).toBeVisible()
  await expect(dialog.getByText("Propose a folder layout")).toBeVisible()
  await dialog.getByText("Now propose names for the tests").click()
  // The new design chooses the message first and forks with its button.
  if (await signature(page)) await dialog.getByRole("button", { name: "Fork", exact: true }).click()
  await expect(dialog).toBeHidden()

  // The dialog closes before the app has opened the fork, so the address is still the original's for a moment.
  await expect(page).not.toHaveURL(new RegExp(`/session/${original}`))
  const fork = await openSessionID(page)
  expect(fork).not.toBe(original)
  await expect(composer(page)).toHaveText("Now propose names for the tests")
  await expect(transcript(page).getByText("First exchange answer.")).toBeVisible()
  await expect(transcript(page).getByText("Second exchange answer.")).toHaveCount(0)

  // In the engine: the fork holds the first exchange only, under the original's title marked as a fork.
  const forked = await sessionMessages(fork)
  expect(forked.map((message) => [message.info.role, messageText(message)])).toEqual([
    ["user", "Propose a folder layout"],
    ["assistant", "First exchange answer."],
  ])
  expect((await sessionInfo(fork)).title).toBe("Propose a folder layout (fork #1)")
  expect((await sessionMessages(original)).map(messageText)).toEqual([
    "Propose a folder layout",
    "First exchange answer.",
    "Now propose names for the tests",
    "Second exchange answer.",
  ])

  // Sending the restored prompt in the fork: the model sees the first exchange, never the original's second.
  await composer(page).click()
  await page.keyboard.press("End")
  await page.keyboard.type(", in kebab case")
  await page.keyboard.press("Enter")
  await waitForReply(page, "Answer inside the fork.")
  const chats = await model.chats()
  expect(chats).toHaveLength(3)
  expect(chats[2].session).toBe(fork)
  expect(lastUserText(chats[2].body)).toContain("Now propose names for the tests, in kebab case")
  const history = JSON.stringify(chats[2].body.messages)
  expect(history).toContain("First exchange answer.")
  expect(history).not.toContain("Second exchange answer.")
  expect((await sessionMessages(original)).length).toBe(4)
})
