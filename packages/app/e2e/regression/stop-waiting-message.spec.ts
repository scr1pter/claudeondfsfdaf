import { followups } from "../utils/app"
import { expect, test, type Page } from "../utils/test"
import {
  assistantMessage,
  composer,
  rootID,
  rootTitle,
  session,
  setup,
  submitButton,
  toast,
  userMessage,
  type Status,
} from "../utils/multiagent"

// Before a message goes out the engine is told the mode the message box shows, and it can take seconds to answer. What
// waits for that does not go once the person stopped the conversation, or took a turn back in it.

const UNSENT = "Your message was not sent"
const messages = [
  userMessage(rootID, "msg_0001_user", "Rewrite the parser and keep the old tests green"),
  assistantMessage(
    rootID,
    "msg_0002_assistant",
    "msg_0001_user",
    [{ id: "prt_0002_text", type: "text", text: "Reading the parser first." }],
    { completed: false },
  ),
]

/** A conversation the agent works in, whose engine answers a mode only at `release`. `calls`: what reached it. */
async function working(page: Page, idle = false) {
  const status: Status = idle ? {} : { [rootID]: { type: "busy" } }
  const app = await setup(page, {
    status: () => status,
    messages: { [rootID]: messages },
    capabilities: { permissionMode: true },
  })
  const calls: string[] = []
  page.on("request", (request) => {
    const [, id, what] = new URL(request.url()).pathname.match(/^\/session\/([^/]+)\/(\w+)$/) ?? []
    if (request.method() === "POST" && id === rootID && what) calls.push(what)
  })
  const gate = { open: Promise.withResolvers<void>() }
  await page.route(`**/session/${rootID}/mode*`, async (route) => {
    if (route.request().method() === "POST") await gate.open.promise
    await route.fallback()
  })
  await page.route(/\/session\/[^/]+\/revert(?:\?|$)/, (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: session(rootID, rootTitle, { revert: { messageID: "msg_0001_user" } }),
    }),
  )
  await app.open()
  await expect(submitButton(page)).toHaveAttribute("aria-label", idle ? "Send" : "Stop")
  return { calls, release: () => gate.open.resolve() }
}

async function write(page: Page, text: string) {
  await composer(page).click()
  await page.keyboard.type(text)
}

for (const design of ["old", "new"] as const)
  test.describe(`${design} design`, () => {
    test.use({ design })

    test("Esc keeps a message that still waits in its box, and Enter sends it again, once", async ({ page }) => {
      const { calls, release } = await working(page)
      await write(page, "also check the tests")
      await page.keyboard.press("Enter")
      await expect.poll(() => calls).toEqual(["mode"])
      await page.keyboard.press("Escape")
      await expect(toast(page, UNSENT)).toBeVisible()
      await expect.poll(() => calls).toEqual(["mode", "abort"])
      release()
      await page.waitForTimeout(500)
      expect(calls).toEqual(["mode", "abort"])
      await expect(composer(page)).toHaveText("also check the tests")
      await composer(page).click()
      await page.keyboard.press("Enter")
      await expect.poll(() => calls).toEqual(["mode", "abort", "mode", "prompt_async"])
      await expect(composer(page)).toHaveText("")
    })

    for (const key of ["Escape", "Control+g"])
      test(`${key} keeps a message that still waits where nothing works`, async ({ page }) => {
        const { calls, release } = await working(page, true)
        await write(page, "also check the tests")
        await page.keyboard.press("Enter")
        await expect.poll(() => calls).toEqual(["mode"])
        await page.keyboard.press(key)
        await expect(toast(page, UNSENT)).toBeVisible()
        release()
        await page.waitForTimeout(500)
        expect(calls).toEqual(["mode"])
        await expect(composer(page)).toHaveText("also check the tests")
        await composer(page).click()
        await page.keyboard.press("Enter")
        await expect.poll(() => calls).toEqual(["mode", "mode", "prompt_async"])
        await expect(composer(page)).toHaveText("")
      })

    test(
      design === "new"
        ? "where nothing works, Send is Stop while a message waits, and a double click on Send does not press it"
        : "where nothing works, Send says it is busy while a message waits",
      async ({ page }) => {
        const { calls, release } = await working(page, true)
        await write(page, "also check the tests")
        await submitButton(page).dblclick()
        await expect.poll(() => calls).toEqual(["mode"])
        if (design === "old") {
          await expect(submitButton(page)).toHaveAttribute("aria-label", "Send")
          await expect(submitButton(page)).toHaveAttribute("aria-busy", "true")
          await expect(submitButton(page)).toBeDisabled()
          return
        }
        await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")
        await expect(submitButton(page)).not.toHaveAttribute("aria-busy")
        await page.waitForTimeout(500)
        await expect(toast(page, UNSENT)).toHaveCount(0)
        // Other words on Enter wait for this one, as ever.
        await composer(page).click()
        await page.keyboard.press("Enter")
        await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")
        await submitButton(page).click()
        await expect(toast(page, UNSENT)).toBeVisible()
        await expect(submitButton(page)).toHaveAttribute("aria-label", "Send")
        release()
        await page.waitForTimeout(500)
        expect(calls).toEqual(["mode"])
        await expect(composer(page)).toHaveText("also check the tests")
        await submitButton(page).click()
        await expect.poll(() => calls).toEqual(["mode", "mode", "prompt_async"])
        await expect(composer(page)).toHaveText("")
      },
    )

    test("Esc keeps a queued message that was steered, and the queue waits for Resume", async ({ page }) => {
      const { calls, release } = await working(page)
      release()
      await write(page, "queued words")
      await page.keyboard.press("Alt+Enter")
      await expect(followups(page)).toContainText("queued words")
      const held = Promise.withResolvers<void>()
      await page.route(`**/session/${rootID}/mode*`, async (route) => {
        await held.promise
        await route.fallback()
      })
      calls.length = 0
      await followups(page)
        .getByRole("button", { name: /^(Steer|Send now)/ })
        .first()
        .click()
      await expect.poll(() => calls).toEqual(["mode"])
      await composer(page).click()
      await page.keyboard.press("Escape")
      await expect.poll(() => calls).toEqual(["mode", "abort"])
      held.resolve()
      await page.waitForTimeout(500)
      expect(calls).toEqual(["mode", "abort"])
      await expect(followups(page)).toContainText("queued words")
      await expect(followups(page).getByRole("status")).toContainText("Queue paused")
    })

    test("an undo is not made final by a message that waits", async ({ page }) => {
      const { calls, release } = await working(page)
      await write(page, "next thing")
      await page.keyboard.press("Enter")
      await expect.poll(() => calls).toEqual(["mode"])
      await page.getByRole("button", { name: "Revert message", exact: true }).first().press("Enter")
      await expect(toast(page, UNSENT)).toBeVisible()
      await expect.poll(() => calls).toEqual(["mode", "abort", "revert"])
      release()
      await page.waitForTimeout(500)
      expect(calls).toEqual(["mode", "abort", "revert"])
      await expect(composer(page)).toContainText("next thing")
      await expect(composer(page)).toContainText("Rewrite the parser")
    })
  })
