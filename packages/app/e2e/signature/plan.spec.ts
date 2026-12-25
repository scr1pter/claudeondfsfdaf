// The Plan pane (U44) with the plan dock and the composer's chips: what each button sends, as the engine would get it,
// and when the pane opens. The conversation is signature-scenarios/plan.ts; a state is only where it ends.
// Run: bunx playwright test e2e/signature/plan.spec.ts (CI only).
import { expect, test, type Page, type Request } from "@playwright/test"
import { installScenario, WARN_ID, WARN_TITLE } from "../tools/signature-scenarios/base"
import scenario, {
  DRAFT_PART,
  draftEvent,
  PLAN,
  planMessages,
  type PlanOptions,
} from "../tools/signature-scenarios/plan"
import { seedSignature } from "./flag"
import { answerRetention } from "./retention"

const COMMENT = "Use the words ‘Evidence may be stale’."
const KEY = "vector.plan"

type Sent = {
  url: string
  agent?: string
  noReply?: boolean
  parts: { type: string; text?: string; synthetic?: boolean; metadata?: Record<string, unknown> }[]
}

type Options = PlanOptions & {
  width?: number
  flag?: boolean
  /** Background tasks stands open beside the chat. */
  tasks?: "docked" | "expanded"
  /** Settings beside the switch. */
  settings?: Record<string, unknown>
  /** Changes what the server answers. */
  tune?: (mock: ReturnType<typeof scenario>["mock"]) => void
  /** Requests answered before the server sees them, in place when the app starts. */
  intercept?: (page: Page) => Promise<unknown>
}

