import net from "node:net"
import type { Page, Request, Route } from "@playwright/test"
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
import { scriptedModel } from "../models/support"
import { forgetZdr, setZdr } from "./support"

// Zero data retention with a model server on this computer that accepts connections and never answers, as one stuck
// while it loads a model. The engine asks each local server before it says what zero data retention allows (GET /zdr),
// so that answer takes seconds. The conversation opens and can be typed in meanwhile, and nothing is sent until the
// engine has answered. Where a test has to act before the answer, the page's question reaches the engine only once it
// has (`hold`), so it passes however slowly the page loads. The tests share the engine and its silent server.

test.describe.configure({ mode: "serial" })

test.use({
  allowedErrors: { "one test makes the engine's zero data retention answer fail": /\/zdr\b|status of 500/ },
})

const WAITING =
  "Not sent yet. Vector is checking what zero data retention allows, and sends your message when it knows. If you change the message first, send it again."
const UNKNOWN =
  "Vector can't tell whether zero data retention is on, so your message stays here. Send it again to check again."
const MYTHOS_REFUSAL =
  "Not sent: zero data retention is on, and this model requires 30-day data retention. Nothing left this computer. Pick a model marked Ready."

const silent = { connections: new Set<net.Socket>(), asked: 0 }
const server = net.createServer((socket) => {
  silent.connections.add(socket)
  silent.asked++
  socket.on("error", () => undefined)
  socket.on("close", () => silent.connections.delete(socket))
})
// The conversation the first test has on Mythos Preview while zero data retention is off.
const archived: { url?: string } = {}

test.beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const provider = (name: string, baseURL: string, id: string, model: string) => ({
    name,
    npm: "@ai-sdk/openai-compatible",
    env: [],
    models: { [id]: scriptedModel(id, model) },
    options: { apiKey: "acceptance", baseURL },
  })
  await restartEngine({
    config: {
      provider: {
        quiet: provider("Quiet", `http://127.0.0.1:${(server.address() as net.AddressInfo).port}/v1`, "quiet", "Quiet"),
        archive: provider("Archive", `${harness().model}/v1`, "mythos-preview", "Mythos Preview"),
      },
    },
  })
})

test.afterAll(async () => {
  await forgetZdr()
  for (const socket of silent.connections) socket.destroy()
  await new Promise((resolve) => server.close(resolve))
})

test("a conversation opens at once, and a message sent meanwhile goes only after the engine has answered", async ({
  page,
  model,
}) => {
  await model.text("First answer.")
  await openProject(page)
  await newSession(page)
  await sendPrompt(page, "First question")
  await waitForReply(page, "First answer.")
  const url = page.url()

  await model.text("The archive holds three reports.")
  await openProject(page)
  await newSession(page)
  await page.locator('[data-action="prompt-model"]').first().click()
  const picker = page.getByRole("dialog", { name: "Select model" })
  await picker.getByRole("button", { name: /^Archive, / }).click()
  await picker.getByRole("button", { name: /^Mythos Preview, / }).click()
  await sendPrompt(page, "Summarize the archive")
  await waitForReply(page, "The archive holds three reports.")
  archived.url = page.url()
  const asked = silent.asked
  await setZdr(true)

  await model.text("Second answer.")
  const zdr = await hold(page)
  const seen = follow(page)
  await page.goto(url)
  await expect(composer(page)).toBeVisible()
  await composer(page).click()
  await page.keyboard.type("Second question")
  await expect(composer(page)).toHaveText("Second question")
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-component="zdr-waiting"]')).toHaveText(WAITING)
  // Pressing it again while it waits sends nothing twice.
  await page.keyboard.press("Enter")
  await model.settle()
  await expect(page.locator('[data-component="zdr-waiting"]')).toHaveText(WAITING)
  expect(seen).toEqual([])
  await zdr.release()
  await waitForReply(page, "Second answer.")
  await expect(page.locator('[data-component="zdr-waiting"]')).toHaveCount(0)
  await expect(composer(page)).toHaveText("")
  expect(seen.filter((event) => event === "message sent")).toHaveLength(1)
  expect(seen[0], "what came first").toBe("zdr answered")
  expect(silent.asked, "connections the engine made to the silent server").toBeGreaterThan(asked)
  await model.settle()
  expect((await model.chats()).map((hit) => hit.body.model)).toEqual(["test-model", "mythos-preview", "test-model"])
})

