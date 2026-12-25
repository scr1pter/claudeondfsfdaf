import { followups, signature, terminalBox } from "../utils/app"
import { expect, test, type Page } from "../utils/test"
import {
  assistantInfo,
  assistantMessage,
  composer,
  posts,
  rootID,
  rootTitle,
  session,
  setup,
  submitButton,
  toast,
  userMessage,
  type Status,
} from "../utils/multiagent"

// Desktop follow-ups (5.I.1): Enter steers the running turn by default, Alt+Enter or the Queue setting holds the
// message, and the queue drains when the turn ends, with the session's page closed, until a run ends badly (I7).

const ASSISTANT = "msg_0002_assistant"
const prompt = `/session/${rootID}/prompt_async`
const row = (page: Page) => followups(page).locator('[data-component="session-followup-row"], [data-slot="row"]')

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

async function busySession(
  page: Page,
  settings: Record<string, unknown> = {},
  before?: () => Promise<unknown>,
  sessions?: ReturnType<typeof session>[],
) {
  const status: Status = { [rootID]: { type: "busy" } }
  const messages: Record<string, unknown[]> = { [rootID]: running() }
  const app = await setup(page, { status: () => status, messages, settings, sessions })
  await before?.()
  await app.open()
  // Stop shows while the turn runs and the composer is empty.
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Stop")
  const idle = async () => {
    status[rootID] = { type: "idle" }
    await app.send("session.status", { sessionID: rootID, status: { type: "idle" } })
  }
  /** The connection is lost, `missed` comes to pass, and the connection comes back. No event tells of it. */
  const reconnect = async (missed: { status: Status[string]; messages?: unknown[] }) => {
    status[rootID] = missed.status
    if (missed.messages) messages[rootID] = missed.messages
    await app.send("server.connected", {}, "global")
  }
  return { app, idle, reconnect }
}

async function type(page: Page, text: string) {
  await composer(page).click()
  await page.keyboard.type(text)
}

/** Closes the session's page for Home or, in the new design, for the new session that took Home's place. */
async function leaveSession(page: Page) {
  await page
    .locator("[data-vector-nav-home]")
    .or(
      page
        .getByRole("navigation", { name: "Vector sidebar", exact: true })
        .getByRole("button", { name: "New session", exact: true }),
    )
    .click()
  await expect(page).toHaveURL((await signature(page)) ? /\/new-session\?/ : /\/$/)
  await expect(followups(page)).toHaveCount(0)
}

test("Enter steers the running turn through prompt_async and shows no queue dock", async ({ page }) => {
  const { app } = await busySession(page)
  const text = "Also keep the error messages unchanged"
  await type(page, text)
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Send")
  await page.keyboard.press("Enter")

  await expect.poll(() => posts(app.capture.session, prompt).length).toBe(1)
  expect(JSON.stringify(posts(app.capture.session, prompt)[0]!.body)).toContain(text)
  await expect(composer(page)).not.toContainText(text)
  await expect(followups(page)).toHaveCount(0)
})

test("Alt+Enter queues one message while Enter steers", async ({ page }) => {
  const { app } = await busySession(page)
  const text = "Then update the changelog"
  await type(page, text)
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Send")
  await page.keyboard.press("Alt+Enter")

  await expect(row(page)).toContainText(text)
  await expect(composer(page)).not.toContainText(text)
  expect(posts(app.capture.session, prompt)).toHaveLength(0)
})

/** The queue cannot be stored, and says so only when `refuse` is called: another window is writing until then. */
async function lateRefusal(page: Page) {
  await page.evaluate(async () => {
    const setItem = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (value.includes("Then the changelog")) throw new DOMException("Full", "QuotaExceededError")
      return setItem.call(this, key, value)
    }
    await new Promise<void>((held) => {
      void navigator.locks.request(
        "vector.followup.write",
        () =>
          new Promise<void>((release) => {
            window.addEventListener("test:refuse", () => release(), { once: true })
            held()
          }),
      )
    })
  })
  return () => page.evaluate(() => void window.dispatchEvent(new Event("test:refuse")))
}

test("a message the queue refuses late comes back in front of what was written since", async ({ page }) => {
  await busySession(page)
  const refuse = await lateRefusal(page)
  await type(page, "Then the changelog")
  await page.keyboard.press("Alt+Enter")
  await expect(composer(page)).toHaveText("")
  await page.keyboard.type("And the docs")
  await refuse()
  await expect(toast(page, /save|full/i).first()).toBeVisible()
  await expect(composer(page)).toContainText("Then the changelog")
  await expect(composer(page)).toContainText("And the docs")
  expect(await composer(page).innerText()).toMatch(/^Then the changelog\s+And the docs\s*$/)
})