async function open(page: Page, options: Options = {}) {
  const setup = scenario(options)
  options.tune?.(setup.mock)
  // Everything that would put a message in the conversation, whether it starts the agent or not.
  const sent: Sent[] = []
  page.on("request", (request) => {
    if (posts(request)) sent.push({ url: new URL(request.url()).pathname, ...request.postDataJSON() })
  })
  await page.setViewportSize({ width: options.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await options.intercept?.(page)
  const tasks = options.tasks && {
    "vector.backgroundTasks.pane.v2": JSON.stringify({
      open: true,
      floating: false,
      expanded: options.tasks === "expanded",
    }),
  }
  await seedSignature(page, {
    on: options.flag ?? true,
    settings: options.settings,
    storage: { ...setup.storage, ...tasks },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return sent
}

function posts(request: Request) {
  if (request.method() !== "POST") return false
  return new RegExp(`/session/${WARN_ID}/(prompt_async|message)$`).test(new URL(request.url()).pathname)
}

const pane = (page: Page) => page.locator('#review-panel:not([inert]) [data-vxs-screen="plan"]')
const footer = (page: Page) => pane(page).locator('[data-part="footer"]')
const chips = (page: Page) => page.locator('[data-vxs-plan="chip"]')
const mode = (page: Page) => page.locator('[data-component="vxs-chip-row"] [data-action="prompt-mode"]')
const readyDock = (page: Page) => page.getByRole("region", { name: "Plan ready", exact: true })

async function openPane(page: Page) {
  await readyDock(page).getByRole("button", { name: "Open plan", exact: true }).click()
  await expect(pane(page)).toBeVisible()
}

async function closePanel(page: Page) {
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.getByRole("menuitem", { name: /^Hide side panel/ }).click()
  await expect(pane(page)).toHaveCount(0)
}

/** The one message sent so far. */
async function only(sent: Sent[]) {
  await expect.poll(() => sent.length).toBe(1)
  return sent[0]!
}

function expectComment(message: Sent) {
  expect(message.parts.filter((part) => part.synthetic && part.text?.includes(COMMENT))).toHaveLength(1)
}

test("ready: a comment on a step waits in the composer and Send 1 comment asks for a new plan", async ({ page }) => {
  const sent = await open(page, { comments: {} })
  await openPane(page)
  await expect(chips(page)).toHaveCount(0)
  await pane(page).getByRole("button", { name: "Comment on step 2", exact: true }).click()
  await pane(page).getByRole("textbox", { name: "Comment on step 2", exact: true }).fill(COMMENT)
  await pane(page).getByRole("button", { name: "Add comment", exact: true }).click()
  await expect(chips(page)).toContainText("Plan · Step 2")
  await expect(chips(page)).toContainText(COMMENT)
  await footer(page).getByRole("button", { name: "Send 1 comment", exact: true }).click()
  const message = await only(sent)
  expect(message.url).toMatch(/\/prompt_async$/)
  expect(message.agent).toBe("plan")
  expect(message.parts[0]?.type).toBe("text")
  expect(message.parts[0]?.metadata?.[KEY]).toEqual({ op: "request" })
  expectComment(message)
  await expect(chips(page)).toHaveCount(0)
})

test("ready: a comment is sent as a message also while the box waits for a terminal command", async ({ page }) => {
  const sent = await open(page, { comments: {} })
  const ran: string[] = []
  page.on("request", (request) => {
    if (/\/session\/[^/]+\/shell$/.test(new URL(request.url()).pathname)) ran.push(request.url())
  })
  await openPane(page)
  await pane(page).getByRole("button", { name: "Comment on step 2", exact: true }).click()
  await pane(page).getByRole("textbox", { name: "Comment on step 2", exact: true }).fill(COMMENT)
  await pane(page).getByRole("button", { name: "Add comment", exact: true }).click()
  await mode(page).click()
  await page.getByRole("menuitemradio", { name: /^Manual/ }).click()
  await page.locator('[data-component="prompt-input"]').click()
  await page.keyboard.type("!git status")
  await expect(page.locator('[data-vxs-composer="box"]')).toHaveAttribute("data-terminal", "")
  await footer(page).getByRole("button", { name: "Send 1 comment", exact: true }).click()
  const message = await only(sent)
  expect(message.agent).toBe("plan")
  expectComment(message)
  expect(ran).toEqual([])
})

test("ready: Approve and run in Manual sends the approval with the waiting comment", async ({ page }) => {
  const sent = await open(page)
  await openPane(page)
  await expect(chips(page)).toContainText("Plan · Step 3")
  await expect(footer(page).getByRole("button", { name: "Run in Manual", exact: true })).toBeVisible()
  await footer(page).getByRole("button", { name: "Approve and run", exact: true }).click()
  const message = await only(sent)
  expect(message.url).toMatch(/\/prompt_async$/)
  expect(message.agent).toBeTruthy()
  expect(message.agent).not.toBe("plan")
  expect(message.parts[0]?.metadata?.[KEY]).toEqual({ op: "approve", version: "plan_1", mode: "manual" })
  expectComment(message)
  await expect(chips(page)).toHaveCount(0)
})

test("ready: with Run in Full access the approval says full", async ({ page }) => {
  const sent = await open(page)
  await openPane(page)
  await footer(page).getByRole("button", { name: "Run in Manual", exact: true }).click()
  await page.getByRole("menuitemradio", { name: /^Full access/ }).click()
  await expect(footer(page).getByRole("button", { name: "Run in Full access", exact: true })).toBeVisible()
  await footer(page).getByRole("button", { name: "Approve and run", exact: true }).click()
  const message = await only(sent)
  expect(message.agent).not.toBe("plan")
  expect(message.parts[0]?.metadata?.[KEY]).toEqual({ op: "approve", version: "plan_1", mode: "full" })
  // Said and done: the composer's own mode is what the run uses.
  await expect(mode(page)).toHaveAccessibleName("Mode: Full access")
})

test("ready: the engine has the run's mode before the approval, and no approval goes out without it", async ({
  page,
}) => {
  const refuse = { mode: true }
  const told: string[] = []
  const sent = await open(page, {
    tune: (mock) => {
      mock.capabilities = { permissionMode: true }
    },
    intercept: (page) =>
      page.route(new RegExp(`/session/${WARN_ID}/mode(?:\\?|$)`), (route) => {
        told.push(route.request().postDataJSON().mode)
        if (!refuse.mode) return route.fallback()
        return route.fulfill({
          status: 403,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ message: "no" }),
        })
      }),
  })
  await openPane(page)
  await footer(page).getByRole("button", { name: "Run in Manual", exact: true }).click()
  await expect(page.getByRole("menuitemradio", { name: /^Manual/ })).toContainText("Ask before editing files")
  await page.getByRole("menuitemradio", { name: /^Full access/ }).click()
  await footer(page).getByRole("button", { name: "Approve and run", exact: true }).click()
  await expect(page.getByText("Vector could not change the mode")).toBeVisible()
  await expect(readyDock(page)).toBeVisible()
  await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
  expect(sent).toEqual([])
  // Full access was refused, so the engine is told that the conversation asks.
  await expect.poll(() => told).toEqual(["full", "manual"])

  refuse.mode = false
  await footer(page).getByRole("button", { name: "Approve and run", exact: true }).click()
  const message = await only(sent)
  expect(message.parts[0]?.metadata?.[KEY]).toEqual({ op: "approve", version: "plan_1", mode: "full" })
  // Once for the approval, and once more right before the message leaves.
  expect(told).toEqual(["full", "manual", "full", "full"])
  await expect(mode(page)).toHaveAccessibleName("Mode: Full access")
})

test("ready: the dock opens a closed pane and approves in Manual", async ({ page }) => {
  const sent = await open(page)
  await openPane(page)
  await closePanel(page)
  await openPane(page)
  await closePanel(page)
  await readyDock(page).getByRole("button", { name: "Approve and run", exact: true }).click()
  const message = await only(sent)
  expect(message.url).toMatch(/\/prompt_async$/)
  expect(message.agent).not.toBe("plan")
  expect(message.parts[0]?.metadata?.[KEY]).toEqual({ op: "approve", version: "plan_1", mode: "manual" })
  expectComment(message)
})

test("ready: an approval that fails to send keeps the comment and the plan stays ready", async ({ page }) => {
  const sent = await open(page)
  await page.route(new RegExp(`/session/${WARN_ID}/prompt_async(?:\\?|$)`), (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ name: "UnknownError", data: { message: "no" } }),
    }),
  )
  await openPane(page)
  await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
  const failed = page.waitForResponse((response) => posts(response.request()) && response.status() === 500)
  await footer(page).getByRole("button", { name: "Approve and run", exact: true }).click()
  await failed
  await expect(readyDock(page)).toBeVisible()
  await expect(footer(page).getByRole("button", { name: "Approve and run", exact: true })).not.toHaveAttribute(
    "aria-disabled",
    "true",
  )
  await expect(chips(page)).toContainText("Plan · Step 3")
  await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
  expect(sent).toHaveLength(1)
})

