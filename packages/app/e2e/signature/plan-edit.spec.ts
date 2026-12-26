// What the person writes in the Plan pane (U44) before it is sent: an edit of the plan and comments on its steps. Where
// they go when the plan changes under them, what Save sends, and where the keyboard is afterwards. Events come in as the
// engine would send them, so the plan on screen is always the one the conversation holds.
// Run: bunx playwright test e2e/signature/plan-edit.spec.ts (CI only).
import { expect, test, type Page, type Request } from "@playwright/test"
import type { SessionPlan } from "@vectordevai/schema/session-plan"
import { installScenario, projects, WARN_ID, WARN_TITLE } from "../tools/signature-scenarios/base"
import scenario, { PLAN, PLAN_FILE, planMessages, type PlanOptions } from "../tools/signature-scenarios/plan"
import { seedSignature } from "./flag"

const KEY = "vector.plan"
const NOTE = "Use the words ‘Evidence may be stale’."
const OTHER = "Release 1.99.114 checklist"
const ids = PLAN.steps.map((step) => step.id)
/** A plan with another beginning: none of its steps is in the first one. */
const SECOND: SessionPlan.Plan = {
  ...PLAN,
  version: "plan_2",
  title: "A second plan",
  steps: PLAN.steps
    .slice(0, 2)
    .map((step, index) => ({ ...step, id: `second_${index}`, title: `Second ${index + 1}` })),
}

type Sent = { url: string; noReply?: boolean; parts: { text?: string; metadata?: Record<string, unknown> }[] }
type EditOp = { op: "edit"; base: string; plan: SessionPlan.Plan }

function posts(request: Request) {
  if (request.method() !== "POST") return false
  return new RegExp(`/session/${WARN_ID}/(prompt_async|message)$`).test(new URL(request.url()).pathname)
}

/** The first page of the conversation's messages, and the older ones. */
const READS = new RegExp(`/session/${WARN_ID}/message\\?`)

/** The messages Vector writes another version of the plan in. */
const written = (plan: SessionPlan.Plan) => {
  const later = (id: string) => id.replace("msg_1", "msg_2")
  return planMessages({ plan }).map((message) => ({
    info: {
      ...message.info,
      id: later(message.info.id),
      ...(message.info.role === "assistant" ? { parentID: later(String(message.info.parentID)) } : {}),
    },
    parts: message.parts.map((part) => ({ ...part, id: later(part.id), messageID: later(message.info.id) })),
  }))
}

/**
 * With `read` the messages wait for it and the pane stays closed: nothing of the conversation shows before them. With
 * `newest` the first page is only the messages of that version of the plan, once there is one.
 */
