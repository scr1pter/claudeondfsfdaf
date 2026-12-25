// "Review" and "Mark as unread" on the session that is open already: both used to change nothing there. Review brings the
// session's ask up with the keyboard in it, from the sidebar, the rail's Live button and the header's pill. A mark of the
// person stays until they leave the session and come back, or send something in it.
// Run: bunx playwright test e2e/signature/live-review.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario, WARN_ID, type Scenario } from "../tools/signature-scenarios/base"
import research from "../tools/signature-scenarios/research"
import docks from "../tools/signature-scenarios/session-docks"
import { openEditor, withReadme } from "./editor"
import { seedSignature } from "./flag"

type Options = Parameters<typeof docks>[0]
type Sidebar = "expanded" | "rail" | "hidden"

const open = (page: Page, options: Options, sidebar: Sidebar) => start(page, docks(options), sidebar)

async function start(page: Page, setup: Scenario, sidebar: Sidebar) {
  const pending: unknown[] = []
  setup.mock.events = () => pending.splice(0)
  setup.mock.eventRetry = 50
  const answers: string[] = []
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === "POST" && /\/(permissions?|question)\//.test(path)) answers.push(path)
  })
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, (route) =>
    route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" }),
  )
  await seedSignature(page, {
    on: true,
    storage: { ...setup.storage, "vector.global.dat:shell.sidebar": JSON.stringify({ mode: sidebar }) },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(editor(page).or(page.locator("[data-vxs-ask]")).first()).toBeVisible()
  return {
    answers,
    push: (type: string, properties: Record<string, unknown>) =>
      pending.push({ directory: setup.mock.directory, payload: { type, properties } }),
  }
}

const TITLE = "Warn on review model evidence"
const editor = (page: Page) => page.locator('[data-component="prompt-input"]')
const question = (page: Page) => page.getByRole("region", { name: "Question from Vector" })
const busy = { header: true, composer: true, status: "busy" } as const

const review = {
  expanded: (page: Page) => page.getByRole("button", { name: `Review ${TITLE}` }).click(),
  rail: async (page: Page) => {
    await page.locator('[data-rail="live"]').click()
    await page.locator('[data-vxs-part="live-row"]', { hasText: TITLE }).click()
  },
  hidden: async (page: Page) => {
    await page.locator('[data-vxs-part="live-pill"]').click()
    await page.locator('[data-vxs-part="live-row"]', { hasText: TITLE }).click()
  },
}

for (const mode of ["expanded", "rail", "hidden"] as const)
  test(`Review opens the minimized question of the session on screen, with the sidebar ${mode}`, async ({ page }) => {
    await open(page, { ...busy, question: true }, mode)
    await question(page).getByRole("button", { name: "Minimize question" }).click()
    await expect(question(page).getByRole("radio")).toHaveCount(0)
    const address = page.url()
    await review[mode](page)
    await expect(question(page).getByRole("radio")).toHaveCount(3)
    await expect(question(page).getByRole("radio").first()).toBeFocused()
    // It stays there once the list it was picked in has closed.
    await page.waitForTimeout(500)
    await expect(question(page).getByRole("radio").first()).toBeFocused()
    expect(page.url()).toBe(address)
  })

for (const mode of ["expanded", "rail", "hidden"] as const)
  test(`Review puts the keyboard in the ask before a tool, also with words in the message box, with the sidebar ${mode}`, async ({
    page,
  }) => {
    const ask = { permission: "webfetch", patterns: ["https://example.com/docs"], always: [], metadata: {} }
    await open(page, { ...busy, ask }, mode)
    await expect(page.locator('[data-vxs-ask="permission"]')).toBeVisible()
    const first = page.locator('[data-vxs-ask="permission"] [data-slot="permission-footer-actions"] button').first()
    // Someone who writes keeps the keyboard when an ask comes up, until they go to it.
    await editor(page).click()
    await page.keyboard.type("Half a thought")
    await review[mode](page)
    await expect(first).toBeFocused()
    await page.waitForTimeout(500)
    await expect(first).toBeFocused()
    await expect(editor(page)).toHaveText("Half a thought")
  })

const command = {
  permission: "bash",
  patterns: ["pnpm test"],
  always: ["pnpm *"],
  metadata: {},
}

const useApp = {
  permission: "computer_app",
  patterns: ["app:macos:com.apple.notes"],
  always: ["app:macos:com.apple.notes"],
  metadata: {
    action: "use_app",
    level: "interact",
    target: {
      appName: "Notes",
      appKey: "app:macos:com.apple.notes",
      platform: "macos",
      publisher: "Apple Inc.",
      teamId: "APPLE12345",
      verified: true,
      category: "office",
    },
    canAlways: true,
    mentioned: true,
    reason: "Organize the notes you selected",
  },
}

test("a second press on Review answers nothing: the ask waits again", async ({ page }) => {
  const app = await open(page, { ...busy, ask: command }, "expanded")
  await expect(page.locator('[data-vxs-ask="permission"][data-armed]')).toBeVisible()
  await page.getByRole("button", { name: `Review ${TITLE}` }).focus()
  // The wait after the window itself got the focus is over: only Review's own is left.
  await page.waitForTimeout(1000)
  await page.keyboard.press("Enter")
  await expect(page.getByRole("button", { name: "Deny" })).toBeFocused()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Space")
  await page.waitForTimeout(1000)
  expect(app.answers).toEqual([])
  // Then it is an answer, a Space too: the person went to the ask.
  await page.keyboard.press("Space")
  await expect.poll(() => app.answers.length).toBe(1)
})

test("a second Space on Review does not deny an app either, though its Deny needs no wait", async ({ page }) => {
  const app = await open(page, { ...busy, ask: useApp }, "expanded")
  await expect(page.locator('[data-vxs-ask="computer"][data-armed]')).toBeVisible()
  await page.getByRole("button", { name: `Review ${TITLE}` }).focus()
  await page.waitForTimeout(1000)
  await page.keyboard.press("Space")
  await expect(page.getByRole("button", { name: "Deny" })).toBeFocused()
  await page.keyboard.press("Space")
  await page.waitForTimeout(1000)
  expect(app.answers).toEqual([])
  await page.keyboard.press("Space")
  await expect.poll(() => app.answers.length).toBe(1)
})

test("Review opens the editor's agent column, where the ask is", async ({ page }) => {
  await start(page, withReadme(docks({ ...busy, ask: command })), "expanded")
  await openEditor(page)
  await page.getByRole("button", { name: "Hide Vector Agent" }).click()
  await expect(page.getByRole("button", { name: "Deny" })).toBeHidden()
  await review.expanded(page)
  await expect(page.getByRole("button", { name: "Deny" })).toBeFocused()
})

test("Review goes to the question of a research plan, not to a button that takes a part of it away", async ({
  page,
}) => {
  await start(page, research({ phase: "plan" }), "expanded")
  const plan = page.getByRole("region", { name: "Research plan" })
  await expect(plan).toBeVisible()
  await page.locator('[data-vxs-part="tree-row"]:has([aria-current="page"]) [data-component="vxs-live-review"]').click()
  const field = plan.getByRole("textbox", { name: "Question", exact: true })
  await expect(field).toBeFocused()
  // A second press on Review writes nothing there.
  const text = await field.inputValue()
  await page.keyboard.press("Enter")
  await expect(field).toHaveValue(text)
})

test("Review from another page goes to the session", async ({ page }) => {
  await open(page, { ...busy, question: true }, "expanded")
  const session = page.url()
  await page.locator('[data-vxs-part="sidebar-slot"]').getByRole("button", { name: "Automations", exact: true }).click()
  await expect(page).toHaveURL(/\/place\/automations/)
  await review.expanded(page)
  await expect(page).toHaveURL(session)
  await expect(question(page)).toBeVisible()
})

test("the rail's tile and Search bring the ask up too", async ({ page }) => {
  await open(page, { ...busy, question: true }, "rail")
  const minimize = async () => {
    await question(page).getByRole("button", { name: "Minimize question" }).click()
    await expect(question(page).getByRole("radio")).toHaveCount(0)
  }
  await minimize()
  await page.locator('[data-vxs-rail-tile][data-kind="needs"][aria-current="page"]').click()
  await expect(question(page).getByRole("radio").first()).toBeFocused()

  await minimize()
  await page.keyboard.press("Meta+k")
  await expect(page.getByRole("dialog").getByRole("combobox")).toBeFocused()
  await page.keyboard.type("Warn on")
  await page
    .getByRole("dialog")
    .getByRole("option", { name: new RegExp(TITLE) })
    .first()
    .click()
  await expect(question(page).getByRole("radio").first()).toBeFocused()
})

const row = (page: Page, title = TITLE) => page.locator('[data-vxs-part="tree-row"]', { hasText: title }).first()
const name = (page: Page, title = TITLE) => row(page, title).locator('[data-component="vxs-tree-row"]')
const mark = async (page: Page, action: "Mark as unread" | "Mark as read") => {
  await row(page).hover()
  await row(page).locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: action, exact: true }).click()
}

