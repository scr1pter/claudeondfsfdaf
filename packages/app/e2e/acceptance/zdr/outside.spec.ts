import type { Locator, Page, Route } from "@playwright/test"
import { signature } from "../../utils/app"
import { composer, expect, harness, newSession, openProject, sendPrompt, test, waitForReply } from "../helpers"
import { openHelp } from "../models/support"
import { forgetZdr, setZdr } from "./support"

// What the app itself would send to a service no agreement covers, under zero data retention: a question for the help
// assistant, which goes to vectordev.ai, and speech, which the browser version hands to the browser's own recognition.
// Both stay off while it is on and while the app cannot tell. The help service is answered here, so a question that
// gets out is counted, and the page gets a speech engine that counts how often it listens.

test.use({
  allowedErrors: { "the specs make the engine's zero data retention answer fail": /\/zdr\b|status of 500/ },
})

const HELP_ON =
  "The help assistant is off while zero data retention is on, because it sends your question to vectordev.ai. The Vector docs answer most questions without it."
const HELP_UNKNOWN =
  "Vector can't tell whether zero data retention is on. The help assistant stays off until it can, because it sends your question to vectordev.ai. The Vector docs answer most questions without it."
/** The new design's words for it. */
const HELP_UNREAD =
  "Your question was not sent. Vector could not check whether zero data retention is on, and the help assistant is off while it is."
const DICTATION =
  "because your browser may send what you say to its maker's speech service. The desktop app writes it out on your computer."

test.afterEach(async () => {
  await setZdr(false)
})

test.afterAll(forgetZdr)

test("the help assistant sends no question until the app knows zero data retention is off", async ({ page }) => {
  const sent = await helpService(page)
  await setZdr(true)
  const waiting: Route[] = []
  const answers = { hold: false, fail: true }
  await page.route(`${harness().engine}/zdr*`, async (route) => {
    if (answers.fail) return route.fulfill({ status: 500, json: {}, headers: { "access-control-allow-origin": "*" } })
    if (!answers.hold) return route.fallback()
    waiting.push(route)
  })
  await openProject(page)
  // The sidebar, and Help in it, shows inside a conversation.
  await newSession(page)
  const help = await openHelp(page)

  // An answer the app cannot read is not a no.
  await ask(help, "Is my customer list private?")
  await expect(help.getByText((await signature(page)) ? HELP_UNREAD : HELP_UNKNOWN)).toBeVisible()
  expect(sent).toEqual([])
  // It is back in the box to ask again, and not among the turns a later question sends along.
  await expect(help.getByPlaceholder("Ask about Vector…")).toHaveValue("Is my customer list private?")

  // Nor is an answer that has not come yet, as while the engine is still starting.
  answers.fail = false
  answers.hold = true
  await ask(help, "Where do I paste my customer list?")
  await expect.poll(() => waiting.length).toBeGreaterThan(0)
  await page.waitForTimeout(500)
  expect(sent).toEqual([])

  // The engine answers that it is on: the question is refused, and nothing was sent meanwhile.
  answers.hold = false
  await Promise.all(waiting.splice(0).map((route) => route.fallback()))
  await expect(help.getByText(HELP_ON)).toBeVisible()
  expect(sent).toEqual([])

  // Once it is off, a question goes and its answer shows.
  await setZdr(false)
  await ask(help, "How do I add a model?")
  await expect(help.getByText("Open Settings, then Models.")).toBeVisible()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ messages: [{ role: "user", content: "How do I add a model?" }] })
  expect(JSON.stringify(sent)).not.toContain("customer list")
})

test("dictation in the browser stays off under zero data retention, and in a conversation that started under it", async ({
  page,
  model,
}) => {
  await page.addInitScript(() => {
    class Recognition {
      onresult?: (event: unknown) => void
      onend?: () => void
      start() {
        const scope = window as unknown as { listened?: number }
        scope.listened = (scope.listened ?? 0) + 1
        setTimeout(() => {
          this.onresult?.({ results: [Object.assign([{ transcript: "spoken words" }], { isFinal: true })] })
          this.onend?.()
        }, 50)
      }
      stop() {}
      abort() {}
    }
    Object.assign(window, { webkitSpeechRecognition: Recognition })
    navigator.mediaDevices.getUserMedia = async () => new MediaStream()
  })
  const listened = () => page.evaluate(() => (window as unknown as { listened?: number }).listened ?? 0)
  const mic = page.locator('[data-action="prompt-mic"]')
  await setZdr(true)
  await openProject(page)
  await newSession(page)
  await expectMic(page, `Dictation is off while zero data retention is on, ${DICTATION}`)
  await expect(mic).toBeDisabled()
  await model.text("Noted.")
  await sendPrompt(page, "Remember the plan")
  await waitForReply(page, "Noted.")
  await expect(mic).toBeDisabled()

  // Turned off, the conversation that started under it keeps it off, and a new one offers it.
  await setZdr(false)
  await expectMic(
    page,
    `Dictation is off in this conversation, because it started under zero data retention and your browser may send what you say to its maker's speech service. The desktop app writes it out on your computer.`,
  )
  await expect(mic).toBeDisabled()
  expect(await listened()).toBe(0)
  await openProject(page)
  await newSession(page)
  await expectMic(page, "Dictate prompt")
  await mic.click()
  await expect(composer(page)).toContainText("spoken words")
  expect(await listened()).toBe(1)
})

/** Stands in for vectordev.ai's help service, and keeps every question that reaches it. */
async function helpService(page: Page) {
  const sent: unknown[] = []
  await page.route("**/api/help/chat", async (route) => {
    sent.push(route.request().postDataJSON())
    await route.fulfill({ json: { reply: "Open Settings, then Models." } })
  })
  return sent
}

async function ask(help: Locator, question: string) {
  await help.getByPlaceholder("Ask about Vector…").fill(question)
  await help.getByPlaceholder("Ask about Vector…").press("Enter")
}

/** What the microphone says of itself: in its title, or in the new design's tooltip. */
async function expectMic(page: Page, text: string) {
  const mic = page.locator('[data-action="prompt-mic"]')
  if (!(await signature(page))) return expect(mic).toHaveAttribute("title", text)
  await page.mouse.move(0, 0)
  await expect(page.getByRole("tooltip")).toHaveCount(0)
  await mic.hover()
  await expect(page.getByRole("tooltip")).toHaveText(text)
}