async function open(
  page: Page,
  options: PlanOptions & {
    older?: () => number
    read?: () => Promise<void>
    first?: string
    newest?: () => SessionPlan.Plan | undefined
  } = {},
) {
  const setup = scenario(options)
  const queue: unknown[] = []
  const first = setup.mock.events?.() ?? []
  setup.mock.events = () => (queue.length > 0 ? queue.splice(0) : first)
  setup.mock.eventRetry = 150
  const older = options.older
  if (older) {
    // The newest page only: the plan is on the one before it.
    const pages = setup.mock.pageMessages
    setup.mock.pageMessages = (id, limit, before) =>
      id === WARN_ID && !before ? { items: planMessages(options).slice(2), cursor: "older" } : pages(id, limit, before)
  }
  if (options.newest) {
    const pages = setup.mock.pageMessages
    setup.mock.pageMessages = (id, limit, before) => {
      const plan = options.newest?.()
      if (id !== WARN_ID || before || !plan) return pages(id, limit, before)
      return { items: written(plan), cursor: "older" }
    }
    const row = setup.mock.sessions.find((item) => item.id === WARN_ID)!
    const metadata = row.metadata as Record<string, object>
    // The engine points the session at the newest plan.
    Object.defineProperty(row, "metadata", {
      enumerable: true,
      get: () => {
        const plan = options.newest?.()
        if (!plan) return metadata
        return { ...metadata, plan: { ...metadata.plan, version: plan.version, messageID: "msg_2001_assistant" } }
      },
    })
  }
  const sent: Sent[] = []
  page.on("request", (request) => {
    if (posts(request)) sent.push({ url: new URL(request.url()).pathname, ...request.postDataJSON() })
  })
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  if (older)
    await page.route(/\/message\?.*before=/, (route) =>
      older() === 200
        ? route.fallback()
        : route.fulfill({ status: older(), headers: { "access-control-allow-origin": "*" }, json: {} }),
    )
  if (options.read)
    await page.route(READS, async (route) => {
      await options.read?.()
      await route.fallback()
    })
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session.replace(WARN_ID, options.first ?? WARN_ID))
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (!options.read) {
    await page.locator('[data-vxs-tool="panels"]').click()
    await page.getByRole("menuitemradio", { name: /^Plan/ }).click()
    await expect(pane(page)).toBeVisible()
  }

  const push = (type: string, properties: Record<string, unknown>) =>
    queue.push({
      directory: projects[0]!.directory,
      payload: { type, properties: { sessionID: WARN_ID, ...properties } },
    })
  const message = (info: { id: string } & Record<string, unknown>, part: Record<string, unknown>) => {
    push("message.updated", {
      info: { sessionID: WARN_ID, time: { created: Date.now(), completed: Date.now() }, ...info },
    })
    push("message.part.updated", {
      part: { id: `prt_${info.id}`, sessionID: WARN_ID, messageID: info.id, ...part },
      time: Date.now(),
    })
  }
  return {
    sent,
    /** The app has read every event so far: it asks for the next ones only after it. */
    heard: async () => {
      await expect.poll(() => queue.length).toBe(0)
      await page.waitForRequest(/\/global\/event(\?|$)/)
    },
    works: (type: "busy" | "idle") => push("session.status", { status: { type } }),
    /** A message of the person's with a plan marker, from this window or another. */
    user: (id: string, op: unknown) =>
      message(
        { id, role: "user", agent: "plan", model: { providerID: "vector-plan", modelID: "vector/codium-auto" } },
        { type: "text", text: "A note", metadata: { [KEY]: op } },
      ),
    /** Vector writes a version of the plan. */
    writes: (id: string, plan: SessionPlan.Plan) =>
      message(
        {
          id,
          role: "assistant",
          parentID: "msg_1000_user",
          providerID: "vector-plan",
          modelID: "vector/codium-auto",
          mode: "plan",
          agent: "plan",
          path: { cwd: "/", root: "/" },
          cost: 0,
          tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
        },
        {
          type: "tool",
          callID: id,
          tool: "plan_write",
          state: {
            status: "completed",
            input: {},
            output: "",
            title: "",
            metadata: { plan },
            time: { start: 1, end: 2 },
          },
        },
      ),
  }
}

const dockApprove = (page: Page) => page.locator('[data-vxs-plan="dock"] [data-plan-action="approve"]')
const pane = (page: Page) => page.locator('#review-panel:not([inert]) [data-vxs-screen="plan"]')
const footer = (page: Page) => pane(page).locator('[data-part="footer"]')
const chips = (page: Page) => page.locator('[data-vxs-plan="chip"]')
const button = (page: Page, name: string) => pane(page).getByRole("button", { name, exact: true })
const order = (page: Page) =>
  pane(page)
    .locator("[data-step]")
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-step")))
const note = (page: Page, step: number) =>
  pane(page).getByRole("textbox", { name: `Comment on step ${step}`, exact: true })
const title = (page: Page, step: number) => pane(page).getByRole("textbox", { name: `Step ${step} title`, exact: true })
const path = (page: Page) => pane(page).getByRole("textbox", { name: "Path of a file in this repository", exact: true })
const stripTab = (page: Page, name: string) =>
  page.locator('#review-panel [data-vxs-part="panel-tabs"] [role="tab"]').filter({ hasText: name })