test("a message the queue refuses late never joins a slash command written since", async ({ page }) => {
  await busySession(page, {}, () =>
    page.route(/\/command(?:\?|$)/, (route) =>
      route.fulfill({
        json: [{ name: "review", description: "Review", template: "Review $ARGUMENTS", hints: [] }],
        headers: { "access-control-allow-origin": "*" },
      }),
    ),
  )
  const refuse = await lateRefusal(page)
  await type(page, "Then the changelog")
  await page.keyboard.press("Alt+Enter")
  await expect(composer(page)).toHaveText("")
  await page.keyboard.type("/review the parser")
  await refuse()
  await expect(toast(page, /save|full/i).first()).toBeVisible()
  await expect(composer(page)).toHaveText("/review the parser")
})

test("a message the queue refuses late joins no terminal command written since, and stays in the history", async ({
  page,
}) => {
  await busySession(page)
  const refuse = await lateRefusal(page)
  await type(page, "Then the changelog")
  await page.keyboard.press("Alt+Enter")
  await expect(composer(page)).toHaveText("")
  await page.keyboard.type("!git status")
  await refuse()
  await expect(toast(page, /save|full/i).first()).toBeVisible()
  await expect(composer(page)).toHaveText("git status")
  await expect(terminalBox(composer(page))).toBeVisible()
  await page.keyboard.press("Escape")
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await page.keyboard.press("ArrowUp")
  await expect(composer(page)).toHaveText("Then the changelog")
})

test("a message the queue refuses late comes back to its own session, not the page open then", async ({ page }) => {
  await busySession(page)
  const refuse = await lateRefusal(page)
  await type(page, "Then the changelog")
  await page.keyboard.press("Alt+Enter")
  await expect(composer(page)).toHaveText("")
  await leaveSession(page)
  await refuse()
  await expect(toast(page, /save|full/i).first()).toBeVisible()
  await expect(page.getByText("Then the changelog")).toHaveCount(0)
  await page.goBack()
  await expect(composer(page)).toHaveText("Then the changelog")
})

test("with Queue a message waits, and goes out when the turn ends after the page closed", async ({ page }) => {
  const { app, idle } = await busySession(page, { followup: "queue" })
  const text = "Then run the benchmark again"
  await type(page, text)
  await expect(submitButton(page)).toHaveAttribute("aria-label", "Queue")
  await page.keyboard.press("Enter")

  await expect(row(page)).toContainText(text)
  expect(posts(app.capture.session, prompt)).toHaveLength(0)

  // The queue drains from the window, not the session's page.
  await leaveSession(page)
  expect(posts(app.capture.session, prompt)).toHaveLength(0)

  await idle()
  await expect.poll(() => posts(app.capture.session, prompt).length, { timeout: 15_000 }).toBe(1)
  const body = posts(app.capture.session, prompt)[0]!.body as { messageID?: unknown }
  expect(JSON.stringify(body)).toContain(text)
  // The send carries the ID the queue claimed, so a reload never sends it twice.
  expect(typeof body.messageID).toBe("string")
})

test("a spend-stopped last run pauses the queue until Resume", async ({ page }) => {
  const { app, idle } = await busySession(page, { followup: "queue" })
  const text = "Then summarise what changed"
  await type(page, text)
  await page.keyboard.press("Enter")
  await expect(row(page)).toContainText(text)

  // The run ends in a spend stop, then the session goes idle.
  await app.send("message.updated", {
    info: assistantInfo(rootID, ASSISTANT, "msg_0001_user", {
      error: {
        name: "BudgetStopError",
        data: { reason: "cap", message: "This run reached its $5.00 cap.", spentUsd: 5, capUsd: 5 },
      },
    }),
  })
  await expect(page.locator("[data-budget-stop]").first()).toBeVisible()
  await idle()

  const paused = followups(page).getByRole("status")
  await expect(paused).toContainText("Queue paused: the last run hit its spend limit")
  await page.waitForTimeout(500)
  // The new design says it once: over the message box of the chat that is open.
  // Counted once: a notice goes by itself in the end.
  expect(await toast(page, "Queue paused: the last run hit its spend limit").count()).toBe(
    (await signature(page)) ? 0 : 1,
  )
  expect(posts(app.capture.session, prompt)).toHaveLength(0)

  // Resuming accepts how that run ended; the queue sends.
  await paused.getByRole("button", { name: "Resume", exact: true }).click()
  await expect.poll(() => posts(app.capture.session, prompt).length, { timeout: 15_000 }).toBe(1)
  expect(JSON.stringify(posts(app.capture.session, prompt)[0]!.body)).toContain(text)
})