test("ready: an edit is saved as a note with the new order, and leaving it sends nothing", async ({ page }) => {
  const sent = await open(page)
  await openPane(page)
  const title = pane(page).getByRole("textbox", { name: "Step 1 title", exact: true })
  const edit = footer(page).getByRole("button", { name: "Edit", exact: true })

  await edit.click()
  await title.fill("A change that is thrown away")
  await footer(page).getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(title).toHaveCount(0)
  await expect(pane(page).getByText("Find where findings are built", { exact: true })).toBeVisible()

  await edit.click()
  await expect(title).toHaveValue("Find where findings are built")
  await title.fill("Read the findings code")
  await pane(page).getByRole("button", { name: "Move step 1", exact: true }).press("ArrowDown")
  await expect(pane(page).getByRole("textbox", { name: "Step 2 title", exact: true })).toHaveValue(
    "Read the findings code",
  )
  await footer(page).getByRole("button", { name: "Save plan", exact: true }).click()
  // Exactly one message: Cancel sent none before it.
  const message = await only(sent)
  expect(message.url).toMatch(/\/message$/)
  expect(message.noReply).toBe(true)
  const op = message.parts[0]?.metadata?.[KEY] as {
    op: string
    base: string
    plan: { version: string; steps: { id: string; title: string }[] }
  }
  expect(op.op).toBe("edit")
  expect(op.base).toBe("plan_1")
  expect(op.plan.version).not.toBe("plan_1")
  expect(op.plan.steps.map((step) => step.id)).toEqual(["state", "find", "note", "tests", "check"])
  expect(op.plan.steps[1]?.title).toBe("Read the findings code")
})

test("stopped: Continue picks the plan up at the step it stopped at", async ({ page }) => {
  const sent = await open(page, { state: "stopped" })
  // No dock while a plan is stopped: the pane is opened from the header.
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.getByRole("menuitemradio", { name: /^Plan/ }).click()
  await footer(page).getByRole("button", { name: "Continue", exact: true }).click()
  const message = await only(sent)
  expect(message.url).toMatch(/\/prompt_async$/)
  expect(message.agent).not.toBe("plan")
  expect(message.parts[0]?.metadata?.[KEY]).toEqual({ op: "continue", step: "note" })
})

test("the dock stays with its session: another one shows none", async ({ page }) => {
  await open(page, { comments: {} })
  await expect(readyDock(page)).toBeVisible()
  for (const title of ["Shorten Windows installer progress copy", "Release 1.99.114 checklist"]) {
    await page.getByText(title, { exact: true }).first().click()
    await expect(page).not.toHaveURL(new RegExp(WARN_ID))
    await expect(page.locator('[data-vxs-plan="dock"]')).toHaveCount(0)
    await page.goBack()
    await expect(readyDock(page)).toBeVisible()
  }
})

test("an older page that cannot be read is asked for once by the dock", async ({ page }) => {
  const asked: string[] = []
  const errors: Error[] = []
  page.on("pageerror", (error) => errors.push(error))
  await open(page, {
    state: "running",
    intercept: async (page) => {
      // Low, so that the conversation scrolls: the page itself reads older messages until it does.
      await page.setViewportSize({ width: 1520, height: 420 })
      await page.route(/\/message\?.*before=/, (route) => {
        asked.push(route.request().url())
        return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: {} })
      })
    },
    tune: (mock) => {
      const recent = planMessages({ state: "running" }).slice(2)
      mock.pageMessages = (id) => (id === WARN_ID ? { items: recent, cursor: "older" } : { items: [] })
    },
  })
  await expect.poll(() => asked.length).toBeGreaterThan(0)
  // Anything that asks again as soon as it failed does so many times in the time the app needs to answer this.
  await page.locator('[data-vxs-tool="panels"]').click()
  await expect(page.getByRole("menuitemradio", { name: /^Plan/ })).toBeVisible()
  await page.keyboard.press("Escape")
  expect(asked).toHaveLength(1)
  expect(errors).toEqual([])
})

test("ready: approved in another window, the composer leaves Plan mode", async ({ page }) => {
  const events: unknown[] = []
  const directory = { value: "" }
  await open(page, {
    comments: {},
    tune: (mock) => {
      directory.value = mock.directory
      mock.events = () => events.splice(0)
      mock.eventRetry = 100
    },
  })
  await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
  const id = "msg_zzzz_approved"
  const part = {
    id: "prt_zzzz_approved",
    sessionID: WARN_ID,
    messageID: id,
    type: "text",
    text: "Approved the plan. Run it in Manual.",
    metadata: { [KEY]: { op: "approve", version: "plan_1", mode: "manual" } },
  }
  const info = {
    id,
    sessionID: WARN_ID,
    role: "user",
    agent: "build",
    model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
    time: { created: Date.now() },
  }
  // In the engine's order: the approval is saved first, and only then is the session busy.
  events.push(
    ...[
      { type: "message.updated", properties: { sessionID: WARN_ID, info } },
      { type: "message.part.updated", properties: { sessionID: WARN_ID, part, time: Date.now() } },
    ].map((payload) => ({ directory: directory.value, payload })),
  )
  await expect(readyDock(page)).toHaveCount(0)
  await expect(mode(page)).not.toHaveAccessibleName("Mode: Plan")
  events.push({
    directory: directory.value,
    payload: { type: "session.status", properties: { sessionID: WARN_ID, status: { type: "busy" } } },
  })
  await expect(page.getByRole("region", { name: "Plan progress", exact: true })).toBeVisible()
  await expect(mode(page)).not.toHaveAccessibleName("Mode: Plan")
})

test("ready: approved in another window while Settings is open, Plan mode does not come back with the session", async ({
  page,
}) => {
  const events: unknown[] = []
  const directory = { value: "" }
  await open(page, {
    comments: {},
    tune: (mock) => {
      directory.value = mock.directory
      mock.events = () => events.splice(0)
      mock.eventRetry = 100
    },
  })
  await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const back = page.getByRole("button", { name: "Back to Vector", exact: true })
  await expect(back).toBeVisible()
  const id = "msg_zzzz_approved"
  const part = {
    id: "prt_zzzz_approved",
    sessionID: WARN_ID,
    messageID: id,
    type: "text",
    text: "Approved the plan. Run it in Manual.",
    metadata: { [KEY]: { op: "approve", version: "plan_1", mode: "manual" } },
  }
  const info = {
    id,
    sessionID: WARN_ID,
    role: "user",
    agent: "build",
    model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
    time: { created: Date.now() },
  }
  // In the engine's order: the approval is saved first, and only then is the session busy.
  events.push(
    ...[
      { type: "message.updated", properties: { sessionID: WARN_ID, info } },
      { type: "message.part.updated", properties: { sessionID: WARN_ID, part, time: Date.now() } },
    ].map((payload) => ({ directory: directory.value, payload })),
  )
  await expect.poll(() => events.length).toBe(0)
  await page.waitForTimeout(300)
  await back.click()
  await expect(mode(page)).toBeVisible()
  await expect(readyDock(page)).toHaveCount(0)
  await expect(mode(page)).toHaveAccessibleName("Mode: Manual")
  await page.waitForTimeout(500)
  await expect(mode(page)).toHaveAccessibleName("Mode: Manual")
})

