// The Plan pane (U44) with the plan dock and the composer's chips: what each button sends, as the engine would get it,
// and when the pane opens. The conversation is signature-scenarios/plan.ts; a state is only where it ends.
// Run: bunx playwright test e2e/signature/plan.spec.ts (CI only).
import { expect, test, type Page, type Request } from "@playwright/test"
import { installScenario, WARN_ID, WARN_TITLE } from "../tools/signature-scenarios/base"
import scenario, { planMessages, type PlanOptions } from "../tools/signature-scenarios/plan"
import { seedSignature } from "./flag"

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
  await seedSignature(page, { on: options.flag ?? true, storage: setup.storage })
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

  refuse.mode = false
  await footer(page).getByRole("button", { name: "Approve and run", exact: true }).click()
  const message = await only(sent)
  expect(message.parts[0]?.metadata?.[KEY]).toEqual({ op: "approve", version: "plan_1", mode: "full" })
  expect(told).toEqual(["full", "full"])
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

test("drafting: the pane does not open by itself on a narrow window", async ({ page }) => {
  await open(page, { state: "drafting", width: 1000 })
  // The composer is in Plan mode once the app has worked out that a plan is being written.
  await expect(mode(page)).toHaveAccessibleName("Mode: Plan")
  await expect(pane(page)).toHaveCount(0)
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

test("ready: the pane's tab has a dot, the Panels menu says Ready, Live says the plan is ready", async ({ page }) => {
  await open(page)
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