test("a queue that pauses while another page is open is told in a notice, which resumes it", async ({ page }) => {
  const { app, idle } = await busySession(page, { followup: "queue" })
  await type(page, "Then summarise what changed")
  await page.keyboard.press("Enter")
  await expect(row(page)).toContainText("Then summarise what changed")
  await leaveSession(page)

  await app.send("message.updated", {
    info: assistantInfo(rootID, ASSISTANT, "msg_0001_user", {
      error: {
        name: "BudgetStopError",
        data: { reason: "cap", message: "This run reached its $5.00 cap.", spentUsd: 5, capUsd: 5 },
      },
    }),
  })
  await idle()
  const notice = toast(page, "Queue paused: the last run hit its spend limit")
  await expect(notice).toBeVisible()
  expect(posts(app.capture.session, prompt)).toHaveLength(0)
  await notice.getByRole("button", { name: "Resume", exact: true }).click()
  await expect.poll(() => posts(app.capture.session, prompt).length, { timeout: 15_000 }).toBe(1)
})

for (const [ending, error, reason] of [
  [
    "a spend stop",
    { name: "BudgetStopError", data: { reason: "cap", message: "Stopped.", spentUsd: 5, capUsd: 5 } },
    "the last run hit its spend limit",
  ],
  ["an error", { name: "UnknownError", data: { message: "The provider failed." } }, "the last run ended with an error"],
] as const)
  test(`a queue of a closed page pauses when its run ended in ${ending} while no events came`, async ({ page }) => {
    const { app, reconnect } = await busySession(page, { followup: "queue" })
    await type(page, "Then summarise what changed")
    await page.keyboard.press("Enter")
    await expect(row(page)).toContainText("Then summarise what changed")
    await leaveSession(page)
    // The first of a window is no reconnect.
    await app.send("server.connected", {}, "global")

    // The first time it is asked how the run ended, the engine cannot say.
    const reads = { failed: 0 }
    await page.route(
      (url) => url.port === "4096" && url.pathname === `/session/${rootID}/message`,
      (route) => {
        if (reads.failed > 0 || route.request().method() !== "GET") return route.fallback()
        reads.failed++
        return route.fulfill({
          status: 500,
          json: { name: "UnknownError" },
          headers: { "access-control-allow-origin": "*" },
        })
      },
    )
    await reconnect({
      status: { type: "idle" },
      messages: [
        userMessage(rootID, "msg_0001_user", "Rewrite the parser and keep the old tests green"),
        { info: assistantInfo(rootID, ASSISTANT, "msg_0001_user", { error }), parts: [] },
      ],
    })
    await expect(toast(page, `Queue paused: ${reason}`)).toBeVisible({ timeout: 15_000 })
    expect(reads.failed).toBe(1)
    expect(posts(app.capture.session, prompt)).toHaveLength(0)
  })

test("a queue of a closed page waits for the questions that were asked while no events came", async ({ page }) => {
  const helper = { ...session("ses_helper", "Reads the parser"), parentID: rootID }
  const { app, reconnect } = await busySession(page, { followup: "queue" }, undefined, [helper])
  await type(page, "Then summarise what changed")
  await page.keyboard.press("Enter")
  await expect(row(page)).toContainText("Then summarise what changed")
  await leaveSession(page)
  await app.send("server.connected", {}, "global")

  // The first time it is asked for the open questions, the engine cannot say.
  const asked = { count: 0 }
  await page.route(
    (url) => url.port === "4096" && url.pathname === "/question",
    (route) => {
      asked.count++
      return route.fulfill({
        status: asked.count === 1 ? 500 : 200,
        json:
          asked.count === 1
            ? { name: "UnknownError" }
            : [
                {
                  id: "que_1",
                  sessionID: helper.id,
                  questions: [{ question: "Which?", header: "Which", options: [] }],
                },
              ],
        headers: { "access-control-allow-origin": "*" },
      })
    },
  )
  await reconnect({ status: { type: "idle" } })
  await expect.poll(() => asked.count, { timeout: 15_000 }).toBeGreaterThan(1)
  await page.waitForTimeout(1500)
  expect(posts(app.capture.session, prompt)).toHaveLength(0)

  await app.send("question.replied", { sessionID: helper.id, requestID: "que_1", answers: [] })
  await expect.poll(() => posts(app.capture.session, prompt).length, { timeout: 15_000 }).toBe(1)
})

