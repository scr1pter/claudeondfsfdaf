// The Plan pane (U44) with the plan dock and the composer's chips: what each button sends, as the engine would get it,
// and when the pane opens. The conversation is signature-scenarios/plan.ts; a state is only where it ends.
// Run: bunx playwright test e2e/signature/plan.spec.ts (CI only).
import { expect, test, type Page, type Request } from "@playwright/test"
import { installScenario, WARN_ID, WARN_TITLE } from "../tools/signature-scenarios/base"
import scenario, { type PlanOptions } from "../tools/signature-scenarios/plan"
import { seedSignature } from "./flag"

const COMMENT = "Use the words ‘Evidence may be stale’."
const KEY = "vector.plan"

type Sent = {
  url: string
  agent?: string
  noReply?: boolean
  parts: { type: string; text?: string; synthetic?: boolean; metadata?: Record<string, unknown> }[]
}

async function open(page: Page, options: PlanOptions & { width?: number; flag?: boolean } = {}) {
  const setup = scenario(options)
  // Everything that would put a message in the conversation, whether it starts the agent or not.
  const sent: Sent[] = []
  page.on("request", (request) => {
    if (posts(request)) sent.push({ url: new URL(request.url()).pathname, ...request.postDataJSON() })
  })
  await page.setViewportSize({ width: options.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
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
  await page.keyboard.press("Escape")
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
  // Exactly one message: neither Escape nor Cancel sent one before it.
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

for (const state of ["ready", "drafting"] as const) {
  test(`switch off, ${state}: no Plan pane and no plan dock`, async ({ page }) => {
    await open(page, { state, flag: false })
    await expect(page.getByText(/Warn in the Vectorscope review panel/).first()).toBeVisible()
    await expect(page.locator('[data-vxs-screen="plan"]')).toHaveCount(0)
    await expect(page.locator("[data-vxs-plan]")).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Approve and run" })).toHaveCount(0)
  })
}
