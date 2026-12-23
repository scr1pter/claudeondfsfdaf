import { readdir, rm } from "node:fs/promises"
import path from "node:path"
import type { Page, Route } from "@playwright/test"
import {
  composer,
  expect,
  harness,
  newSession,
  openProject,
  restartEngine,
  sendPrompt,
  test,
  waitForReply,
} from "../helpers"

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
const DICTATION =
  "because your browser may send what you say to its maker's speech service. The desktop app writes it out on your computer."

test.afterEach(async () => {
  await setZdr(false)
})

// The confirmed copy outlives an engine restart (zdr.spec.ts says why it is removed).
test.afterAll(async () => {
  for (const folder of ["xdg/state/vector", "xdg/data/vector"].map((name) => path.join(harness().root, name))) {
    const files = await readdir(folder).catch(() => [])
    await Promise.all(
      files
        .filter((file) => file.startsWith("zdr-confirmed-"))
        .map((file) => rm(path.join(folder, file), { force: true })),
    )
  }
  await restartEngine()
})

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
  await ask(page, "Is my customer list private?")
  await expect(help.getByText(HELP_UNKNOWN)).toBeVisible()
  expect(sent).toEqual([])
  // It is back in the box to ask again, and not among the turns a later question sends along.
  await expect(page.getByPlaceholder("Ask about Vector…")).toHaveValue("Is my customer list private?")

  // Nor is an answer that has not come yet, as while the engine is still starting.
  answers.fail = false
  answers.hold = true
  await ask(page, "Where do I paste my customer list?")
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
  await ask(page, "How do I add a model?")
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
  await expect(mic).toHaveAttribute("title", `Dictation is off while zero data retention is on, ${DICTATION}`)
  await expect(mic).toBeDisabled()
  await model.text("Noted.")
  await sendPrompt(page, "Remember the plan")
  await waitForReply(page, "Noted.")
  await expect(mic).toBeDisabled()

  // Turned off, the conversation that started under it keeps it off, and a new one offers it.
  await setZdr(false)
  await expect(mic).toHaveAttribute(
    "title",
    `Dictation is off in this conversation, because it started under zero data retention and your browser may send what you say to its maker's speech service. The desktop app writes it out on your computer.`,
  )
  await expect(mic).toBeDisabled()
  expect(await listened()).toBe(0)
  await openProject(page)
  await newSession(page)
  await expect(mic).toHaveAttribute("title", "Dictate prompt")
  await mic.click()
  await expect(composer(page)).toContainText("spoken words")
  expect(await listened()).toBe(1)
})

/** Turns zero data retention on or off as its owner, over the engine's own route. */
async function setZdr(enabled: boolean) {
  const response = await fetch(`${harness().engine}/zdr`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled, confirm: true }),
  })
  expect(response.status, await response.clone().text()).toBe(200)
  expect((await response.json()).enabled).toBe(enabled)
}

/** Stands in for vectordev.ai's help service, and keeps every question that reaches it. */
async function helpService(page: Page) {
  const sent: unknown[] = []
  await page.route("**/api/help/chat", async (route) => {
    sent.push(route.request().postDataJSON())
    await route.fulfill({ json: { reply: "Open Settings, then Models." } })
  })
  return sent
}

async function openHelp(page: Page) {
  await page.getByRole("button", { name: "Help", exact: true }).click()
  await page.getByRole("button", { name: "Diagnostics" }).click()
  const help = page.getByRole("complementary", { name: "Vector Help AI Assistant" })
  await expect(help).toBeVisible()
  return help
}

async function ask(page: Page, question: string) {
  await page.getByPlaceholder("Ask about Vector…").fill(question)
  await page.getByPlaceholder("Ask about Vector…").press("Enter")
}
