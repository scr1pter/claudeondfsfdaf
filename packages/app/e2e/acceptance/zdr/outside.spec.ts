import { readdir, rm } from "node:fs/promises"
import path from "node:path"
import type { Page, Route } from "@playwright/test"
import { expect, harness, newSession, openProject, restartEngine, test } from "../helpers"

// What the app itself would send to a service no agreement covers, under zero data retention: a question for the help
// assistant, which goes to vectordev.ai. It stays off while zero data retention is on and while the app cannot tell. The
// help service is answered here, so a question that gets out is counted.

test.use({
  allowedErrors: { "the specs make the engine's zero data retention answer fail": /\/zdr\b|status of 500/ },
})

const HELP_ON =
  "The help assistant is off while zero data retention is on, because it sends your question to vectordev.ai. The Vector docs answer most questions without it."
const HELP_UNKNOWN =
  "Vector can't tell whether zero data retention is on. The help assistant stays off until it can, because it sends your question to vectordev.ai. The Vector docs answer most questions without it."

test.afterEach(async () => {
  await setZdr(false)
})

// The confirmed copy outlives an engine restart (zdr.spec.ts says why it is removed).
test.afterAll(async () => {
  const state = path.join(harness().root, "xdg/state/vector")
  const files = await readdir(state).catch(() => [])
  await Promise.all(
    files
      .filter((file) => file.startsWith("zdr-confirmed-"))
      .map((file) => rm(path.join(state, file), { force: true })),
  )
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