test("Mark as unread shows on the open session, and stays until the person has left it and come back", async ({
  page,
}) => {
  await open(page, { header: true, composer: true }, "expanded")
  await expect(name(page)).toHaveAttribute("aria-current", "page")
  await mark(page, "Mark as unread")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await page.waitForTimeout(500)
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await name(page, "Shorten Windows installer progress copy").click()
  await expect(name(page)).not.toHaveAttribute("aria-current", "page")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await name(page).click()
  await expect(name(page)).toHaveAttribute("aria-current", "page")
  await expect(name(page)).not.toHaveAccessibleName(/unread/)
})

test("Mark as read takes the mark off the open session again", async ({ page }) => {
  await open(page, { header: true, composer: true }, "expanded")
  await mark(page, "Mark as unread")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await mark(page, "Mark as read")
  await expect(name(page)).not.toHaveAccessibleName(/unread/)
})

test("a message sent in the open session reads it", async ({ page }) => {
  await open(page, { header: true, composer: true }, "expanded")
  await mark(page, "Mark as unread")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await editor(page).click()
  await page.keyboard.type("Go on")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await page.keyboard.press("Enter")
  await expect(editor(page)).toHaveText("")
  await expect(name(page)).not.toHaveAccessibleName(/unread/)
})

test("a message put in the queue of the open session reads it as well", async ({ page }) => {
  await open(page, busy, "expanded")
  const live = page.locator('[data-vxs-part="tree-row"]', { hasText: TITLE }).first()
  await live.hover()
  await live.locator("[aria-haspopup]").click()
  await page.getByRole("menuitem", { name: "Mark as unread", exact: true }).click()
  await expect(name(page)).toHaveAccessibleName(/unread/)
  await editor(page).click()
  await page.keyboard.type("Then the tests")
  await page.keyboard.press("Alt+Enter")
  await expect(editor(page)).toHaveText("")
  await expect(name(page)).not.toHaveAccessibleName(/unread/)
})

test("Search, and what the engine writes by itself, leave the mark", async ({ page }) => {
  const app = await open(page, { header: true, composer: true }, "expanded")
  await mark(page, "Mark as unread")
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
  await page.keyboard.press("Meta+k")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(name(page)).toHaveAccessibleName(/, unread$/)

  // A helper that finished in the background is told to the agent as a message of the user's.
  app.push("message.updated", {
    sessionID: WARN_ID,
    info: {
      id: "msg_zzzz_note",
      sessionID: WARN_ID,
      role: "user",
      time: { created: Date.now() },
      agent: "build",
      model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
    },
  })
  app.push("message.part.updated", {
    sessionID: WARN_ID,
    part: {
      id: "prt_zzzz_note",
      messageID: "msg_zzzz_note",
      sessionID: WARN_ID,
      type: "text",
      text: "The background task is done.",
    },
  })
  await expect(page.getByText("The background task is done.").first()).toBeVisible()
  await expect(name(page)).toHaveAccessibleName(/, unread$/)
})