test("stopped: once the approval is undone the plan waits again, and so does Plan mode", async ({ page }) => {
  const events: unknown[] = []
  const session = { directory: "", info: {} as Record<string, unknown> }
  const sent = await open(page, {
    state: "stopped",
    tune: (mock) => {
      session.directory = mock.directory
      session.info = mock.sessions.find((item) => item.id === WARN_ID)!
      mock.events = () => events.splice(0)
      mock.eventRetry = 100
    },
  })
  await expect(mode(page)).toHaveAccessibleName("Mode: Manual")
  events.push({
    directory: session.directory,
    payload: {
      type: "session.updated",
      properties: { sessionID: WARN_ID, info: { ...session.info, revert: { messageID: "msg_1002_user" } } },
    },
  })
  await expect(readyDock(page)).toBeVisible()
  await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
  await page.locator('[data-component="prompt-input"]').fill("Keep the old table")
  await page.locator('[data-component="prompt-input"]').press("Enter")
  const message = await only(sent)
  expect(message.agent).toBe("plan")
  expect(message.parts[0]?.metadata?.[KEY]).toEqual({ op: "request" })
})

test("ready: an approval that fails in the dock keeps the focus, the comment and Plan mode", async ({ page }) => {
  await open(page, { intercept: (page) => page.route(/\/prompt_async(\?|$)/, (route) => route.abort()) })
  const approve = readyDock(page).getByRole("button", { name: "Approve and run", exact: true })
  const failed = page.waitForEvent("requestfailed", (request) => posts(request))
  await approve.focus()
  await page.keyboard.press("Enter")
  await failed
  await expect(approve).toBeFocused()
  await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
  await expect(chips(page)).toContainText("Plan · Step 3")
})

for (const where of ["dock", "pane"] as const)
  for (const answer of ["sent", "refused"] as const)
    test(`ready: an approval from the ${where} that is ${answer} after another session was opened stays with its own`, async ({
      page,
    }) => {
      const gate = Promise.withResolvers<void>()
      const sent = await open(page, {
        intercept: (page) =>
          page.route(new RegExp(`/session/${WARN_ID}/prompt_async(?:\\?|$)`), async (route) => {
            await gate.promise
            if (answer === "sent") return route.fallback()
            return route.fulfill({
              status: 500,
              headers: { "access-control-allow-origin": "*" },
              json: { name: "UnknownError", data: { message: "no" } },
            })
          }),
      })
      const go = (title: string) => page.getByText(title, { exact: true }).first().click()
      const other = "Release 1.99.114 checklist"
      await expect(readyDock(page)).toBeVisible()
      // The other session accepts everything on its own already, and has to go on doing so.
      await go(other)
      await expect(page).not.toHaveURL(new RegExp(WARN_ID))
      await mode(page).click()
      await page.getByRole("menuitemradio", { name: /^Full access/ }).click()
      await expect(mode(page)).toHaveAccessibleName("Mode: Full access")
      await page.goBack()
      await openPane(page)
      await footer(page).getByRole("button", { name: "Run in Manual", exact: true }).click()
      await page.getByRole("menuitemradio", { name: /^Full access/ }).click()
      await (where === "dock" ? readyDock(page) : footer(page))
        .getByRole("button", { name: "Approve and run", exact: true })
        .click()
      await only(sent)
      await go(other)
      await expect(page).not.toHaveURL(new RegExp(WARN_ID))
      const answered = page.waitForResponse((response) => posts(response.request()))
      gate.resolve()
      await answered
      // Time for what follows the answer: nothing of it may show here.
      await page.waitForTimeout(500)
      await expect(mode(page)).toHaveAccessibleName("Mode: Full access")
      const accepted = await page.evaluate((id) => {
        const stored = Object.values({ ...localStorage }).filter((value) => /autoAccept/i.test(value))
        return stored
          .flatMap((value) => Object.entries(JSON.parse(value).autoAccept ?? {}))
          .filter(([key]) => key.includes(id))
      }, WARN_ID)
      expect(accepted.map(([, value]) => value)).toEqual([answer === "sent"])
      await page.goBack()
      await expect(chips(page)).toHaveCount(answer === "sent" ? 0 : 1)
    })