test("a queue of a closed page goes on when its run ended well while no events came", async ({ page }) => {
  const { app, reconnect } = await busySession(page, { followup: "queue" })
  await type(page, "Then summarise what changed")
  await page.keyboard.press("Enter")
  await expect(row(page)).toContainText("Then summarise what changed")
  await leaveSession(page)
  await app.send("server.connected", {}, "global")
  await reconnect({
    status: { type: "idle" },
    messages: [
      userMessage(rootID, "msg_0001_user", "Rewrite the parser and keep the old tests green"),
      { info: assistantInfo(rootID, ASSISTANT, "msg_0001_user"), parts: [] },
    ],
  })
  await expect.poll(() => posts(app.capture.session, prompt).length, { timeout: 15_000 }).toBe(1)
})

test("what was queued before a plan waits with it, until Resume", async ({ page }) => {
  const { app, idle } = await busySession(page, { followup: "queue" })
  const text = "Then add the header"
  await type(page, text)
  await page.keyboard.press("Enter")
  await expect(row(page)).toContainText(text)

  // Then the person asked for a plan, and the plan is ready when the session goes idle.
  const plan = { state: "ready", version: "plan_1", steps: 1, files: 0, done: 0, messageID: "msg_zz_plan" }
  await app.send("message.updated", { info: assistantInfo(rootID, ASSISTANT, "msg_0001_user") })
  await app.send("session.updated", { info: { ...session(rootID, "Planned"), metadata: { plan } } })
  await idle()

  const paused = followups(page).getByRole("status")
  await expect(paused).toContainText("Queue paused: a plan waits for you, and this was queued before it")
  await page.waitForTimeout(500)
  expect(posts(app.capture.session, prompt)).toHaveLength(0)

  await paused.getByRole("button", { name: "Resume", exact: true }).click()
  await expect.poll(() => posts(app.capture.session, prompt).length, { timeout: 15_000 }).toBe(1)
  expect(JSON.stringify(posts(app.capture.session, prompt)[0]!.body)).toContain(text)
})

for (const how of ["the message's button", "/undo"])
  test(`undo with ${how} stops the turn and holds the queue until Resume`, async ({ page }) => {
    const { app, idle } = await busySession(page, { followup: "queue" })
    await page.route(/\/session\/[^/]+\/revert(?:\?|$)/, (route) =>
      route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: session(rootID, rootTitle, { revert: { messageID: "msg_0001_user" } }),
      }),
    )
    const text = "Then delete the old parser"
    await type(page, text)
    await page.keyboard.press("Enter")
    await expect(row(page)).toContainText(text)

    // A stopped terminal command, or a stop between two steps, leaves no error on the last answer.
    const reverted = page.waitForRequest((request) => new URL(request.url()).pathname === `/session/${rootID}/revert`)
    if (how === "/undo") {
      await type(page, "/undo")
      await page.locator('[data-slash-id="session.undo"], [data-command="session.undo"]').first().click()
    } else await page.getByRole("button", { name: "Revert message", exact: true }).first().press("Enter")
    await reverted
    expect(posts(app.capture.session, `/session/${rootID}/abort`)).toHaveLength(1)
    await idle()

    // Sending would make the undo final.
    const paused = followups(page).getByRole("status")
    // After a stop the new design's board says no more than this.
    await expect(paused.locator("span").first()).toHaveText(
      (await signature(page)) ? "Queue paused" : "Queue paused: the last run was stopped",
    )
    expect(posts(app.capture.session, prompt)).toHaveLength(0)
    await paused.getByRole("button", { name: "Resume", exact: true }).click()
    await expect.poll(() => posts(app.capture.session, prompt).length, { timeout: 15_000 }).toBe(1)
  })