const shownTab = (page: Page) =>
  page.locator('#review-panel [data-vxs-part="panel-tabs"] [role="tab"][aria-selected="true"]')

async function only(sent: Sent[]) {
  await expect.poll(() => sent.length).toBe(1)
  return sent[0]!.parts[0]?.metadata?.[KEY] as EditOp
}

async function discard(page: Page) {
  await button(page, "Plan options").click()
  await page.getByRole("menuitem", { name: "Discard plan", exact: true }).click()
}

async function fail(page: Page) {
  await page.route(
    (url) => new RegExp(`/session/${WARN_ID}/message$`).test(url.pathname),
    (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 500,
            headers: { "access-control-allow-origin": "*" },
            json: { name: "UnknownError", data: {} },
          })
        : route.fallback(),
  )
}

/** Takes the first step's handle and pulls it under the third step, without letting go. */
async function drag(page: Page) {
  const from = (await button(page, "Move step 1").boundingBox())!
  const past = (await pane(page).locator('[data-step="note"]').boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2, past.y + past.height - 4, { steps: 8 })
  await expect.poll(() => order(page)).toEqual(["state", "note", "find", "tests", "check"])
}

test("discard takes the edit, the open comment box and the waiting comments along", async ({ page }) => {
  const app = await open(page)
  await button(page, "Comment on step 2").click()
  await note(page, 2).fill("Half a comment")
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await title(page, 1).fill("An edit of the old plan")
  await discard(page)
  await expect(chips(page)).toHaveCount(0)
  await expect(pane(page).locator("[data-editing]")).toHaveCount(0)
  app.user("msg_2000_user", { op: "discard" })
  await expect(pane(page)).toHaveAttribute("data-state", "empty")
  app.writes("msg_3000_assistant", SECOND)
  await expect(pane(page).getByText("Second 1", { exact: true })).toBeVisible()
  await expect(title(page, 1)).toHaveCount(0)
  await expect(pane(page).getByRole("textbox")).toHaveCount(0)
  await expect(pane(page).locator('[data-slot="count"]')).toHaveCount(0)
})

test("a discard that cannot be sent keeps the edit and the comments", async ({ page }) => {
  await open(page)
  await fail(page)
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await title(page, 1).fill("Still mine")
  const answered = page.waitForResponse((response) => posts(response.request()))
  await discard(page)
  await answered
  await expect(page.getByText("Couldn’t send. Try again.")).toBeVisible()
  await expect(title(page, 1)).toHaveValue("Still mine")
  await expect(chips(page)).toContainText("Plan · Step 3")
})

test("a discard from elsewhere clears them too", async ({ page }) => {
  const app = await open(page)
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await title(page, 1).fill("An edit of the old plan")
  app.user("msg_2000_user", { op: "discard" })
  app.writes("msg_3000_assistant", SECOND)
  await expect(pane(page).getByText("Second 1", { exact: true })).toBeVisible()
  await expect(title(page, 1)).toHaveCount(0)
  await expect(chips(page)).toHaveCount(0)
})

test("a discard from elsewhere clears the comments while the pane is closed", async ({ page }) => {
  const app = await open(page)
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.getByRole("menuitem", { name: /^Hide side panel/ }).click()
  await expect(pane(page)).toHaveCount(0)
  await expect(chips(page)).toHaveCount(1)
  app.user("msg_2000_user", { op: "discard" })
  await expect(chips(page)).toHaveCount(0)
})

test("a kept comment follows its step to its new place and title", async ({ page }) => {
  const app = await open(page)
  await expect(chips(page)).toContainText("Plan · Step 3")
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await title(page, 3).fill("Show the note")
  await button(page, "Move step 3").press("ArrowUp")
  await button(page, "Move step 2").press("ArrowUp")
  await button(page, "Save plan").click()
  const op = await only(app.sent)
  expect(op.plan.steps.map((step) => step.id)).toEqual(["note", "find", "state", "tests", "check"])
  app.user("msg_2000_user", op)
  await expect(chips(page)).toContainText("Plan · Step 1")
  await expect(chips(page)).toHaveAttribute("title", "Show the note")
  await expect(chips(page)).toContainText(NOTE)
  await expect(pane(page).locator('[data-slot="gone"]')).toBeEmpty()
})