test("ready: an approval whose mode is set only after another session was opened is not sent as that one", async ({
  page,
}) => {
  const gate = Promise.withResolvers<void>()
  const told: string[] = []
  const sent = await open(page, {
    tune: (mock) => {
      mock.capabilities = { permissionMode: true }
      // A conversation that has a mode is asked to change it before anything is sent.
      for (const session of mock.sessions.filter((item) => item.id === WARN_ID))
        session.metadata = { ...Object(session.metadata), "vector.mode": { mode: "manual", by: "" } }
    },
    intercept: (page) =>
      page.route(new RegExp(`/session/${WARN_ID}/mode(?:\\?|$)`), async (route) => {
        told.push(route.request().postDataJSON().mode)
        await gate.promise
        return route.fallback()
      }),
  })
  await openPane(page)
  await footer(page).getByRole("button", { name: "Run in Manual", exact: true }).click()
  await page.getByRole("menuitemradio", { name: /^Full access/ }).click()
  await footer(page).getByRole("button", { name: "Approve and run", exact: true }).click()
  await expect.poll(() => told).toEqual(["full"])
  await page.getByText("Release 1.99.114 checklist", { exact: true }).first().click()
  await expect(page).not.toHaveURL(new RegExp(WARN_ID))
  gate.resolve()
  // The person is told, and the session it was pressed in is back in Manual, its plan still waiting.
  await expect(page.getByText("Couldn’t send. Try again.", { exact: true })).toBeVisible()
  await expect.poll(() => told).toEqual(["full", "manual"])
  await page.waitForTimeout(500)
  expect(sent).toEqual([])
  await page.goBack()
  await expect(readyDock(page)).toBeVisible()
})

test("drafting: Discard while Vector asks a question stops the run too, in its own session", async ({ page }) => {
  const calls: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === "POST" && /\/session\/[^/]+\/(abort|message)$/.test(path))
      calls.push(path.split("/session/")[1]!)
  })
  const gate = Promise.withResolvers<void>()
  await open(page, {
    state: "drafting",
    tune: (mock) => {
      mock.questions = [
        {
          id: "que_plan",
          sessionID: WARN_ID,
          questions: [
            { header: "Scope", question: "Which cards?", options: [{ label: "All", description: "Every card" }] },
          ],
        },
      ]
    },
    intercept: (page) =>
      page.route(new RegExp(`/session/${WARN_ID}/abort`), async (route) => {
        await gate.promise
        return route.fallback()
      }),
  })
  await expect(page.getByText("Which cards?", { exact: true })).toBeVisible()
  await pane(page).getByRole("button", { name: "Plan options", exact: true }).click()
  await page.getByRole("menuitem", { name: "Discard plan", exact: true }).click()
  await expect.poll(() => calls).toEqual([`${WARN_ID}/abort`])
  await page.getByText("Release 1.99.114 checklist", { exact: true }).first().click()
  await expect(page).not.toHaveURL(new RegExp(WARN_ID))
  gate.resolve()
  await expect.poll(() => calls).toEqual([`${WARN_ID}/abort`, `${WARN_ID}/message`])
})

test("ready: without a connection the dock cannot approve", async ({ page }) => {
  const sent = await open(page)
  const approve = readyDock(page).getByRole("button", { name: "Approve and run", exact: true })
  await expect(approve).not.toHaveAttribute("aria-disabled", "true")
  await page.route(/\/global\/(health|event)/, (route) => route.abort())
  await expect(approve).toHaveAttribute("aria-disabled", "true", { timeout: 30_000 })
  await approve.press("Enter")
  await expect(approve).toBeVisible()
  expect(sent).toEqual([])
})

test("running: Discard stops the run before it empties the pane", async ({ page }) => {
  const calls: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === "POST" && path.includes(`/session/${WARN_ID}/`)) calls.push(path.split("/").at(-1)!)
  })
  const sent = await open(page, { state: "running" })
  await page
    .getByRole("region", { name: "Plan progress", exact: true })
    .getByRole("button", { name: "Open plan" })
    .click()
  await pane(page).getByRole("button", { name: "Plan options", exact: true }).click()
  await page.getByRole("menuitem", { name: "Discard plan", exact: true }).click()
  const message = await only(sent)
  expect(message.noReply).toBe(true)
  expect(message.parts[0]?.metadata?.[KEY]).toEqual({ op: "discard" })
  expect(calls.filter((call) => call === "abort" || call === "message")).toEqual(["abort", "message"])
})

test("running: a run that cannot be stopped keeps its plan when Discard is pressed", async ({ page }) => {
  const sent = await open(page, {
    state: "running",
    intercept: (page) =>
      page.route(new RegExp(`/session/${WARN_ID}/abort`), (route) =>
        route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: {} }),
      ),
  })
  const progress = page.getByRole("region", { name: "Plan progress", exact: true })
  await progress.getByRole("button", { name: "Open plan" }).click()
  await pane(page).getByRole("button", { name: "Plan options", exact: true }).click()
  await page.getByRole("menuitem", { name: "Discard plan", exact: true }).click()
  await expect(page.getByText("Couldn’t send. Try again.", { exact: true }).first()).toBeVisible()
  await expect(progress).toBeVisible()
  expect(sent).toEqual([])
})

test("drafting: the pane opens by itself on a wide window and stays closed once closed", async ({ page }) => {
  await open(page, { state: "drafting" })
  await expect(pane(page)).toBeVisible()
  await closePanel(page)
  // Away to another session and back, without loading the app again.
  await page.getByText("Release 1.99.114 checklist", { exact: true }).first().click()
  await expect(page).not.toHaveURL(new RegExp(WARN_ID))
  await page.getByText(WARN_TITLE, { exact: true }).first().click()
  await expect(page).toHaveURL(new RegExp(WARN_ID))
  await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
  await expect(pane(page)).toHaveCount(0)
})

