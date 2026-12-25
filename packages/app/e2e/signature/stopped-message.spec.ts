import { followups } from "../utils/app"
import { expect, test, type Page } from "../utils/test"
import {
  assistantMessage,
  composer,
  posts,
  rootID,
  setup,
  submitButton,
  userMessage,
  type Status,
} from "../utils/multiagent"
import { seedSignature } from "./flag"

// A message sent into a running turn, and Stop before the agent has read it: it waits above the box, where it can be
// sent, and is never left in the conversation without an answer.

const REPLY = "msg_0002_assistant"
const headers = { "access-control-allow-origin": "*" }
const row = (page: Page) => followups(page).locator('[data-component="session-followup-row"], [data-slot="row"]')

type Stored = ReturnType<typeof userMessage> | ReturnType<typeof assistantMessage>

/** The root answers. Its engine keeps what is sent to it and, at a Stop, ends what the turn had not read. */
async function busy(page: Page, on: boolean, reads: (text: string) => boolean = () => false) {
  const status: Status = { [rootID]: { type: "busy" } }
  const list: Stored[] = [
    userMessage(rootID, "msg_0001_user", "Count to a thousand"),
    assistantMessage(rootID, REPLY, "msg_0001_user", [{ id: "prt_0002_text", type: "text", text: "One, two" }], {
      completed: false,
    }),
  ]
  const removed: string[] = []
  const app = await setup(page, { status: () => status, messages: { [rootID]: list } })
  const tell = async (item: Stored) => {
    await app.send("message.updated", { sessionID: rootID, info: item.info })
    for (const part of item.parts) await app.send("message.part.updated", { sessionID: rootID, part, time: 1 })
  }
  await page.route(/\/session\/[^/]+\/(?:prompt_async|abort)(?:\?|$)/, async (route) => {
    const request = route.request()
    if (request.method() !== "POST") return route.fallback()
    if (request.url().includes("/prompt_async")) {
      const body = request.postDataJSON()
      const text = body.parts.find((part: { type: string }) => part.type === "text").text
      const sent = userMessage(rootID, body.messageID, text)
      list.push(sent)
      if (reads(text))
        list.push(
          assistantMessage(rootID, `${body.messageID}_reply`, body.messageID, [
            { id: `prt_${body.messageID}_reply`, type: "text", text: "Taken in" },
          ]),
        )
      return route.fallback()
    }
    const last = list.findLastIndex((item) => item.info.role === "assistant")
    for (const item of list.slice(last + 1)) {
      const ending = assistantMessage(rootID, `${item.info.id}_ending`, item.info.id, [])
      Object.assign(ending.info, { error: { name: "MessageAbortedError", data: { message: "Aborted" } } })
      list.push(ending)
      await tell(ending)
    }
    status[rootID] = { type: "idle" }
    await app.send("session.status", { sessionID: rootID, status: { type: "idle" } })
    await route.fulfill({ json: true, headers })
  })
  await page.route(/\/session\/[^/]+\/message\/[^/?]+(?:\?|$)/, async (route) => {
    if (route.request().method() === "OPTIONS")
      return route.fulfill({
        status: 204,
        headers: { ...headers, "access-control-allow-methods": "*", "access-control-allow-headers": "*" },
      })
    if (route.request().method() !== "DELETE") return route.fallback()
    const messageID = new URL(route.request().url()).pathname.split("/").at(-1)!
    removed.push(messageID)
    list.splice(
      list.findIndex((item) => item.info.id === messageID),
      1,
    )
    await app.send("message.removed", { sessionID: rootID, messageID })
    await route.fulfill({ json: true, headers })
  })
  await seedSignature(page, { on, settings: { general: { newLayoutDesigns: true } } })
  await app.open()
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")
  const sent = () => posts(app.capture.session, `/session/${rootID}/prompt_async`)
  const steer = async (text: string) => {
    const before = sent().length
    await composer(page).click()
    await page.keyboard.type(text)
    await page.keyboard.press("Enter")
    await expect.poll(() => sent().length).toBe(before + 1)
    await expect(composer(page)).toHaveText("")
  }
  const stop = async () => {
    await submitButton(page).click()
    await expect(submitButton(page)).not.toHaveAttribute("aria-label", "Stop")
  }
  return { app, sent, steer, stop, removed }
}

const chat = (page: Page, text: string) => page.locator('[data-component="user-message"]').filter({ hasText: text })

for (const on of [true, false]) {
  const design = on ? "Signature" : "the older design"

  test(`${design}: Stop puts what the agent had not read above the box, in its order, where it can be sent`, async ({
    page,
  }) => {
    const { sent, steer, stop, removed } = await busy(page, on)
    await steer("and then this")
    await steer("and that")
    await expect(chat(page, "and then this")).toBeVisible()
    await stop()

    await expect(row(page)).toHaveCount(2)
    await expect(row(page).first()).toContainText("and then this")
    await expect(row(page).last()).toContainText("and that")
    // Once, not here and in the conversation.
    await expect(chat(page, "and then this")).toHaveCount(0)
    await expect.poll(() => removed.length).toBe(4)
    // Stop holds: nothing goes by itself.
    await page.waitForTimeout(500)
    expect(sent()).toHaveLength(2)

    await page.getByRole("button", { name: "Resume", exact: true }).first().click()
    await expect.poll(() => sent().length).toBe(3)
    expect(JSON.stringify(sent().at(-1)!.body)).toContain("and then this")
  })

  test(`${design}: Stop including helpers from the palette puts it above the box as well`, async ({ page }) => {
    const { steer, removed } = await busy(page, on)
    await steer("and then this")
    await page.keyboard.press("ControlOrMeta+Shift+P")
    const palette = page.getByRole("dialog")
    await palette.getByRole("combobox").or(palette.getByRole("textbox")).first().fill("Stop including helpers")
    await palette.getByText("Stop including helpers", { exact: true }).first().click()
    await expect(row(page)).toHaveCount(1)
    await expect(row(page).first()).toContainText("and then this")
    await expect.poll(() => removed.length).toBe(2)
    await expect(chat(page, "and then this")).toHaveCount(0)
  })

  test(`${design}: what the agent had read before the Stop stays in the conversation`, async ({ page }) => {
    const { steer, stop, removed } = await busy(page, on, (text) => text === "and then this")
    await steer("and then this")
    await stop()
    await page.waitForTimeout(500)
    await expect(chat(page, "and then this")).toBeVisible()
    await expect(followups(page)).toHaveCount(0)
    expect(removed).toEqual([])
  })
}
