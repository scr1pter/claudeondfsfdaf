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

// The time in a message's ID started over on 2026-08-14, so an ID the clock makes now sorts before those of an older
// conversation. The chat stands in the order of the IDs, and the engine answers only what sorts after the last reply.
const ASKED = "msg_f7cd28700001aaaaaaaaaaaaaa"
const REPLY = "msg_f7cd28800001aaaaaaaaaaaaaa"

const july = [
  userMessage(rootID, ASKED, "The question of July"),
  assistantMessage(rootID, REPLY, ASKED, [{ id: "prt_reply", type: "text", text: "The answer of July" }]),
]

/** Holds back every read of the conversation's messages until it is called. */
async function holdMessages(page: Page) {
  const held = Promise.withResolvers<void>()
  const asked = Promise.withResolvers<void>()
  await page.route(
    (url) => url.pathname === `/session/${rootID}/message`,
    async (route) => {
      if (route.request().method() !== "GET") return route.fallback()
      asked.resolve()
      await held.promise
      await route.fallback()
    },
  )
  return { asked: asked.promise, release: held.resolve }
}

for (const on of [true, false]) {
  test(`${on ? "Signature" : "the older design"}: a message in a conversation of July stands last and goes out as the last`, async ({
    page,
  }) => {
    const app = await setup(page, { messages: { [rootID]: july } })
    await seedSignature(page, { on, settings: { general: { newLayoutDesigns: true } } })
    await app.open()
    await expect(page.getByText("The answer of July")).toBeVisible()
    await composer(page).click()
    await page.keyboard.type("And what now")
    await submitButton(page).click()

    const sent = page.locator('[data-component="user-message"]').filter({ hasText: "And what now" })
    await expect(sent).toBeVisible()
    const answer = await page.getByText("The answer of July").boundingBox()
    expect((await sent.boundingBox())!.y).toBeGreaterThan(answer!.y)
    const posted = () => posts(app.capture.session, `/session/${rootID}/prompt_async`)
    await expect.poll(() => posted().length).toBe(1)
    expect((posted()[0].body as { messageID: string }).messageID > REPLY).toBe(true)
  })

  // The older design shows its message box only once the conversation is read.
  if (on)
    test("Signature: a message sent before a conversation of July is read goes out as its last", async ({ page }) => {
      const app = await setup(page, { messages: { [rootID]: july } })
      await seedSignature(page, { on: true, settings: { general: { newLayoutDesigns: true } } })
      const messages = await holdMessages(page)
      await app.open()
      await messages.asked
      await composer(page).click()
      await page.keyboard.type("And what now")
      await submitButton(page).click()
      const posted = () => posts(app.capture.session, `/session/${rootID}/prompt_async`)
      await page.waitForTimeout(1500)
      expect(posted()).toHaveLength(0)

      messages.release()
      await expect.poll(() => posted().length).toBe(1)
      expect((posted()[0].body as { messageID: string }).messageID > REPLY).toBe(true)
      const sent = page.locator('[data-component="user-message"]').filter({ hasText: "And what now" })
      await expect(sent).toBeVisible()
      const answer = await page.getByText("The answer of July").boundingBox()
      expect((await sent.boundingBox())!.y).toBeGreaterThan(answer!.y)
    })

  test(`${on ? "Signature" : "the older design"}: a queued message of a conversation of July that is not open goes out as its last`, async ({
    page,
  }) => {
    const status: Status = { [rootID]: { type: "busy" } }
    const app = await setup(page, { status: () => status, messages: { [rootID]: july } })
    await seedSignature(page, { on, settings: { general: { newLayoutDesigns: true, followup: "queue" } } })
    await app.open()
    await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")
    await composer(page).click()
    await page.keyboard.type("And what now")
    await submitButton(page).click()
    await expect(followups(page)).toContainText("And what now")

    // A window that never opened the conversation.
    const messages = await holdMessages(page)
    await page.goto("/")
    await expect(followups(page)).toHaveCount(0)
    status[rootID] = { type: "idle" }
    await expect(async () => {
      await app.send("session.status", { sessionID: rootID, status: { type: "idle" } })
      await Promise.race([messages.asked, page.waitForTimeout(1000).then(() => Promise.reject(new Error("not asked")))])
    }).toPass()
    const posted = () => posts(app.capture.session, `/session/${rootID}/prompt_async`)
    expect(posted()).toHaveLength(0)
    messages.release()
    await expect.poll(() => posted().length).toBe(1)
    expect((posted()[0].body as { messageID: string }).messageID > REPLY).toBe(true)
  })

  test(`${on ? "Signature" : "the older design"}: a message goes out after July's also where later ones sort before them`, async ({
    page,
  }) => {
    // Sent after that day and never answered: the newest page holds these two and says that there are older ones.
    const lost = [
      userMessage(rootID, "msg_2ab800000001aaaaaaaaaaaaaa", "Are you there", Date.now()),
      userMessage(rootID, "msg_2ab800001001aaaaaaaaaaaaaa", "Hello", Date.now()),
    ]
    const held = Promise.withResolvers<void>()
    const app = await setup(page)
    await seedSignature(page, { on, settings: { general: { newLayoutDesigns: true } } })
    await page.route(
      (url) => url.pathname === `/session/${rootID}/message`,
      async (route) => {
        if (route.request().method() !== "GET") return route.fallback()
        const older = new URL(route.request().url()).searchParams.get("before") === "older"
        if (older) await held.promise
        return route.fulfill({
          json: older ? july : lost,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-expose-headers": "x-next-cursor",
            ...(older ? {} : { "x-next-cursor": "older" }),
          },
        })
      },
    )
    await app.open()
    await expect(page.getByText("Hello", { exact: true })).toBeVisible()
    await composer(page).click()
    await page.keyboard.type("And what now")
    await submitButton(page).click()
    const posted = () => posts(app.capture.session, `/session/${rootID}/prompt_async`)
    await page.waitForTimeout(1500)
    expect(posted()).toHaveLength(0)

    held.resolve()
    await expect.poll(() => posted().length).toBe(1)
    expect((posted()[0].body as { messageID: string }).messageID > REPLY).toBe(true)
  })
}