test("a message waiting on a model zero data retention refuses stays, and never moves to another model", async ({
  page,
  model,
}) => {
  expect(archived.url, "the first test's conversation on Mythos Preview").toBeDefined()
  const zdr = await hold(page)
  const seen = follow(page)
  await page.goto(archived.url!)
  await expect(composer(page)).toBeVisible()
  await composer(page).click()
  await page.keyboard.type("Summarize it again")
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-component="zdr-waiting"]')).toHaveText(WAITING)
  // No other model takes its place while the engine has not said why it keeps this one off.
  await expect(page.locator('[data-action="prompt-model"]').first()).not.toContainText("Test Model")
  await zdr.release()
  await expect(page.locator('[data-component="zdr-banner"]')).toContainText(MYTHOS_REFUSAL)
  await expect(composer(page)).toHaveText("Summarize it again")
  await model.settle()
  expect(seen).not.toContain("message sent")
  expect(await model.hits(), "requests that reached the model server").toEqual([])
})

test("an answer that fails sends nothing, and sending again asks again", async ({ page, model }) => {
  await model.text("An answer at last.")
  const answers = { fail: true }
  await page.route(`${harness().engine}/zdr*`, (route) =>
    answers.fail
      ? route.fulfill({ status: 500, json: {}, headers: { "access-control-allow-origin": "*" } })
      : route.fallback(),
  )
  const seen = follow(page)
  await openProject(page)
  await newSession(page)
  await composer(page).click()
  await page.keyboard.type("Is this private?")
  await page.keyboard.press("Enter")
  await expect(page.getByText(UNKNOWN).first()).toBeVisible()
  await expect(composer(page)).toHaveText("Is this private?")
  await model.settle()
  expect(seen).not.toContain("message sent")
  expect(await model.hits(), "requests that reached the model server").toEqual([])

  answers.fail = false
  await composer(page).click()
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-component="zdr-waiting"]')).toHaveText(WAITING)
  await waitForReply(page, "An answer at last.")
  expect(seen.filter((event) => event === "message sent")).toHaveLength(1)
})

/** Keeps the page's GET /zdr from the engine until `release`. */
async function hold(page: Page) {
  const held: Route[] = []
  const state = { released: false }
  await page.route(`${harness().engine}/zdr*`, async (route) => {
    if (state.released) return route.fallback()
    held.push(route)
  })
  return {
    release: async () => {
      state.released = true
      await Promise.all(held.splice(0).map((route) => route.fallback()))
    },
  }
}

/**
 * From now on, in order: each answer to a GET /zdr the page asks, and each message it sends the engine. What it asked
 * before does not count: turning zero data retention on makes the open page ask again, and the engine answers that just
 * as the test leaves for the next page.
 */
function follow(page: Page) {
  const seen: ("zdr answered" | "message sent")[] = []
  const engine = harness().engine
  const asked = new Set<Request>()
  page.on("request", (request) => {
    if (request.method() === "GET" && request.url().startsWith(`${engine}/zdr`)) asked.add(request)
    if (request.method() === "POST" && /\/session\/[^/]+\/(prompt_async|message|command)$/.test(pathOf(request.url())))
      seen.push("message sent")
  })
  page.on("response", (response) => {
    if (asked.has(response.request())) seen.push("zdr answered")
  })
  return seen
}

function pathOf(url: string) {
  return new URL(url).pathname
}