for (const answer of ["saved", "refused"] as const)
  test(`an edit stands still while it is ${answer}, so no word typed then is lost`, async ({ page }) => {
    const app = await open(page, { comments: {} })
    const gate = Promise.withResolvers<void>()
    await page.route(new RegExp(`/session/${WARN_ID}/message(?:\\?|$)`), async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      await gate.promise
      if (answer === "saved") return route.fallback()
      return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: {} })
    })
    await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
    await title(page, 1).fill("Read the code")
    await button(page, "Save plan").click()
    await only(app.sent)
    await title(page, 1).focus()
    await page.keyboard.type(" and more")
    await button(page, "Move step 1").press("ArrowDown")
    await expect(title(page, 1)).toHaveValue("Read the code")
    gate.resolve()
    if (answer === "saved") return expect(title(page, 1)).toHaveCount(0)
    await expect(title(page, 1)).not.toHaveAttribute("readonly", "")
    await title(page, 1).fill("Read the code and more")
    await expect(title(page, 1)).toHaveValue("Read the code and more")
  })

test("a comment whose step a newer version dropped goes, and the pane says so once", async ({ page }) => {
  const app = await open(page, { comments: { note: NOTE, tests: "Cover Windows too" } })
  app.writes("msg_2000_assistant", {
    ...PLAN,
    version: "plan_1b",
    steps: PLAN.steps.filter((step) => step.id !== "note"),
  })
  const said = pane(page).getByText("1 comment was removed: the plan no longer has its step.", { exact: true })
  await expect(said).toBeVisible()
  await expect(chips(page)).toHaveCount(1)
  await expect(chips(page)).toContainText("Plan · Step 3")
  await expect(chips(page)).toContainText("Cover Windows too")
  await button(page, "Comment on step 1").click()
  await expect(said).toHaveCount(0)
})

test("a typed file is added on Save, and a wrong path keeps the field and sends nothing", async ({ page }) => {
  const app = await open(page, { comments: {} })
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await pane(page).getByRole("button", { name: "+ file", exact: true }).first().click()
  await expect(path(page)).toBeFocused()
  await page.keyboard.type("../outside.ts")
  await button(page, "Save plan").click()
  await expect(
    pane(page).getByText("Use a path inside this repository, such as src/app.ts.", { exact: true }),
  ).toBeVisible()
  await expect(path(page)).toBeFocused()
  await expect(path(page)).toHaveValue("../outside.ts")
  expect(app.sent).toHaveLength(0)
  await title(page, 1).click()
  await pane(page).getByRole("button", { name: "+ file", exact: true }).first().click()
  await expect(path(page)).toBeFocused()
  await path(page).fill("src/new-one.ts")
  await button(page, "Save plan").click()
  const op = await only(app.sent)
  expect(op.plan.steps[0]?.files.map((file) => file.path)).toEqual([
    ...PLAN.steps[0]!.files.map((file) => file.path),
    "src/new-one.ts",
  ])
})

test("a typed file is added when the field is left, by Enter too, and Escape drops it", async ({ page }) => {
  await open(page, { comments: {} })
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  const files = pane(page).locator('[data-step="find"] [data-component="vxs-plan-file"]')
  const add = pane(page).getByRole("button", { name: "+ file", exact: true }).first()
  await add.click()
  await path(page).fill("src/left.ts")
  await title(page, 1).click()
  await expect(files).toContainText(["ai-review.ts", "left.ts"])
  await expect(path(page)).toHaveCount(0)
  await add.click()
  await path(page).fill("src/enter.ts")
  await path(page).press("Enter")
  await expect(files).toContainText(["ai-review.ts", "left.ts", "enter.ts"])
  await expect(add).toBeFocused()
  await add.click()
  await path(page).fill("src/dropped.ts")
  await path(page).press("Escape")
  await expect(add).toBeFocused()
  await expect(files).toHaveCount(3)
})