test("drafting: the title, the goal and each step come one by one, and what is drawn stays", async ({ page }) => {
  const events: unknown[] = []
  const sent = await open(page, {
    state: "drafting",
    tune: (mock) => {
      mock.events = () => events.splice(0)
      mock.eventRetry = 100
    },
  })
  const steps = pane(page).locator('[data-component="plan-step"]:not([data-look="writing"])')
  const unwritten = pane(page).getByRole("img", { name: "Vector is still writing this step" })
  const title = pane(page).locator('[data-part="toolbar"] [data-slot="title"]')
  // A model that sends no words early: two grey steps, and the request as the goal.
  await expect(unwritten).toHaveCount(2)
  await expect(steps).toHaveCount(0)
  await expect(pane(page)).toContainText("Warn in the Vectorscope review panel")

  events.push(draftEvent({ title: "Warn early", steps: [] }))
  await expect(title).toHaveText("Warn early")
  await expect(unwritten).toHaveCount(2)
  events.push(draftEvent({ title: "Warn early", goal: "Say so in the panel", steps: [] }))
  await expect(pane(page)).toContainText("Say so in the panel")

  const draft = (count: number) =>
    draftEvent({ title: "Warn early", goal: "Say so in the panel", steps: PLAN.steps.slice(0, count) })
  events.push(draft(1))
  await expect(steps).toHaveCount(1)
  await expect(steps.first()).toContainText("Find where findings are built")
  await expect(unwritten).toHaveCount(2)
  await expect(pane(page).locator('[data-look="writing"] [data-slot="mark"]')).toHaveText(["2", "3"])

  // The first step is not drawn again when the others come.
  await steps.first().evaluate((node) => node.setAttribute("data-kept", ""))
  events.push(draft(2), draft(3))
  await expect(steps).toHaveCount(3)
  await expect(steps.first()).toHaveAttribute("data-kept", "")
  await expect(pane(page)).toContainText("3 steps · touches 3 files")
  // Nothing of it can be approved, commented on or edited.
  await expect(page.getByRole("button", { name: "Approve and run" })).toHaveCount(0)
  await expect(pane(page).locator('[data-slot="add-comment"]')).toHaveCount(0)
  await expect(footer(page)).toContainText("Vector is writing the plan. Nothing changes until you approve.")
  expect(sent).toEqual([])
})

for (const end of ["stopped", "failed"] as const) {
  test(`drafting: a draft that is ${end} leaves nothing of it in the pane`, async ({ page }) => {
    const events: unknown[] = []
    const directory = { value: "" }
    await open(page, {
      state: "drafting",
      tune: (mock) => {
        directory.value = mock.directory
        mock.events = () => events.splice(0)
        mock.eventRetry = 100
      },
    })
    // Sent once the conversation is here: a piece that comes before it is only made up for by the next one.
    await expect(pane(page).getByRole("img", { name: "Vector is still writing this step" })).toHaveCount(2)
    events.push(draftEvent({ title: "Warn early", steps: PLAN.steps.slice(0, 2) }))
    await expect(pane(page)).toContainText("Add an evidence state to each finding")
    const push = (type: string, properties: Record<string, unknown>) =>
      events.push({ directory: directory.value, payload: { type, properties: { sessionID: WARN_ID, ...properties } } })
    push("message.part.updated", {
      time: Date.now(),
      part: {
        id: DRAFT_PART,
        sessionID: WARN_ID,
        messageID: "msg_1001_assistant",
        type: "tool",
        tool: "plan_write",
        callID: "call_draft",
        state: { status: "error", input: {}, error: "Tool execution aborted", time: { start: 1, end: 2 } },
      },
    })
    if (end === "stopped") {
      push("session.status", { status: { type: "idle" } })
      await expect(pane(page)).toContainText("No plan yet")
    }
    await expect(pane(page)).not.toContainText("Add an evidence state to each finding")
    await expect(pane(page)).not.toContainText("Warn early")
    // The agent goes on after a failed call, so the next draft is waited for.
    await expect(pane(page).getByRole("img", { name: "Vector is still writing this step" })).toHaveCount(
      end === "failed" ? 2 : 0,
    )
  })
}

test("drafting: another message meanwhile leaves the steps where they are", async ({ page }) => {
  const events: unknown[] = []
  const directory = { value: "" }
  await open(page, {
    state: "drafting",
    tune: (mock) => {
      directory.value = mock.directory
      mock.events = () => events.splice(0)
      mock.eventRetry = 100
    },
  })
  const steps = pane(page).locator('[data-component="plan-step"]:not([data-look="writing"])')
  const draft = (count: number) => draftEvent({ title: "Warn early", steps: PLAN.steps.slice(0, count) })
  events.push(draft(2))
  await expect(steps).toHaveCount(2)
  const id = "msg_1001_b"
  const push = (type: string, properties: Record<string, unknown>) =>
    events.push({ directory: directory.value, payload: { type, properties: { sessionID: WARN_ID, ...properties } } })
  push("message.updated", {
    info: {
      id,
      sessionID: WARN_ID,
      role: "user",
      agent: "plan",
      model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
      time: { created: Date.now() },
    },
  })
  push("message.part.updated", {
    time: Date.now(),
    part: {
      id: "prt_msg_1001_b",
      sessionID: WARN_ID,
      messageID: id,
      type: "text",
      text: "Also cover the phone",
      metadata: { [KEY]: { op: "request" } },
    },
  })
  // The new request stands in for the goal, which is not written yet.
  await expect(pane(page)).toContainText("Also cover the phone")
  await expect(steps).toHaveCount(2)
  events.push(draft(3))
  await expect(steps).toHaveCount(3)
})

test("drafting: the file waits for the plan, and Discard stops the writing first", async ({ page }) => {
  const calls: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === "POST" && path.includes(`/session/${WARN_ID}/`)) calls.push(path.split("/").at(-1)!)
  })
  const sent = await open(page, { state: "drafting" })
  const file = pane(page).getByRole("button", { name: "Open plan file", exact: true })
  await expect(file).toHaveAttribute("aria-disabled", "true")
  await expect(file).toHaveAttribute("title", "Open plan file · saved once the plan is written")
  await pane(page).getByRole("button", { name: "Plan options", exact: true }).click()
  for (const name of ["Copy as Markdown", "Open in editor", "Earlier versions"])
    await expect(page.getByRole("menuitem", { name, exact: true })).toHaveAttribute("aria-disabled", "true")
  await page.getByRole("menuitem", { name: "Discard plan", exact: true }).click()
  expect((await only(sent)).parts[0]?.metadata?.[KEY]).toEqual({ op: "discard" })
  expect(calls.filter((call) => call === "abort" || call === "message")).toEqual(["abort", "message"])
})

