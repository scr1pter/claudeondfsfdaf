import { expect, test, type Page, type Route } from "@playwright/test"
import { assistantMessage, composer, rootID, rootTitle, setup, userMessage, type Status } from "../utils/multiagent"
import { expectSessionTitle } from "../utils/waits"

// Desktop follow-ups (5.I.1): each queued send carries the message ID its queue item claimed, so a page reloaded while
// that send is on its way asks the engine whether it already has the message before sending it again. A reload in the
// middle of a drain must never send a queued message twice, and the rest of the queue still goes out.

const ASSISTANT = "msg_0002_assistant"
const dock = (page: Page) => page.locator('[data-component="session-followup-dock"]')
const rows = (page: Page) => dock(page).locator('[data-component="session-followup-row"]')
const cors = { "access-control-allow-origin": "*" }

/** The root is mid-turn: its assistant message has not completed. */
function running() {
  return [
    userMessage(rootID, "msg_0001_user", "Rewrite the parser and keep the old tests green"),
    assistantMessage(
      rootID,
      ASSISTANT,
      "msg_0001_user",
      [{ id: "prt_0002_text", type: "text", text: "Reading the parser first." }],
      { completed: false },
    ),
  ]
}

async function queue(page: Page, text: string) {
  await composer(page).click()
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
  await expect(rows(page).filter({ hasText: text })).toHaveCount(1)
}

test("a reload while a queued message is being sent sends each queued message once, and the queue drains", async ({
  page,
}) => {
  const status: Status = { [rootID]: { type: "busy" } }
  const app = await setup(page, {
    status: () => status,
    messages: { [rootID]: running() },
    settings: { followup: "queue" },
  })

  // The engine as the queue sees it: every prompt that reached it, by the message ID the send carried. The first one
  // reaches it, but its answer is still on its way when the page reloads.
  const sent: { messageID: unknown; body: string }[] = []
  const taken = new Set<string>()
  const checked: string[] = []
  let reloaded = () => {}
  const afterReload = new Promise<void>((resolve) => (reloaded = resolve))
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, async (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback()
    const body = route.request().postDataJSON() as { messageID?: unknown }
    sent.push({ messageID: body.messageID, body: JSON.stringify(body) })
    if (typeof body.messageID === "string") taken.add(body.messageID)
    if (sent.length === 1) {
      await afterReload
      // The page that sent it is gone; nothing is left to answer.
      return route.abort().catch(() => undefined)
    }
    return route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: "{}" })
  })
  // `GET /session/:id/message/:messageID`: found only for a message the engine took.
  await page.route(/\/session\/[^/]+\/message\/[^/?]+(?:\?|$)/, (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback()
    const messageID = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop() ?? "")
    checked.push(messageID)
    if (taken.has(messageID))
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: cors,
        body: JSON.stringify(userMessage(rootID, messageID, "queued")),
      })
    return route.fulfill({
      status: 404,
      contentType: "application/json",
      headers: cors,
      body: JSON.stringify({ name: "NotFoundError", data: { message: `Message not found: ${messageID}` } }),
    })
  })

  await app.open()
  const first = "Then run the benchmark again"
  const second = "Then update the changelog"
  await queue(page, first)
  await queue(page, second)
  await expect(rows(page)).toHaveCount(2)
  expect(sent).toHaveLength(0)

  // The turn ends: the first message goes out, and the second waits for the turn it starts.
  status[rootID] = { type: "idle" }
  await app.send("session.status", { sessionID: rootID, status: { type: "idle" } })
  await expect.poll(() => sent.length, { timeout: 15_000 }).toBe(1)
  expect(sent[0]!.body).toContain(first)
  const claimed = sent[0]!.messageID
  expect(typeof claimed).toBe("string")

  // Reload while that send is still on its way.
  await page.reload()
  reloaded()
  await expectSessionTitle(page, rootTitle)

  // The reloaded page finds the engine already has the first message, so it sends only the second, and the queue
  // drains.
  await expect.poll(() => sent.length, { timeout: 15_000 }).toBe(2)
  await expect(rows(page)).toHaveCount(0)
  await page.waitForTimeout(1_000)
  expect(checked).toContain(claimed as string)
  expect(sent.filter((item) => item.body.includes(first))).toHaveLength(1)
  expect(sent.filter((item) => item.body.includes(second))).toHaveLength(1)
  expect(sent[1]!.body).toContain(second)
  expect(typeof sent[1]!.messageID).toBe("string")
  expect(sent[1]!.messageID).not.toBe(claimed)
  expect(sent).toHaveLength(2)
})