test("a click below an open file field lands, though the field closes and the rows move up", async ({ page }) => {
  await open(page, { comments: {} })
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await pane(page).getByRole("button", { name: "+ file", exact: true }).first().click()
  await path(page).fill("src/below.ts")
  await pane(page).getByRole("button", { name: "Remove step 2", exact: true }).click()
  await expect(title(page, 2)).toHaveValue(PLAN.steps[2]!.title)
  await expect(pane(page).locator('[data-step="find"] [data-component="vxs-plan-file"]')).toContainText([
    "ai-review.ts",
    "below.ts",
  ])
  await expect(path(page)).toHaveCount(0)
})

test("Save with nothing changed closes the edit and sends nothing", async ({ page }) => {
  const app = await open(page)
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await title(page, 1).fill("Something else")
  await title(page, 1).fill(PLAN.steps[0]!.title)
  await button(page, "Save plan").click()
  await expect(footer(page).getByRole("button", { name: "Edit", exact: true })).toBeFocused()
  await expect(title(page, 1)).toHaveCount(0)
  expect(app.sent).toHaveLength(0)
})

test("Changes names the file a chip asked for only while it stays open", async ({ page }) => {
  await open(page)
  const says = page.locator('[data-vxs-plan="changes"]')
  await pane(page).getByRole("button", { name: "pull-requests.tsx", exact: true }).click()
  await expect(says).toHaveText(
    "No changes yetpull-requests.tsx hasn’t changed yet. Vector edits it after you approve the plan.",
  )
  await stripTab(page, "Plan").click()
  await expect(pane(page)).toBeVisible()
  await stripTab(page, "Changes").click()
  await expect(says).toHaveText("No changes yetVector edits files after you approve the plan.")
})

test("a file chip leaves the keyboard on the Changes tab it opens", async ({ page }) => {
  await open(page)
  await pane(page).getByRole("button", { name: "pull-requests.tsx", exact: true }).click()
  await expect(shownTab(page)).toContainText("Changes")
  await expect(shownTab(page)).toBeFocused()
})

test("removing a comment with its chip leaves the keyboard in the message box", async ({ page }) => {
  await open(page)
  await chips(page).getByRole("button", { name: "Remove Plan · Step 3", exact: true }).click()
  await expect(chips(page)).toHaveCount(0)
  await expect(page.locator('[data-component="prompt-input"]')).toBeFocused()
})

test("Open in editor leaves the keyboard on the tab it opens", async ({ page }) => {
  await open(page)
  await button(page, "Plan options").click()
  await page.getByRole("menuitem", { name: "Open in editor", exact: true }).click()
  await expect(shownTab(page)).toHaveAttribute("title", PLAN_FILE)
  await expect(shownTab(page)).toBeFocused()
})

test("a half-written comment waits per step, through another step, another session and an edit", async ({ page }) => {
  await open(page, { comments: {} })
  await button(page, "Comment on step 2").click()
  await note(page, 2).fill("Two, half")
  await button(page, "Comment on step 3").click()
  await expect(note(page, 3)).toHaveValue("")
  await note(page, 3).fill("Three, half")
  await button(page, "Comment on step 2").click()
  await expect(note(page, 2)).toHaveValue("Two, half")
  await page.getByText(OTHER, { exact: true }).first().click()
  await expect(page).not.toHaveURL(new RegExp(WARN_ID))
  // Nothing in the other session holds the keyboard, as after a press on plain text.
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(WARN_ID))
  await expect(note(page, 2)).toHaveValue("Two, half")
  await expect(button(page, "Comment on step 2")).toBeFocused()
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await footer(page).getByRole("button", { name: "Cancel", exact: true }).click()
  await button(page, "Comment on step 3").click()
  await expect(note(page, 3)).toHaveValue("Three, half")
  await note(page, 3).press("Escape")
  await expect(button(page, "Comment on step 3")).toBeFocused()
  await button(page, "Comment on step 3").click()
  await expect(note(page, 3)).toHaveValue("")
})

