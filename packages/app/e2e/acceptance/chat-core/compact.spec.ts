import type { Page } from "@playwright/test"
import {
  expect,
  lastUserText,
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
import { messageText, openSessionID, sessionMessages, slash, usageProxy } from "./support"

// Feature 7: compaction. /compact (the "Compact session" command) summarises the conversation on the model's helper
// request; a step that fills the context window compacts on its own and the run continues from the summary.

const SUMMARY = "SUMMARY-OF-SESSION: the layout and the tests were discussed."
const divider = async (page: Page) =>
  transcript(page).locator('[data-slot="session-turn-compaction"]', {
    hasText: (await signature(page)) ? "Conversation compacted" : "Session compacted",
  })

test("/compact summarises the session, and the next turn starts from the summary", async ({ page, model }) => {
  await model.queue(
    { text: "First answer about the layout." },
    { text: "Second answer about the tests." },
    { text: "Answer after compaction." },
  )
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Describe the folder layout")
  await waitForReply(page, "First answer about the layout.")
  await sendPrompt(page, "Describe the test setup")
  await waitForReply(page, "Second answer about the tests.")
  const id = await openSessionID(page)

  // The summary is a helper request (it offers the model no tools), answered with the helper reply set here only.
  await model.setHelper({ text: SUMMARY })
  const before = (await model.hits()).length
  await slash(page, "compact")
  await expect(await divider(page)).toBeVisible()
  await waitForIdle(page)
  await model.setHelper({ text: "" })

  const summary = (await model.hits())
    .slice(before)
    .filter((hit) => hit.kind === "helper" && lastUserText(hit.body).includes("anchored summary"))
  expect(summary).toHaveLength(1)
  const asked = JSON.stringify(summary[0].body.messages)
  expect(asked).toContain("Describe the folder layout")
  expect(asked).toContain("Second answer about the tests.")
  expect(summary[0].session).toBe(id)

  // The engine stored a compaction request and the summary as a summary message.
  const messages = await sessionMessages(id)
  const marker = messages.find((message) => message.parts.some((part) => part.type === "compaction"))
  expect(marker?.info.role).toBe("user")
  const stored = messages.find((message) => message.info.summary === true)
  expect(stored && messageText(stored)).toBe(SUMMARY)

  await sendPrompt(page, "What should we do next?")
  await waitForReply(page, "Answer after compaction.")
  const chats = await model.chats()
  expect(chats).toHaveLength(3)
  const history = JSON.stringify(chats[2].body.messages)
  expect(history).toContain(SUMMARY)
  expect(history).not.toContain("First answer about the layout.")
  expect(history).not.toContain("Describe the folder layout")
  expect(lastUserText(chats[2].body)).toContain("What should we do next?")
})

// The scripted model always reports 20 tokens. Here a loopback proxy in front of it reports 95,000 input tokens for the
// turn that asks to fill the context (the window is 100,000 with 10,000 kept for the reply), as a real provider's usage
// would, so the engine compacts on its own after that turn.
test.describe("automatic compaction", () => {
  const state: { proxy?: Awaited<ReturnType<typeof usageProxy>> } = {}
  test.beforeAll(async () => {
    state.proxy = await usageProxy((prompt) => (prompt.includes("FILL-THE-CONTEXT") ? 95_000 : 12))
    await restartEngine({ config: { provider: { scripted: { options: { baseURL: `${state.proxy.url}/v1` } } } } })
  })
  test.afterAll(async () => {
    await restartEngine()
    await state.proxy?.close()
  })

  test("a step that fills the context window is compacted and the run continues from the summary", async ({
    page,
    model,
  }) => {
    await model.setHelper({ text: SUMMARY })
    await model.queue(
      { text: "Read everything, the context is now full.", tools: [{ name: "glob", input: { pattern: "*" } }] },
      { text: "Continued after compaction." },
    )
    await openProject(page)
    await newSession(page)
    await sendPrompt(page, "FILL-THE-CONTEXT: read every file in the project")
    await waitForReply(page, "Continued after compaction.")
    await expect(await divider(page)).toBeVisible()
    const id = await openSessionID(page)

    // In order: the full step, the summary on the helper request, then the step that continues.
    const chats = await model.chats()
    expect(chats).toHaveLength(2)
    const summaries = (await model.hits()).filter(
      (hit) => hit.kind === "helper" && hit.session === id && lastUserText(hit.body).includes("anchored summary"),
    )
    expect(summaries).toHaveLength(1)
    expect(summaries[0].at).toBeGreaterThan(chats[0].at)
    expect(summaries[0].at).toBeLessThan(chats[1].at)
    expect(JSON.stringify(summaries[0].body.messages)).toContain("FILL-THE-CONTEXT")
    const resumed = JSON.stringify(chats[1].body.messages)
    expect(resumed).toContain(SUMMARY)
    expect(resumed).not.toContain("FILL-THE-CONTEXT")
    expect(resumed).not.toContain("Read everything, the context is now full.")
    expect(lastUserText(chats[1].body)).toContain("Continue if you have next steps")

    const messages = await sessionMessages(id)
    expect(messages.some((message) => message.info.summary === true && messageText(message) === SUMMARY)).toBe(true)
    expect(messages.at(-1)?.info.role).toBe("assistant")
    expect(messageText(messages.at(-1)!)).toBe("Continued after compaction.")
  })
})
