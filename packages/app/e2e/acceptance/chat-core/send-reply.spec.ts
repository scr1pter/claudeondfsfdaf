import {
  answers,
  expect,
  lastUserText,
  newSession,
  openProject,
  sendPrompt,
  test,
  transcript,
  waitForIdle,
  waitForReply,
} from "../helpers"
import { messageText, modelState, openSessionID, sessionMessages, submitButton } from "./support"

// Feature 1: send a message and get a streamed reply.
test("a sent message streams the model's reply into the transcript, and the engine keeps both", async ({
  page,
  model,
}) => {
  // The reply's text arrives at once and its stream stays open for three seconds: the text must show while the turn
  // still runs, which only a streamed reply does.
  await model.queue({ text: "Streaming answer from the scripted model.", hold: 3_000 })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Summarise the README for me")

  const id = await openSessionID(page)
  await expect(answers(page).getByText("Streaming answer from the scripted model.").first()).toBeVisible()
  // Still running: the header says so, the composer offers Stop and the model's stream is open.
  await expect(page.locator("[data-vector-session-status]").first()).not.toHaveAttribute("data-status", "ready")
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")
  expect((await modelState()).open).toBe(1)

  await waitForIdle(page)
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Send")

  // The engine sent one turn, on the scripted model, with the prompt as its last user message.
  const chats = await model.chats()
  expect(chats).toHaveLength(1)
  expect(chats[0].body.model).toBe("test-model")
  expect(chats[0].body.stream).toBe(true)
  expect(lastUserText(chats[0].body)).toContain("Summarise the README for me")
  expect(chats[0].session).toBe(id)

  // And it stored the exchange: the prompt, then the answer, finished.
  const messages = await sessionMessages(id)
  expect(messages.map((message) => message.info.role)).toEqual(["user", "assistant"])
  expect(messageText(messages[0])).toBe("Summarise the README for me")
  expect(messageText(messages[1])).toBe("Streaming answer from the scripted model.")
  expect(messages[1].info.finish).toBe("stop")
  expect(messages[1].info.error).toBeUndefined()

  // A reload reads the transcript back from the engine.
  await page.reload()
  await expect(
    transcript(page).locator('[data-component="user-message"]').filter({ hasText: "Summarise the README for me" }),
  ).toBeVisible()
  await waitForReply(page, "Streaming answer from the scripted model.")
  expect(await model.chats()).toHaveLength(1)
})

test("a second message in the same session carries the first exchange to the model", async ({ page, model }) => {
  await model.queue({ text: "First answer." }, { text: "Second answer." })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Describe the project layout")
  await waitForReply(page, "First answer.")
  const id = await openSessionID(page)
  await sendPrompt(page, "Now list the files you would change")
  await waitForReply(page, "Second answer.")

  const chats = await model.chats()
  expect(chats).toHaveLength(2)
  expect(chats.map((hit) => hit.session)).toEqual([id, id])
  // The second turn's history holds the first prompt and answer before the new prompt.
  const history = JSON.stringify(chats[1].body.messages)
  expect(history).toContain("Describe the project layout")
  expect(history).toContain("First answer.")
  expect(lastUserText(chats[1].body)).toContain("Now list the files you would change")
  expect((await sessionMessages(id)).map((message) => message.info.role)).toEqual([
    "user",
    "assistant",
    "user",
    "assistant",
  ])
})