test("an open edit and half-written comments are still there after a reload, until they are given up", async ({
  page,
}) => {
  const app = await open(page, { comments: {} })
  await button(page, "Comment on step 2").click()
  await note(page, 2).fill("Two, half")
  await button(page, "Comment on step 3").click()
  await note(page, 3).fill("Three, half")
  await page.reload()
  await expect(note(page, 3)).toHaveValue("Three, half")
  await button(page, "Comment on step 2").click()
  await expect(note(page, 2)).toHaveValue("Two, half")
  await note(page, 2).press("Escape")

  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await title(page, 1).fill("")
  await title(page, 2).fill("Mine after a reload")
  await page.reload()
  await expect(title(page, 2)).toHaveValue("Mine after a reload")
  await expect(title(page, 1)).toHaveValue("")
  // The plan without the changes does not run from the dock either.
  await expect(dockApprove(page)).toHaveAttribute("aria-disabled", "true")
  await title(page, 1).fill("First")
  await button(page, "Save plan").click()
  const op = await only(app.sent)
  expect(op.base).toBe("plan_1")
  expect(op.plan.steps.slice(0, 2).map((step) => step.title)).toEqual(["First", "Mine after a reload"])
  await expect(title(page, 1)).toHaveCount(0)

  await page.reload()
  await expect(footer(page).getByRole("button", { name: "Edit", exact: true })).toBeVisible()
  await button(page, "Comment on step 2").click()
  await expect(note(page, 2)).toHaveValue("")
  await button(page, "Comment on step 3").click()
  await expect(note(page, 3)).toHaveValue("Three, half")
  expect(app.sent).toHaveLength(1)
})

