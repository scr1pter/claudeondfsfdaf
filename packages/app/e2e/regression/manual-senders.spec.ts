import type { Page } from "@playwright/test"
import { expect, test } from "../utils/test"
import {
  assistantInfo,
  assistantMessage,
  child,
  rootID,
  rootTitle,
  session,
  setup,
  task,
  toast,
  userMessage,
} from "../utils/multiagent"

// Work the person starts beside the message box (Continue after a spend stop, a helper resumed after a restart) runs in
// the mode the box shows, as a message does: the engine is told it first, and nothing starts when it did not take it.
// In a conversation without a mode the engine asks nothing, whatever the box says.

const capabilities = { permissionMode: true, backgroundSubagents: true, taskResume: true }

/** What reached the engine for the root conversation, in order. */
function sent(page: Page) {
  const seen: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() !== "POST") return
    if (path === `/session/${rootID}/mode`) seen.push(`mode ${request.postDataJSON().mode}`)
    if (path === `/session/${rootID}/prompt_async`) seen.push("message")
    if (path === `/experimental/session/${rootID}/tasks/resume`) seen.push("resume")
  })
  return seen
}

const refuseMode = (page: Page) =>
  page.route(`**/session/${rootID}/mode*`, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ message: "The engine is restarting" }),
    }),
  )

/** Takes the first message back while the engine is slow to take the mode, and lets it answer after that. */
async function undoMeanwhile(page: Page, start: () => Promise<void>) {
  const slow = Promise.withResolvers<void>()
  await page.route(`**/session/${rootID}/mode*`, async (route) => {
    await slow.promise
    await route.fallback()
  })
  await page.route(/\/session\/[^/]+\/revert(?:\?|$)/, (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: session(rootID, rootTitle, { revert: { messageID: "msg_0001_user" } }),
    }),
  )
  await start()
  const undone = page.waitForRequest((request) => new URL(request.url()).pathname === `/session/${rootID}/revert`)
  await page.getByRole("button", { name: "Revert message", exact: true }).first().press("Enter")
  await undone
  slow.resolve()
  await page.waitForTimeout(500)
}

async function stoppedBySpend(page: Page) {
  const info = assistantInfo(rootID, "msg_0002_assistant", "msg_0001_user", {
    error: {
      name: "BudgetStopError",
      data: { reason: "cap", message: "This run reached its $5.00 cap.", spentUsd: 5, capUsd: 5 },
    },
  })
  const app = await setup(page, {
    capabilities,
    messages: {
      [rootID]: [
        userMessage(rootID, "msg_0001_user", "Rewrite the parser"),
        { ...assistantMessage(rootID, "msg_0002_assistant", "msg_0001_user", []), info },
      ],
    },
  })
  const seen = sent(page)
  await app.open()
  const card = page.locator("[data-budget-stop]").first()
  await expect(card).toBeVisible()
  return { seen, resume: card.getByRole("button", { name: /^Continue/ }) }
}

test("Continue after a spend stop tells the engine the mode first", async ({ page }) => {
  const { seen, resume } = await stoppedBySpend(page)
  await resume.click()
  await expect.poll(() => seen).toEqual(["mode manual", "message"])
})

test("Continue after a spend stop sends nothing when the engine does not take the mode", async ({ page }) => {
  const { seen, resume } = await stoppedBySpend(page)
  await refuseMode(page)
  await resume.click()
  await expect(toast(page, "Vector could not change the mode")).toBeVisible()
  await expect(resume).toBeEnabled()
  expect(seen).toEqual(["mode manual"])
})

test("Continue after a spend stop sends nothing once the turn was taken back meanwhile", async ({ page }) => {
  const { seen, resume } = await stoppedBySpend(page)
  await undoMeanwhile(page, () => resume.click())
  expect(seen).toEqual(["mode manual"])
})

async function helperStopped(page: Page) {
  const helper = task({
    id: "ses_int_lexer",
    title: "Port the lexer",
    status: "stopped",
    interrupted: { at: Date.now() - 120_000, cause: "shutdown" },
    controls: { inspect: true, message: false, stop: false, resume: true },
  })
  const app = await setup(page, {
    capabilities,
    messages: { [rootID]: [userMessage(rootID, "msg_0001_user", "Rewrite the parser")] },
    sessions: [child(helper.id, "Port the lexer (@general subagent)")],
    taskList: () => ({ tasks: [helper], truncated: false }),
    taskRoute: (request) => (request.action === "resume" ? { tasks: [helper] } : undefined),
  })
  const seen = sent(page)
  await app.open()
  const dock = page.locator('[data-component="session-interrupted-dock"]')
  return { seen, resume: dock.getByRole("button", { name: /^Resume/ }).first() }
}

test("a helper resumed after a restart goes on in the mode the message box shows", async ({ page }) => {
  const { seen, resume } = await helperStopped(page)
  await resume.click()
  await expect.poll(() => seen).toEqual(["mode manual", "resume"])
})

test("a helper is not resumed once the turn was taken back meanwhile", async ({ page }) => {
  const { seen, resume } = await helperStopped(page)
  await undoMeanwhile(page, () => resume.click())
  expect(seen).toEqual(["mode manual"])
})
