// A speed picked in a chat stands when a button of the app then goes on with the run that is there (U24A): Continue
// after a budget stop and Give back in the browser. Their message comes back from the engine under an ID this window
// does not know, as one from a phone does, and only a phone's undoes the pick. Wrap up is left out of the new design's
// Sources pane (build/features/research.md, 9), so it is pressed in today's.
// Run: bunx playwright test e2e/signature/speed-buttons.spec.ts (CI only).
import { expect, test, type Page, type Route } from "@playwright/test"
import { installScenario, WARN_ID, type Scenario } from "../tools/signature-scenarios/base"
import browser, { TABLET_ID } from "../tools/signature-scenarios/browser"
import research, { RESEARCH_ID, RUN_ID } from "../tools/signature-scenarios/research"
import docks from "../tools/signature-scenarios/session-docks"
import { seedSignature } from "./flag"

type Message = { info: Record<string, unknown>; parts: Record<string, unknown>[] }

/** Opens a chat that is in Deep research, with an engine that writes down what it is sent and tells every window. */
async function open(page: Page, setup: Scenario, sessionID: string, on = true) {
  const added: Message[] = []
  const queue: unknown[] = []
  const pages = setup.mock.pageMessages
  const events = setup.mock.events
  const say = (agent: string, text: string) => {
    const id = `msg_9${String(added.length).padStart(3, "0")}_engine`
    const model = { providerID: "vector-plan", modelID: "vector/codium-auto" }
    const info = { id, sessionID, role: "user", agent, model, time: { created: Date.now() }, summary: { diffs: [] } }
    const parts = [{ id: `prt_${id}`, sessionID, messageID: id, type: "text", text }]
    added.push({ info, parts })
    const push = (type: string, properties: Record<string, unknown>) =>
      queue.push({ directory: setup.directory, payload: { type, properties: { sessionID, ...properties } } })
    push("message.updated", { info })
    parts.forEach((part) => push("message.part.updated", { part, time: Date.now() }))
  }
  const mock: Scenario["mock"] = {
    ...setup.mock,
    eventRetry: 100,
    events: () => [...(events?.() ?? []), ...queue.splice(0)],
    pageMessages: (id, limit, before) => {
      const found = pages(id, limit, before) as { items: Message[]; cursor?: string }
      if (id !== sessionID) return found
      return {
        ...found,
        items: [
          ...found.items.map((item) => ({
            ...item,
            info: { ...item.info, agent: "research", ...(item.info.role === "assistant" ? { mode: "research" } : {}) },
          })),
          ...added,
        ],
      }
    },
  }
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, { ...setup, mock }, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(new RegExp(`/session/${sessionID}/prompt_async(\\?|$)`), (route: Route) => {
    if (route.request().method() !== "POST") return route.fallback()
    const body = route.request().postDataJSON() as { messageID?: string; agent: string; parts: { text: string }[] }
    // The button names no message, so this window cannot know the one the engine makes.
    expect(body.messageID).toBeUndefined()
    say(body.agent, body.parts[0]!.text)
    return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } })
  })
  await seedSignature(page, { on, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(speed(page)).toHaveText(/^Deep research/)
  return { say, sent: () => added.map((item) => [item.info.agent, item.parts[0]!.text]) }
}

const speed = (page: Page) => page.locator('[data-action="prompt-execution-mode"]').filter({ visible: true }).first()
const said = (page: Page, text: string) =>
  page.locator('[data-component="user-message"]').filter({ hasText: text }).first()

async function pickNormal(page: Page) {
  await speed(page).click()
  // A row of the new design's menu, a button in today's.
  await page
    .getByRole("menuitemradio", { name: /^Normal/ })
    .or(page.getByRole("button", { name: /^Normal/ }))
    .click()
  await expect(speed(page)).toHaveText(/^Normal/)
}

/** The button's message has come back and leaves the pick alone. */
async function stands(page: Page, chat: Awaited<ReturnType<typeof open>>, text: string) {
  await expect.poll(chat.sent).toEqual([["research", text]])
  await expect(said(page, text)).toBeVisible()
  await expect(speed(page)).toHaveText(/^Normal/)
}

/** What a phone sends after it does not. */
async function givesWay(page: Page, chat: Awaited<ReturnType<typeof open>>) {
  chat.say("research", "And ask about refunds")
  await expect(said(page, "And ask about refunds")).toBeVisible()
  await expect(speed(page)).toHaveText(/^Deep research/)
}

test("Continue after a budget stop leaves the Normal picked before it", async ({ page }) => {
  const chat = await open(page, docks({ header: true, budget: true }), WARN_ID)
  await pickNormal(page)
  await page.locator("[data-budget-stop]").getByRole("button", { name: "Continue with a new step limit" }).click()
  await stands(page, chat, "Continue from where you stopped.")
  await givesWay(page, chat)
})

test("Give back in the browser leaves the Normal picked before it", async ({ page }) => {
  const chat = await open(page, browser({ browser: "driving" }), TABLET_ID)
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Browser" }).click()
  const run = page.locator('#review-panel [data-vxs-browser] [data-vxs-part="browser-run"]')
  await run.getByRole("button", { name: "Take over" }).click()
  await pickNormal(page)
  await run.getByRole("button", { name: "Give back" }).click()
  await stands(page, chat, "Continue from the page as it is now.")
  await givesWay(page, chat)
})

test("today's design: Wrap up on the Sources tab leaves the Normal picked before it", async ({ page }) => {
  const chat = await open(page, research({ phase: "running" }), RESEARCH_ID, false)
  await page.evaluate((detail) => window.dispatchEvent(new CustomEvent("vector:open-research-sources", { detail })), {
    sessionID: RESEARCH_ID,
    runID: RUN_ID,
  })
  await pickNormal(page)
  await page.getByRole("button", { name: "Wrap up", exact: true }).click()
  await stands(page, chat, "Write the report now from what you have")
})