test("an undo between two runs holds a queued message that still waits for its last question", async ({ page }) => {
  const headers = { "access-control-allow-origin": "*" }
  const gate = Promise.withResolvers<void>()
  const asked = { late: false, count: 0 }
  const { app, idle } = await busySession(page, { followup: "queue" }, async () => {
    await page.route(/\/experimental\/capabilities(?:\?|$)/, (route) =>
      route.fulfill({ headers, json: { zeroDataRetention: true } }),
    )
    await page.route(/\/zdr(?:\?|$)/, async (route) => {
      if (asked.late && route.request().method() === "GET") {
        asked.count++
        await gate.promise
      }
      return route.fulfill({ headers, json: { enabled: false, models: [], held: [] } })
    })
    await page.route(/\/session\/[^/]+\/revert(?:\?|$)/, (route) =>
      route.fulfill({ headers, json: session(rootID, rootTitle, { revert: { messageID: "msg_0001_user" } }) }),
    )
  })
  const text = "Then delete the old parser"
  await type(page, text)
  await page.keyboard.press("Enter")
  await expect(row(page)).toContainText(text)

  // The turn ends, and the engine first asks its model servers what they keep.
  asked.late = true
  await idle()
  await expect.poll(() => asked.count).toBeGreaterThan(0)
  const reverted = page.waitForRequest((request) => new URL(request.url()).pathname === `/session/${rootID}/revert`)
  await page.getByRole("button", { name: "Revert message", exact: true }).first().press("Enter")
  await reverted
  gate.resolve()

  // The last run ended by itself, so nothing is said of it.
  const paused = followups(page).getByRole("status")
  await expect(paused.locator("span").first()).toHaveText("Queue paused")
  await page.waitForTimeout(500)
  expect(posts(app.capture.session, prompt)).toHaveLength(0)
  await paused.getByRole("button", { name: "Resume", exact: true }).click()
  await expect.poll(() => posts(app.capture.session, prompt).length, { timeout: 15_000 }).toBe(1)
})

test("a message that joins or leaves the queue leaves the keyboard where it is in the others", async ({ page }) => {
  const { app } = await busySession(page, { followup: "queue" })
  for (const text of ["First, the parser", "Then the tests"]) {
    await type(page, text)
    await page.keyboard.press("Enter")
    await expect(row(page).filter({ hasText: text })).toHaveCount(1)
  }
  const remove = (text: string) => row(page).filter({ hasText: text }).getByRole("button").last()
  await remove("Then the tests").focus()
  // The other row goes without the keyboard: its button is pressed by script, so the focus stays where the person is.
  await remove("First, the parser").evaluate((button: HTMLElement) => button.click())
  await expect(row(page)).toHaveCount(1)
  await expect(remove("Then the tests")).toBeFocused()
  expect(posts(app.capture.session, prompt)).toHaveLength(0)
})

test.describe("the new design", () => {
  test.use({ design: "new" })

  test("a queued message that goes out by itself hands the keyboard on its row to the message box", async ({
    page,
  }) => {
    const { app, idle } = await busySession(page, { followup: "queue" })
    await type(page, "Then the tests")
    await page.keyboard.press("Enter")
    await expect(row(page)).toHaveCount(1)
    await row(page).getByRole("button").last().focus()
    await expect(row(page).getByRole("button").last()).toBeFocused()
    await idle()
    await expect(followups(page)).toHaveCount(0)
    expect(posts(app.capture.session, prompt)).toHaveLength(1)
    await expect(composer(page)).toBeFocused()
  })
})

test("a failed drain says so and offers Open session", async ({ page }) => {
  const { idle } = await busySession(page, { followup: "queue" })
  const sent: unknown[] = []
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, (route) => {
    sent.push(route.request().postDataJSON())
    return route.fulfill({
      status: 500,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ name: "UnknownError", data: { message: "The engine is restarting" } }),
    })
  })
  const text = "Then open a pull request"
  await type(page, text)
  await page.keyboard.press("Enter")
  await expect(row(page)).toContainText(text)

  await leaveSession(page)
  await idle()

  await expect.poll(() => sent.length, { timeout: 15_000 }).toBe(1)
  const failure = toast(page, "A queued message was not sent")
  await expect(failure).toBeVisible()
  await failure.getByRole("button", { name: "Open session", exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/session/${rootID}$`))
  await expect(row(page)).toHaveAttribute("data-failed", "")
  await expect(row(page)).toContainText("Not sent")
  await expect(row(page).getByRole("button", { name: "Retry" })).toBeVisible()
  // A failed item waits for Retry; nothing is resent on its own.
  expect(sent).toHaveLength(1)
})
