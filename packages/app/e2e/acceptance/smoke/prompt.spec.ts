import { expect, lastUserText, newSession, openProject, sendPrompt, test, waitForReply } from "../helpers"

test("a prompt in the opened project gets the scripted reply", async ({ page, model }) => {
  await model.text("Pong from the scripted model.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Say pong")
  await waitForReply(page, "Pong from the scripted model.")

  const chats = await model.chats()
  expect(chats.map((hit) => hit.source)).toEqual(["queue"])
  expect(lastUserText(chats[0].body)).toContain("Say pong")
})