test("ready: Discard gives up a message that still waits to go out, and its words stay", async ({ page }) => {
  const known = Promise.withResolvers<Record<string, never>>()
  const sent = await open(page, {
    comments: {},
    tune: (mock) => (mock.capabilities = { ...mock.capabilities, zeroDataRetention: true }),
    intercept: (page) => answerRetention(page, () => known.promise),
  })
  await openPane(page)
  const box = page.getByRole("textbox", { name: "Message Vector", exact: true })
  await box.fill("Plan it with fewer steps")
  await box.press("Enter")
  const waits = page.getByText("Not sent yet.", { exact: false })
  await expect(waits).toBeVisible()
  await pane(page).getByRole("button", { name: "Plan options", exact: true }).click()
  await page.getByRole("menuitem", { name: "Discard plan", exact: true }).click()
  expect((await only(sent)).parts[0]?.metadata?.[KEY]).toEqual({ op: "discard" })
  await expect(waits).toHaveCount(0)
  const answered = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/zdr"))
  known.resolve({})
  await answered
  await expect(box).toHaveText("Plan it with fewer steps")
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeEnabled()
  expect(sent).toHaveLength(1)
})

test("drafting: the pane does not open by itself on a narrow window", async ({ page }) => {
  await open(page, { state: "drafting", width: 1000 })
  // The composer is in Plan mode once the app has worked out that a plan is being written.
  await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
  await expect(pane(page)).toHaveCount(0)
})

for (const { width, tasks, opens } of [
  { width: 1120, tasks: "docked", opens: false },
  { width: 1440, tasks: "expanded", opens: false },
  { width: 1440, tasks: "docked", opens: true },
] as const)
  test(`drafting: beside Tasks (${tasks}) in a window ${width} wide the pane opens by itself only with room for the chat`, async ({
    page,
  }) => {
    await open(page, { state: "drafting", width, tasks })
    await expect(page.locator("#vector-bg-tasks")).toBeVisible()
    await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
    if (opens) await expect(pane(page)).toBeVisible()
    // The keyboard stays where the person writes.
    const box = page.locator('[data-component="prompt-input"]')
    await box.click()
    await page.keyboard.type("Also say so in the panel")
    await expect(box).toHaveText("Also say so in the panel")
    await expect(pane(page)).toHaveCount(opens ? 1 : 0)
    await expect(page.locator("[data-vector-session-conversation]")).toHaveJSProperty("inert", false)
  })

test("running: the dock counts the steps and nothing offers to approve", async ({ page }) => {
  await open(page, { state: "running" })
  const dock = page.getByRole("region", { name: "Plan progress", exact: true })
  await expect(dock).toContainText("2 of 5 steps done")
  await expect(page.getByRole("button", { name: "Approve and run" })).toHaveCount(0)
  await dock.getByRole("button", { name: "Open plan", exact: true }).click()
  await expect(footer(page)).toContainText("Step 3 of 5")
  await expect(page.getByRole("button", { name: "Approve and run" })).toHaveCount(0)
})

const chip = (page: Page) => page.locator('[data-vxs-part="panel-tabs"]').getByRole("tab", { name: /^Plan/ })

test("running: the pane's tab counts the steps, and Live does not say the plan is ready", async ({ page }) => {
  await open(page, { state: "running" })
  await page
    .getByRole("region", { name: "Plan progress", exact: true })
    .getByRole("button", { name: "Open plan" })
    .click()
  await expect(chip(page)).toContainText("2/5")
  await expect(page.getByText("Plan ready for you", { exact: true })).toHaveCount(0)
})

test("ready: Live still says so after a follow-up that brought no new plan", async ({ page }) => {
  await open(page, {
    tune: (mock) => {
      const row = mock.sessions.find((session) => session.id === WARN_ID)
      // What the engine leaves behind when the turn answered in words.
      Object.assign(row ?? {}, {
        metadata: { plan: { state: "drafting", version: "plan_1", steps: 0, files: 0, done: 0, messageID: "msg_1" } },
      })
    },
  })
  const live = page.getByRole("region", { name: "Live" })
  await expect(live.getByText("Plan ready for you", { exact: true })).toBeVisible()
})

test("ready: the pane's tab has a dot, the Panels menu says Ready, Live says the plan is ready", async ({ page }) => {
  await open(page)
  await expect(page.locator('[data-vxs-part="header-status"]')).toHaveText("Waiting for you")
  const live = page.getByRole("region", { name: "Live" })
  await expect(live.getByText("Plan ready for you", { exact: true })).toBeVisible()
  // In Live and nowhere else in the sidebar.
  await expect(page.getByText("Plan ready for you", { exact: true })).toHaveCount(1)
  await openPane(page)
  await expect(chip(page).getByRole("img", { name: "Ready for you" })).toBeVisible()
  await expect(chip(page).getByText("Ready", { exact: true })).toBeHidden()
  await page.locator('[data-vxs-tool="panels"]').click()
  await expect(page.getByRole("menuitemradio", { name: /^Plan/ }).getByText("Ready", { exact: true })).toBeVisible()
})