test("a step is dragged by its handle, and Escape gives the drag up without closing anything", async ({ page }) => {
  await open(page, { comments: {} })
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await drag(page)
  await page.keyboard.press("Escape")
  await expect.poll(() => order(page)).toEqual(ids)
  await expect(pane(page).locator("[data-dragging]")).toHaveCount(0)
  // The button is still down: the step must not follow it any more.
  await page.mouse.move(700, 500)
  await page.mouse.up()
  expect(await order(page)).toEqual(ids)
  await expect(button(page, "Move step 1")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(button(page, "Move step 1")).toBeFocused()
  await drag(page)
  await page.mouse.up()
  expect(await order(page)).toEqual(["state", "note", "find", "tests", "check"])
  await expect(pane(page).getByRole("status").filter({ hasText: "Step 1 moved to place 3" })).toHaveCount(1)
})

test("a handle says how to use it, and the arrow keys move its step and say where to", async ({ page }) => {
  await open(page, { comments: {} })
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await expect(button(page, "Move step 1")).toHaveAccessibleDescription(
    "Drag to reorder, or press the up and down arrow keys",
  )
  await button(page, "Move step 1").press("ArrowDown")
  expect(await order(page)).toEqual(["state", "find", "note", "tests", "check"])
  await expect(button(page, "Move step 2")).toBeFocused()
  await expect(pane(page).getByRole("status").filter({ hasText: "Step 1 moved to place 2" })).toHaveCount(1)
})

test("an earlier version is read only, and Back to latest keeps a half-written comment and the keyboard", async ({
  page,
}) => {
  await open(page, { comments: {}, earlier: [{ ...PLAN, version: "plan_0", steps: PLAN.steps.slice(0, 2) }] })
  await button(page, "Comment on step 4").click()
  await note(page, 4).fill("Half a comment")
  await button(page, "Plan options").click()
  await page.getByRole("menuitem", { name: "Earlier versions", exact: true }).press("ArrowRight")
  await page.getByRole("menuitem", { name: "Version 1", exact: true }).click()
  await expect(footer(page)).toContainText("Version 1, read only")
  expect(await order(page)).toEqual(ids.slice(0, 2))
  await expect(pane(page).getByRole("button", { name: /^Comment on step/ })).toHaveCount(0)
  await expect(footer(page).getByRole("button", { name: "Approve and run", exact: true })).toHaveCount(0)
  await button(page, "Back to latest").click()
  expect(await order(page)).toEqual(ids)
  await expect(note(page, 4)).toHaveValue("Half a comment")
  await expect.poll(() => pane(page).evaluate((root) => root.contains(document.activeElement))).toBe(true)
})

test("a newer version during an edit keeps the edit, and Save says so instead of sending", async ({ page }) => {
  const app = await open(page, { comments: {} })
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await title(page, 1).fill("Mine")
  const [first, ...rest] = PLAN.steps
  app.writes("msg_2000_assistant", {
    ...PLAN,
    version: "plan_1b",
    title: "Written again",
    steps: [{ ...first!, title: "Theirs" }, ...rest],
  })
  await expect(pane(page).getByText("Written again", { exact: true })).toBeVisible()
  await expect(title(page, 1)).toHaveValue("Mine")
  await button(page, "Save plan").click()
  await expect(footer(page).getByRole("alert")).toHaveText("Vector changed this plan while you were editing.")
  await expect(footer(page).getByRole("button", { name: "Cancel", exact: true })).toBeFocused()
  expect(app.sent).toHaveLength(0)
  await footer(page).getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(pane(page).getByText("Theirs", { exact: true })).toBeVisible()
})

// After a reload only the newest messages are read, and the version the edit began from lies before them.
test("an edit is still there after a reload that reads a newer version alone, and Save says so", async ({ page }) => {
  const [first, ...rest] = PLAN.steps
  const later: { plan?: SessionPlan.Plan } = {}
  const app = await open(page, { comments: {}, newest: () => later.plan })
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await title(page, 1).fill("Mine")
  await expect
    .poll(() => page.evaluate(() => Object.values(localStorage).some((value) => value.includes('"title":"Mine"'))))
    .toBe(true)
  later.plan = { ...PLAN, version: "plan_2", steps: [{ ...first!, title: "Theirs" }, ...rest] }
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(pane(page)).toHaveAttribute("data-state", "ready")
  await expect(title(page, 1)).toHaveValue("Mine")
  await button(page, "Save plan").click()
  await expect(footer(page).getByRole("alert")).toHaveText("Vector changed this plan while you were editing.")
  expect(app.sent).toHaveLength(0)
  await footer(page).getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(pane(page).getByText("Theirs", { exact: true })).toBeVisible()
})

test("a plan whose messages cannot be read says so, and Try again reads them", async ({ page }) => {
  const status = { code: 500 }
  await open(page, { state: "running", older: () => status.code })
  await expect(pane(page).getByRole("alert")).toHaveText("This plan could not be loaded.")
  await expect(pane(page).getByText("No plan yet")).toHaveCount(0)
  await button(page, "Try again").hover()
  status.code = 200
  await button(page, "Try again").click()
  await expect(pane(page).getByText(PLAN.steps[0]!.title, { exact: true })).toBeVisible()
  await expect(pane(page).getByRole("alert")).toHaveCount(0)
  await expect.poll(() => pane(page).evaluate((root) => root.contains(document.activeElement))).toBe(true)
})

test("an edited plan is still there when the conversation is opened again, with the comment that waits", async ({
  page,
}) => {
  const [first, ...rest] = PLAN.steps
  const edited = { ...PLAN, version: "edit_1", steps: [{ ...first!, title: "Mine" }, ...rest] }
  await open(page, { edited, older: () => 200 })
  await expect(pane(page).getByText("Mine", { exact: true })).toBeVisible()
  await expect(footer(page).getByRole("button", { name: "Approve and run", exact: true })).toBeVisible()
  await expect(chips(page)).toContainText("Plan · Step 3")
  await expect(chips(page)).toContainText(NOTE)
})

// Another window or a helper can write while the conversation's own messages are still read. The session itself is
// always there before them: the page takes its folder from it.
for (const first of [WARN_ID, "ses_installer"])
  test(`a message that comes before the messages of the ${first === WARN_ID ? "open" : "next"} conversation are read takes no comment away`, async ({
    page,
  }) => {
    const read = Promise.withResolvers<void>()
    const asked = Promise.withResolvers<void>()
    const app = await open(page, {
      first,
      read: () => {
        asked.resolve()
        return read.promise
      },
    })
    if (first === WARN_ID) await asked.promise
    app.user("msg_2000_user", undefined)
    await app.heard()
    if (first !== WARN_ID) await page.getByText(WARN_TITLE, { exact: true }).first().click()
    await asked.promise
    await app.heard()
    read.resolve()
    await expect(dockApprove(page)).toBeVisible()
    await expect(chips(page)).toContainText("Plan · Step 3")
    await expect(chips(page)).toContainText(NOTE)
  })

test("a message that waits for its conversation takes its comment along when the comment's step has another number by then", async ({
  page,
}) => {
  const read = Promise.withResolvers<void>()
  const note = PLAN.steps.find((step) => step.id === "note")!
  const edited = { ...PLAN, version: "edit_1", steps: [note, ...PLAN.steps.filter((step) => step !== note)] }
  const app = await open(page, { edited, read: () => read.promise })
  await expect(chips(page)).toContainText("Plan · Step 3")
  const box = page.getByRole("textbox", { name: "Message Vector" })
  await box.fill("Change this first")
  await box.press("Enter")
  await app.heard()
  expect(app.sent).toHaveLength(0)
  read.resolve()
  await expect.poll(() => app.sent.length).toBe(1)
  expect(JSON.stringify(app.sent[0]!.parts)).toContain(NOTE)
  await expect(box).toHaveText("")
  await expect(chips(page)).toHaveCount(0)
})

test("while an edit has changes the dock cannot run the version before it, with the pane closed too", async ({
  page,
}) => {
  const app = await open(page, { comments: {} })
  await expect(dockApprove(page)).not.toHaveAttribute("aria-disabled", "true")
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await title(page, 1).fill("Mine")
  await expect(dockApprove(page)).toHaveAttribute("aria-disabled", "true")
  await dockApprove(page).click({ force: true })
  await expect(title(page, 1)).toHaveValue("Mine")
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.getByRole("menuitem", { name: /^Hide side panel/ }).click()
  await expect(pane(page)).toHaveCount(0)
  await expect(dockApprove(page)).toHaveAttribute("aria-disabled", "true")
  await page.locator('[data-vxs-plan="dock"]').getByRole("button", { name: "Open plan", exact: true }).click()
  await expect(title(page, 1)).toHaveValue("Mine")
  await title(page, 1).fill(PLAN.steps[0]!.title)
  await expect(dockApprove(page)).not.toHaveAttribute("aria-disabled", "true")
  await pane(page).getByRole("button", { name: "+ file", exact: true }).first().click()
  await path(page).fill("src/typed.ts")
  await expect(dockApprove(page)).toHaveAttribute("aria-disabled", "true")
  await footer(page).getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dockApprove(page)).not.toHaveAttribute("aria-disabled", "true")
  expect(app.sent).toHaveLength(0)
})

test("an edit waits while Vector answers in words, and is saved afterwards", async ({ page }) => {
  const app = await open(page, { comments: {} })
  await footer(page).getByRole("button", { name: "Edit", exact: true }).click()
  await title(page, 1).fill("Mine")
  app.works("busy")
  app.user("msg_2000_user", { op: "request" })
  await expect(pane(page)).toHaveAttribute("data-state", "drafting")
  await button(page, "Save plan").click({ force: true })
  await expect(button(page, "Save plan")).toHaveAttribute("aria-disabled", "true")
  await expect(footer(page).getByRole("alert")).toHaveCount(0)
  app.works("idle")
  await expect(pane(page)).toHaveAttribute("data-state", "ready")
  await expect(title(page, 1)).toHaveValue("Mine")
  await button(page, "Save plan").click()
  const op = await only(app.sent)
  expect(op.base).toBe("plan_1")
  expect(op.plan.steps[0]?.title).toBe("Mine")
})
