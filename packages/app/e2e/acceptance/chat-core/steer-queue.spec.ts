import path from "node:path"
import type { Page } from "@playwright/test"
import { signature } from "../../utils/app"
import {
  composer,
  expect,
  harness,
  lastUserText,
  messagesOf,
  newSession,
  openProject,
  openSettings,
  pickOption,
  sendPrompt,
  test,
  transcript,
  waitForReply,
} from "../helpers"
import { messageText, openSessionID, sessionMessages, submitButton } from "./support"

// Feature 2: follow-ups while Vector works. Steer (the default) joins a message to the running turn at its next step;
// Queue holds it until the turn ends; Alt+Enter does the other for one message.

const readme = () => ({ name: "read", input: { filePath: path.join(harness().project, "README.md") } })
const dock = (page: Page) => page.locator('[data-component="session-followup-dock"]')
const userBubble = (page: Page, text: string) =>
  transcript(page).locator('[data-component="user-message"]').filter({ hasText: text })

/** Sends `text` from the composer with `key` while the turn runs, without waiting for it to show in the transcript. */
async function follow(page: Page, text: string, key = "Enter") {
  await composer(page).click()
  await page.keyboard.type(text)
  await page.keyboard.press(key)
  await expect(composer(page)).toHaveText("")
}

test("Enter while a turn runs steers: the message joins the turn's next step", async ({ page, model }) => {
  // The first step calls a tool and keeps its stream open, so the turn is still on that step when the follow-up goes.
  await model.queue({ tools: [readme()], hold: 6_000 }, { text: "Read it, and noted your follow-up." })
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Read the README and summarise it")
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")

  // With text typed, the button names what Enter will do: Send, which steers.
  await composer(page).click()
  await page.keyboard.type("Also mention the licence")
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Send")
  await page.keyboard.press("Enter")
  await expect(userBubble(page, "Also mention the licence")).toBeVisible()
  await expect(dock(page)).toHaveCount(0)
  await waitForReply(page, "Read it, and noted your follow-up.")

  // Two provider requests in one run: the second answers the tool's result and carries the steered message last.
  const chats = await model.chats()
  expect(chats).toHaveLength(2)
  expect(JSON.stringify(chats[0].body.messages)).not.toContain("Also mention the licence")
  expect(messagesOf(chats[1].body).some((message) => message.role === "tool")).toBe(true)
  expect(lastUserText(chats[1].body)).toContain("Also mention the licence")

  // The engine stored the steered message between the tool step and the answer, which replies to it.
  const messages = await sessionMessages(await openSessionID(page))
  expect(messages.map((message) => message.info.role)).toEqual(["user", "assistant", "user", "assistant"])
  expect(messageText(messages[2])).toBe("Also mention the licence")
  expect(messages[3].info.parentID).toBe(messages[2].info.id)
})

test("Alt+Enter while a turn runs queues: the message waits in the dock and goes once the turn ends", async ({
  page,
  model,
}) => {
  await model.queue(
    { tools: [readme()], hold: 6_000 },
    { text: "Finished the first request." },
    { text: "Answered the queued message." },
  )
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "Read the README and summarise it")
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")

  await follow(page, "Then list the open questions", "Alt+Enter")
  await expect(dock(page)).toBeVisible()
  await expect(dock(page)).toHaveAttribute("aria-label", "1 queued message")
  await expect(dock(page).locator('[data-component="session-followup-row"]')).toHaveText(/Then list the open questions/)
  // Queued, not sent: the transcript does not show it while the turn runs.
  await expect(userBubble(page, "Then list the open questions")).toHaveCount(0)

  await expect(answers(page, "Finished the first request.")).toBeVisible()
  await expect(userBubble(page, "Then list the open questions")).toBeVisible()
  await expect(dock(page)).toHaveCount(0)
  await waitForReply(page, "Answered the queued message.")

  // The turn's second step never saw the queued message; it went out as a turn of its own after the first ended.
  const chats = await model.chats()
  expect(chats).toHaveLength(3)
  expect(JSON.stringify(chats[1].body.messages)).not.toContain("Then list the open questions")
  expect(lastUserText(chats[1].body)).toContain("Read the README and summarise it")
  expect(lastUserText(chats[2].body)).toContain("Then list the open questions")
  expect(chats[2].at).toBeGreaterThan(chats[1].at)
})

test("with Queue chosen in Settings, Enter queues; Delete drops a queued message and Steer sends one now", async ({
  page,
  model,
}) => {
  // bug: a select row in the Settings dialog cannot be changed. Clicking the row's list button opens the list and
  // closes it at once (the dialog's focus trap pulls focus back to the tab button); from the keyboard (focus, Enter)
  // the list opens but its options sit under the dialog, aria-hidden, and a click on one lands on the row behind it.
  // Repro: Settings > General > Follow-up behavior (or Stop button), click the list: no option can be picked.
  // Suspect: SelectRow in app/src/components/settings-v2/parts/page.tsx renders SelectV2 without a mount inside the
  // dialog or an overlay z-index (SelectV2 portals to body by default); computer.tsx passes
  // mount=closest('[data-slot="dialog-content"]') and vectorscope.tsx passes portalMount and overlayZIndex.
  await model.queue({ tools: [readme()], hold: 10_000 }, { text: "Answered the steered follow-up." })
  await openProject(page)
  test.fail(!(await signature(page)), "bug: Settings select lists close at once or open under the Settings dialog")
  const settings = await openSettings(page, "General")
  await pickOption(settings, "Follow-up behavior", "Queue")
  await page.keyboard.press("Escape")
  await expect(settings).toBeHidden()

  await newSession(page)
  await sendPrompt(page, "Read the README and summarise it")
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")

  // In Queue mode the button names Queue, and plain Enter queues.
  await composer(page).click()
  await page.keyboard.type("Drop this follow-up")
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Queue")
  await page.keyboard.press("Enter")
  await expect(dock(page)).toHaveAttribute("aria-label", "1 queued message")
  await follow(page, "Keep this follow-up")
  await expect(dock(page)).toHaveAttribute("aria-label", "2 queued messages")

  const rows = dock(page).locator('[data-component="session-followup-row"]')
  await rows.filter({ hasText: "Drop this follow-up" }).getByRole("button", { name: "Delete" }).click()
  await expect(dock(page)).toHaveAttribute("aria-label", "1 queued message")
  await rows.filter({ hasText: "Keep this follow-up" }).getByRole("button", { name: "Steer" }).click()
  await expect(dock(page)).toHaveCount(0)
  await expect(userBubble(page, "Keep this follow-up")).toBeVisible()
  await waitForReply(page, "Answered the steered follow-up.")

  // Steer joined the running turn: its second step carries the message. The deleted one never reached the model.
  const chats = await model.chats()
  expect(chats).toHaveLength(2)
  expect(messagesOf(chats[1].body).some((message) => message.role === "tool")).toBe(true)
  expect(lastUserText(chats[1].body)).toContain("Keep this follow-up")
  expect(JSON.stringify(chats.map((hit) => hit.body.messages))).not.toContain("Drop this follow-up")
  const texts = (await sessionMessages(await openSessionID(page))).map(messageText)
  expect(texts).toContain("Keep this follow-up")
  expect(texts).not.toContain("Drop this follow-up")
})

function answers(page: Page, text: string) {
  return transcript(page)
    .locator('[data-slot="session-turn-assistant-content"]')
    .getByText(text)
    .filter({ visible: true })
    .first()
}