for (const state of ["ready", "drafting"] as const) {
  test(`switch off, ${state}: no Plan pane and no plan dock`, async ({ page }) => {
    await open(page, { state, flag: false })
    await expect(page.getByText(/Warn in the Vectorscope review panel/).first()).toBeVisible()
    await expect(page.locator('[data-vxs-screen="plan"]')).toHaveCount(0)
    await expect(page.locator("[data-vxs-plan]")).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Approve and run" })).toHaveCount(0)
  })
}

test("beside the open pane in a small window, Approve and run stays inside the narrow column", async ({ page }) => {
  await open(page, { width: 1280 })
  await openPane(page)
  const approve = readyDock(page).getByRole("button", { name: "Approve and run", exact: true })
  await expect(approve).toBeVisible()
  const column = (await readyDock(page).boundingBox())!
  const button = (await approve.boundingBox())!
  expect(button.x).toBeGreaterThanOrEqual(column.x)
  expect(button.x + button.width).toBeLessThanOrEqual(column.x + column.width)
  // The panel gives way before the chat gets too narrow to read.
  expect(column.width).toBeGreaterThanOrEqual(290)
  // Beside another pane the way to the plan stays too.
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(pane(page)).toHaveCount(0)
  const way = (await readyDock(page).getByRole("button", { name: "Open plan", exact: true }).boundingBox())!
  const beside = (await approve.boundingBox())!
  expect(way.x).toBeGreaterThanOrEqual(column.x)
  expect(beside.x).toBeGreaterThanOrEqual(way.x + way.width)
  expect(beside.x + beside.width).toBeLessThanOrEqual(column.x + column.width)
  await page.screenshot({ path: test.info().outputPath("dock.png") })
})

test("a stopped run is no session error, and any other error is", async ({ page }) => {
  const events: unknown[] = []
  await open(page, {
    tune: (mock) => {
      mock.events = () => events.splice(0)
      mock.eventRetry = 100
    },
  })
  await expect(readyDock(page)).toBeVisible()
  const failed = (name: string, message: string) =>
    events.push({
      directory: draftEvent({ steps: [] }).directory,
      payload: { type: "session.error", properties: { sessionID: WARN_ID, error: { name, data: { message } } } },
    })
  const notice = page.getByText("Session error", { exact: true })
  failed("MessageAbortedError", "Aborted")
  await expect.poll(() => events.length).toBe(0)
  await page.waitForTimeout(1500)
  // Looked at once: a check that waits would pass when the notice fades.
  expect(await notice.count()).toBe(0)
  failed("UnknownError", "The model went away")
  await expect(notice).toBeVisible()
})

for (const flag of [true, false]) {
  test(`${flag ? "the person's own Deny is no error: no notice, sound or entry" : "switch off: a Deny is a session error"}`, async ({
    page,
  }) => {
    const events: unknown[] = []
    // What the system would show and play, and a person who can look away from the page.
    await page.addInitScript(() => {
      const told: string[] = []
      const seen = { away: false }
      class Recorded {
        static permission = "granted"
        static requestPermission = async () => "granted"
        constructor(_title: string, options?: { body?: string }) {
          told.push(`notification: ${options?.body}`)
        }
        close() {}
      }
      Object.defineProperty(window, "Notification", { value: Recorded, configurable: true, writable: true })
      const focused = Document.prototype.hasFocus
      Document.prototype.hasFocus = function () {
        return !seen.away && focused.call(this)
      }
      HTMLMediaElement.prototype.play = async function () {
        told.push("sound")
      }
      Object.assign(window, { told, seen })
    })
    await open(page, {
      flag,
      settings: { notifications: { errors: true } },
      tune: (mock) => {
        mock.events = () => events.splice(0)
        mock.eventRetry = 100
      },
    })
    await expect(page.getByText(/Warn in the Vectorscope review panel/).first()).toBeVisible()
    const told = () => page.evaluate(() => (window as unknown as { told: string[] }).told)
    const entries = () => page.evaluate(() => localStorage.getItem("vector.global.dat:notification") ?? "")
    const failed = (message: string) =>
      events.push({
        directory: draftEvent({ steps: [] }).directory,
        payload: {
          type: "session.error",
          properties: { sessionID: WARN_ID, error: { name: "UnknownError", data: { message } } },
        },
      })
    const denied = "The user rejected permission to use this specific tool call."
    const notice = page.getByText("Session error", { exact: true })
    failed(denied)
    if (!flag) return expect(notice).toBeVisible()
    await expect.poll(() => events.length).toBe(0)
    await page.waitForTimeout(1500)
    expect(await notice.count()).toBe(0)
    // Looking elsewhere, where the system would tell it.
    await page.evaluate(() => ((window as unknown as { seen: { away: boolean } }).seen.away = true))
    failed(denied)
    await expect.poll(() => events.length).toBe(0)
    await page.waitForTimeout(1500)
    expect(await told()).toEqual([])
    expect(await entries()).not.toContain("rejected permission")
    failed("The model went away")
    await expect.poll(told).toEqual(expect.arrayContaining(["sound", "notification: The model went away"]))
    await expect.poll(entries).toContain("The model went away")
  })
}

test("nothing can move the session page behind its closed terminal", async ({ page }) => {
  await open(page)
  const terminal = page.locator('[id="terminal-panel"]')
  await expect(terminal).toHaveAttribute("aria-hidden", "true")
  const header = page.locator('[data-vxs-tool="changes"]')
  const before = await header.boundingBox()
  await terminal.evaluate((node) => node.querySelector('[data-vxs-part="terminal"]')?.scrollIntoView({ block: "end" }))
  expect(await header.boundingBox()).toEqual(before)
})

test("the chat has one scrollbar, which takes no room, so its text does not move when it comes", async ({ page }) => {
  await open(page)
  const list = page.locator("[data-vector-session-conversation] .scroll-view__viewport").first()
  await expect(list).toHaveCSS("scrollbar-width", "none")
})
