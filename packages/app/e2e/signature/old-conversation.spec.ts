import { expect, test } from "../utils/test"
import { assistantMessage, composer, posts, rootID, setup, submitButton, userMessage } from "../utils/multiagent"
import { seedSignature } from "./flag"

// The time in a message's ID started over on 2026-08-14, so an ID the clock makes now sorts before those of an older
// conversation. The chat stands in the order of the IDs, and the engine answers only what sorts after the last reply.
const ASKED = "msg_f7cd28700001aaaaaaaaaaaaaa"
const REPLY = "msg_f7cd28800001aaaaaaaaaaaaaa"

for (const on of [true, false])
  test(`${on ? "Signature" : "the older design"}: a message in a conversation of July stands last and goes out as the last`, async ({
    page,
  }) => {
    const app = await setup(page, {
      messages: {
        [rootID]: [
          userMessage(rootID, ASKED, "The question of July"),
          assistantMessage(rootID, REPLY, ASKED, [{ id: "prt_reply", type: "text", text: "The answer of July" }]),
        ],
      },
    })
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
