// Automations as a place (U31B): every control by mouse and by keyboard, what it asks of the scheduler, and today's
// screen with the switch off. The scheduler and GitHub are stand-ins in the page (signature-scenarios/automations.ts):
// they keep a list and note what was asked. Nothing is ever run, and no provider or host is reached.
// Run: bunx playwright test e2e/signature/automations.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import type { AutomationRecord } from "../../src/features/scheduled/schedule-model"
import { installScenario } from "../tools/signature-scenarios/base"
import { installSseTransport } from "../utils/sse-transport"
import scenario, { fakeScheduler, morning, nightly, weekly } from "../tools/signature-scenarios/automations"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { seedSignature } from "./flag"

type Fake = Window & {
  api?: Record<string, unknown>
  schedulerCalls: [string, ...unknown[]][]
  schedulerFails: Record<string, string>
  schedulerSet: (records: AutomationRecord[]) => void
  githubCalls?: unknown[]
}

const VECTOR = "/Users/you/vector"
const SITE = "/Users/you/vectordev.ai"

async function open(
  page: Page,
  input: {
    records?: AutomationRecord[]
    path?: "home" | "session"
    on?: boolean
    storage?: Record<string, string>
    before?: () => Promise<unknown>
    /** The model a session was last sent with. */
    model?: Record<string, typeof OPUS>
  } = {},
) {
  const setup = scenario()
  setup.mock.sessions.forEach((row) => {
    const key = input.model?.[String(row.id)]
    if (key) Object.assign(row, { model: { providerID: key.providerID, id: key.modelID } })
  })
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  // Registered after the scenario's own, so this list is the one the page gets.
  await fakeScheduler(page, input.records ?? [nightly, morning, weekly])
  await input.before?.()
  await seedSignature(page, { on: input.on ?? true, storage: { ...setup.storage, ...input.storage } })
  await page.goto(input.path ? setup.paths[input.path] : "/place/automations")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (!input.path) await expect(root(page)).toBeVisible()
  return setup
}

const root = (page: Page) => page.locator('[data-vxs-auto="root"]')
const card = (page: Page, id: string) => page.locator(`[data-automation="${id}"]`)
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true })
const row = (page: Page) =>
  page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: /^Automations/ })
const calls = (page: Page) => page.evaluate(() => (window as unknown as Fake).schedulerCalls)
const fail = (page: Page, name: string, words: string) =>
  page.evaluate(([name, words]) => void ((window as unknown as Fake).schedulerFails[name!] = words!), [name, words])
const set = (page: Page, records: AutomationRecord[]) =>
  page.evaluate((records) => {
    ;(window as unknown as Fake).schedulerSet(records)
    window.dispatchEvent(new Event("focus"))
  }, records)
const summary = (page: Page) => page.locator("#vxs-auto-summary")
const create = (page: Page) => page.locator('[data-vxs-auto="create"]')
const repeat = (page: Page) => page.getByRole("group", { name: "Repeat" })
/** Tab until it has the focus: it must be on the way, and not far. */
const tabTo = async (page: Page, target: Locator, most: number) => {
  for (const _ of Array(most)) {
    await page.keyboard.press("Tab")
    if (await target.evaluate((element) => element === document.activeElement)) return
  }
  throw new Error(`Not reached with ${most} Tabs`)
}
const task = (page: Page) => page.getByLabel("What should Vector do, every time?")

test("the sidebar's row shows the next run and opens the screen; Close and Escape go back to where it was opened", async ({
  page,
}) => {
  await open(page, { path: "session" })
  await expect(row(page)).toContainText("2:00")
  await expect(row(page)).toHaveAttribute("title", /next run 2:00/)
  for (const leave of [() => button(page, "Close automations").click(), () => page.keyboard.press("Escape")]) {
    const from = page.url()
    await row(page).click()
    await expect(page).toHaveURL(/\/place\/automations$/)
    await expect(page.getByRole("heading", { level: 1, name: "Automations" })).toBeVisible()
    await expect(root(page).locator("header")).toContainText("3 scheduled · 1 paused")
    await leave()
    await expect(root(page)).toHaveCount(0)
    await expect(page).toHaveURL(from)
    await expect(row(page)).toBeFocused()
  }
})

test("opened from a link, Close goes to Home", async ({ page }) => {
  await open(page)
  await expect(root(page)).toBeFocused()
  await button(page, "Close automations").click()
  await expect(root(page)).toHaveCount(0)
  // Home is a new session.
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
})

test("each card says what it does, when it runs next and how its last run went", async ({ page }) => {
  await open(page)
  await expect(card(page, "nightly")).toContainText("Every day at 2:00 AM · next in 9h · 1 repository")
  await expect(card(page, "nightly")).toContainText("Vector Local was on, so cloud models were refused")
  await expect(card(page, "morning")).toContainText("Weekdays at 8:00 AM · next tomorrow at 8:00 AM · 2 repositories")
  await expect(card(page, "morning").getByRole("listitem")).toHaveText([
    "vector · new session each run · completed",
    /^vectordev\.ai · new session each run · failed\s*Open run$/,
  ])
  await expect(card(page, "morning").getByRole("listitem").first()).toHaveAttribute("title", "Today at 8:00 AM")
  await expect(card(page, "morning")).toContainText(
    "Caught up with a single run; 2 earlier runs were missed while Vector was closed and will not be replayed.",
  )
  await expect(card(page, "weekly")).toContainText("Fridays at 4:00 PM · paused · 1 repository")
  // A run can only be opened when it left a session.
  await expect(button(card(page, "nightly"), "Open run: Nightly branch review in vector")).toHaveCount(0)
  await button(card(page, "morning"), "Open run: Morning repo brief in vectordev.ai").click()
  // Runs happen on this computer's own server, whichever server is open.
  await expect(page).toHaveURL(/\/server\/[^/]+\/session\/ses_site_1$/)
})

test("cards stay where they are, a new one goes on top, and without a name it takes the task's first words", async ({
  page,
}) => {
  await open(page)
  const order = () =>
    root(page)
      .locator("[data-automation]")
      .evaluateAll((cards) => cards.map((item) => item.getAttribute("data-automation")))
  await button(card(page, "nightly"), "Pause Nightly branch review").click()
  await expect(button(card(page, "nightly"), "Resume Nightly branch review")).toBeFocused()
  expect(await order()).toEqual(["nightly", "morning", "weekly"])
  await button(page, "New automation").click()
  await page
    .getByLabel("What should Vector do, every time?")
    .fill("Look at every open pull request, one by one, and say why")
  await page.getByLabel("Name (optional)").focus()
  // The field's box shows the focus, once.
  await expect(page.getByLabel("Name (optional)")).toHaveCSS("outline-style", "none")
  await button(page, "Create automation").click()
  await expect(root(page).locator("[data-automation]").first()).toContainText(
    "Look at every open pull request, one by…",
  )
  expect((await order()).slice(1)).toEqual(["nightly", "morning", "weekly"])
})

test("a run at work, one that is over and one that never ran are told apart", async ({ page }) => {
  const once: AutomationRecord = {
    ...morning,
    id: "once",
    title: undefined,
    recurrence: { kind: "once", at: "2026-11-10T09:00:00.000Z" },
    runAt: "2026-11-10T09:00:00.000Z",
    status: "completed",
    missedRuns: 0,
  }
  await open(page, {
    records: [{ ...nightly, status: "running" }, once, { ...morning, results: [], missedRuns: 0 }],
  })
  await expect(card(page, "nightly")).toContainText("running now")
  await expect(card(page, "once").getByRole("heading")).toHaveText("Automation")
  await expect(card(page, "once")).toContainText("no further runs")
  // Nothing is left to pause; it can still be deleted.
  await expect(button(card(page, "once"), "Pause Automation")).toHaveCount(0)
  await expect(button(card(page, "once"), "Delete Automation")).toHaveCount(1)
  const waiting = card(page, "morning").getByRole("listitem").first()
  await expect(waiting).toHaveText("vector · new session each run · not run yet")
  await expect(waiting).toHaveAttribute("title", "First run Nov 12, 8:00 AM")
})

test("by keyboard alone: write, choose, create", async ({ page }) => {
  await open(page, { records: [morning, weekly], path: "session" })
  await row(page).focus()
  await page.keyboard.press("Enter")
  await expect(root(page)).toBeFocused()
  await tabTo(page, button(page, "New automation"), 1)
  await page.keyboard.press("Enter")
  await expect(task(page)).toBeFocused()
  // Create can be reached and says what is missing, and does nothing until it is there.
  await expect(create(page)).toHaveAttribute("aria-disabled", "true")
  await expect(create(page)).toHaveAttribute("title", "Write the task first")
  await expect(create(page)).toHaveAccessibleDescription("Write the task first")
  await expect(summary(page)).toHaveText("Every day at 9:00 AM · first run Nov 12, 9:00 AM")
  // Four repositories, a session, four repeats, a time, Cancel, Create.
  await tabTo(page, create(page), 13)
  await page.keyboard.press("Enter")
  await expect(summary(page)).toHaveText("Write the task first")
  expect(await calls(page)).toEqual([])

  await task(page).focus()
  await page.keyboard.type("Review the branch")
  await page.keyboard.press("Tab")
  await expect(page.getByLabel("Name (optional)")).toBeFocused()
  await page.keyboard.type("Nightly branch review")
  await page.keyboard.press("Tab")
  // The repository that was open is ticked.
  await expect(page.getByRole("checkbox", { name: /^vector 12 sessions/ })).toBeFocused()
  await expect(page.getByRole("checkbox", { name: /^vector 12 sessions/ })).toBeChecked()
  await page.keyboard.press("Space")
  await expect(create(page)).toHaveAttribute("title", "Pick at least one repository")
  await page.keyboard.press("Space")
  await page.keyboard.press("Tab")
  await expect(button(page, "Each run in vector: Start a new session each run")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitemradio", { name: "Start a new session each run" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("menuitemradio", { name: "Continue: Warn on review model evidence" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(button(page, "Each run in vector: Continue: Warn on review model evidence")).toBeFocused()

  // On past the other three repositories and the four repeats.
  await tabTo(page, page.getByLabel("Time", { exact: true }), 8)
  await page.keyboard.press("Control+A")
  await page.keyboard.type("later")
  await expect(summary(page)).toHaveText("Enter a time such as 2:00 AM")
  await expect(page.getByLabel("Time", { exact: true })).toHaveAttribute("aria-invalid", "true")
  await page.keyboard.press("Control+A")
  await page.keyboard.type("2am")
  await expect(summary(page)).toHaveText("Every day at 2:00 AM · first run Nov 12, 2:00 AM")
  await tabTo(page, create(page), 2)
  await expect(create(page)).toHaveAccessibleDescription("Every day at 2:00 AM · first run Nov 12, 2:00 AM")
  await page.keyboard.press("Enter")

  await expect(page.getByRole("status").filter({ hasText: "Automation created" })).toContainText(
    "Automation created · first run Nov 12, 2:00 AM",
  )
  const made = await calls(page)
  expect(made).toHaveLength(1)
  expect(made[0]).toEqual([
    "create",
    expect.objectContaining({
      title: "Nightly branch review",
      prompt: "Review the branch",
      recurrence: { kind: "daily", time: "02:00" },
      runAt: "2026-11-12T02:00:00.000Z",
      targets: [{ directory: VECTOR, sessionId: "ses_warn" }],
      // The session it continues has a model of its own.
      model: undefined,
    }),
  ])
  await expect(page.locator('[data-vxs-auto="form"]')).toHaveCount(0)
  await expect(page.locator('[data-automation]:has([data-slot="flash"])')).toHaveCount(1)
  await expect(page.locator('[data-automation]:has([data-slot="flash"])')).toContainText("Nightly branch review")
  await expect(button(page, "New automation")).toBeFocused()
  await expect(page.getByRole("heading", { level: 4, name: "Nightly branch review" })).toBeVisible()
  // The sidebar's row follows at once: the new one runs before the others.
  await expect(row(page)).toContainText("2:00")
  await button(page, "Dismiss").click()
  await expect(page.getByText("Automation created")).toHaveCount(0)
})

test("weekly on a chosen day, in two repositories, and once at a typed moment", async ({ page }) => {
  await open(page, { records: [] })
  await expect(
    page.getByText("Nothing scheduled yet. Create one above, or start from a suggestion below."),
  ).toBeVisible()
  await expect(root(page).locator("header")).toContainText("Nothing scheduled")
  await expect(row(page)).toHaveText("Automations")
  await button(page, "New automation").click()
  await task(page).fill("Check the site")
  for (const name of ["vector", "vectordev.ai"])
    await page.getByRole("checkbox", { name: new RegExp(`^${name} \\d`) }).setChecked(true)

  await button(repeat(page), "Weekly").click()
  await button(page, "Day: Friday").click()
  await expect(page.getByRole("menuitemradio")).toHaveText([
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
    "Sunday",
  ])
  await page.getByRole("menuitemradio", { name: "Sunday" }).click()
  await expect(summary(page)).toHaveText("Sundays at 9:00 AM · first run Nov 15, 9:00 AM")
  await button(repeat(page), "Weekdays").click()
  await expect(summary(page)).toHaveText("Weekdays at 9:00 AM · first run Nov 12, 9:00 AM")

  await button(repeat(page), "Once").click()
  await expect(page.getByLabel("When")).toHaveValue("Nov 12, 9:00 AM")
  await page.getByLabel("When").fill("Nov 10, 9:00 AM")
  await expect(summary(page)).toHaveText("That time has already passed. Pick a moment in the future.")
  await create(page).click({ force: true })
  expect(await calls(page)).toEqual([])
  await page.getByLabel("When").fill("tomorrow 6 pm")
  await expect(summary(page)).toHaveText("Once · Nov 12, 6:00 PM")
  await create(page).click()
  await expect
    .poll(() => calls(page))
    .toEqual([
      [
        "create",
        expect.objectContaining({
          prompt: "Check the site",
          recurrence: { kind: "once", at: "2026-11-12T18:00:00.000Z" },
          targets: [{ directory: VECTOR }, { directory: SITE }],
        }),
      ],
    ])
})

test("a suggestion fills the form, and fills it again; Cancel and Escape leave it", async ({ page }) => {
  await open(page, { records: [] })
  await page.getByRole("button", { name: /^Start from Weekly review/ }).click()
  await expect(task(page)).toHaveValue("Write a short review of the week’s merged work and what is still open.")
  await expect(task(page)).toBeFocused()
  await expect(page.getByLabel("Name (optional)")).toHaveValue("Weekly review")
  await expect(button(page, "Day: Friday")).toBeVisible()
  await expect(page.getByLabel("Time", { exact: true })).toHaveValue("4:00 PM")
  await page.getByRole("button", { name: /^Start from Dependency check/ }).click()
  await expect(page.getByLabel("Name (optional)")).toHaveValue("Dependency check")
  await expect(button(page, "Day: Monday")).toBeVisible()
  await task(page).fill("something else")
  await page.getByRole("button", { name: /^Start from Dependency check/ }).click()
  await expect(task(page)).toHaveValue("Check for outdated or vulnerable dependencies and propose safe updates.")

  // Escape closes an open menu first, then the form, then the screen.
  await button(page, "Day: Monday").click()
  await expect(page.getByRole("menu")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(task(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(task(page)).toHaveCount(0)
  await expect(button(page, "New automation")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(task(page)).toHaveValue("")
  // Escape in the sidebar is the sidebar's.
  await row(page).focus()
  await page.keyboard.press("Escape")
  await expect(task(page)).toBeVisible()
  // Words of one's own are not thrown away by Escape, only by Cancel. Taken out again, there is nothing to keep.
  await task(page).fill("Not this")
  await task(page).fill("")
  await page.keyboard.press("Escape")
  await expect(task(page)).toHaveCount(0)
  await button(page, "New automation").click()
  await task(page).fill("My own words")
  await page.keyboard.press("Escape")
  await expect(task(page)).toHaveValue("My own words")
  await button(page.locator('[data-vxs-auto="form"]'), "Cancel").click()
  await expect(button(page, "New automation")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(root(page)).toHaveCount(0)
  // Home is a new session.
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
})

test("pause, resume, and delete after asking", async ({ page }) => {
  await open(page)
  const acts = card(page, "nightly").locator('[data-slot="acts"]')
  await expect(acts).toHaveCSS("opacity", "0")
  await card(page, "nightly").hover()
  await expect(acts).toHaveCSS("opacity", "1")
  await button(page, "Pause Nightly branch review").click()
  await expect(card(page, "nightly")).toContainText("Every day at 2:00 AM · paused · 1 repository")
  await expect(row(page)).toContainText("8:00")
  // The same button brings it back, with the focus still on it.
  await expect(button(page, "Resume Nightly branch review")).toBeFocused()
  await set(page, [weekly])
  await expect(row(page)).toContainText("Paused")
  await expect(row(page)).toHaveAttribute("title", "Automations · all paused")
  await set(page, [{ ...nightly, paused: true, status: "canceled" }, morning, weekly])
  await button(page, "Resume Nightly branch review").focus()
  await page.keyboard.press("Enter")
  await expect(card(page, "nightly")).toContainText("next in 9h")
  await expect(row(page)).toContainText("2:00")

  await button(page, "Delete Nightly branch review").click()
  const ask = card(page, "nightly").getByRole("group", { name: "Confirm delete" })
  await expect(ask).toContainText("Delete this automation? Runs already done stay in their sessions.")
  await expect(button(ask, "Cancel")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(ask).toHaveCount(0)
  await expect(button(page, "Delete Nightly branch review")).toBeFocused()
  await page.keyboard.press("Enter")
  await button(ask, "Cancel").click()
  await expect(ask).toHaveCount(0)
  expect(await calls(page)).toEqual([
    ["setPaused", "nightly", true],
    ["setPaused", "nightly", false],
  ])

  await button(page, "Delete Nightly branch review").click()
  await button(ask, "Delete").click()
  await expect(card(page, "nightly")).toHaveCount(0)
  await expect(button(page, "New automation")).toBeFocused()
  await expect(root(page).locator("header")).toContainText("2 scheduled · 1 paused")
  expect((await calls(page)).at(-1)).toEqual(["remove", "nightly"])

  // With the form open there is no New automation button; the page keeps the focus.
  await button(page, "New automation").click()
  await button(page, "Delete Weekly review").focus()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Enter")
  await expect(card(page, "weekly")).toHaveCount(0)
  await expect(root(page)).toBeFocused()
})

/** A paused one-time automation, due at `at`. */
const onceAt = (at: string, title: string): AutomationRecord => ({
  ...nightly,
  id: title.toLowerCase(),
  title,
  recurrence: { kind: "once", at },
  runAt: at,
  paused: true,
  status: "canceled",
  results: [],
})
const LATE = { ...onceAt("2026-11-11T09:00:00.000Z", "Move the data"), id: "late" }

test("a second click right after the first pauses nothing else", async ({ page }) => {
  await open(page)
  await button(page, "Pause Nightly branch review").dblclick()
  await expect(card(page, "nightly")).toContainText("paused")
  // Room for a second call to arrive.
  await page.waitForTimeout(500)
  expect(await calls(page)).toEqual([["setPaused", "nightly", true]])
})

test("a paused run whose moment has passed says that it runs now, and is never resumed by surprise", async ({
  page,
}) => {
  await open(page, { records: [LATE, onceAt("2026-11-11T17:00:10.000Z", "Later"), weekly] })
  await expect(button(page, "Resume Later")).toBeAttached()
  await expect(button(page, "Resume Weekly review")).toBeAttached()
  await expect(button(page, "Resume Move the data")).toHaveCount(0)
  await expect(button(page, "Run Move the data now")).toHaveText("Run now")
  await button(page, "Run Move the data now").focus()
  await page.keyboard.press("Enter")
  await expect.poll(() => calls(page)).toEqual([["setPaused", "late", false]])

  // Its moment passes with the screen open. The first press only finds out.
  await page.clock.setFixedTime(Date.parse("2026-11-11T17:00:11.000Z"))
  await button(page, "Resume Later").click()
  await expect(button(page, "Run Later now")).toBeVisible()
  expect(await calls(page)).toHaveLength(1)
  await button(page, "Run Later now").click()
  await expect
    .poll(() => calls(page))
    .toEqual([
      ["setPaused", "late", false],
      ["setPaused", "later", false],
    ])
})

test("one that has run for the last time is not counted as scheduled", async ({ page }) => {
  const at = "2026-11-10T09:00:00.000Z"
  const done: AutomationRecord = {
    ...morning,
    id: "done",
    recurrence: { kind: "once", at },
    runAt: at,
    status: "completed",
  }
  await open(page, { records: [done, morning, weekly] })
  const header = root(page).locator("header")
  await expect(header).toContainText("2 scheduled · 1 paused")
  await set(page, [done])
  await expect(card(page, "morning")).toHaveCount(0)
  await expect(header).toContainText("Nothing scheduled")
  await expect(card(page, "done")).toBeVisible()
})

/** To the new session and back again. */
async function leave(page: Page) {
  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^New session/ })
    .click()
  await expect(root(page)).toHaveCount(0)
}
async function back(page: Page) {
  await row(page).click()
  await expect(root(page)).toBeVisible()
}

test("a half-written automation is there again after a look elsewhere, until Create or Cancel", async ({ page }) => {
  await open(page, { records: [] })
  const elsewhere = () => leave(page).then(() => back(page))
  // Nothing written, nothing kept.
  await button(page, "New automation").click()
  await elsewhere()
  await expect(button(page, "New automation")).toBeVisible()
  await expect(task(page)).toHaveCount(0)

  await button(page, "New automation").click()
  await task(page).fill("Check the site")
  await page.getByLabel("Name (optional)").fill("Site check")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  await page.getByRole("checkbox", { name: /^vectordev\.ai \d/ }).setChecked(true)
  await button(page, "Each run in vector: Start a new session each run").click()
  await page.getByRole("menuitemradio", { name: /^Continue: Warn/ }).click()
  await button(repeat(page), "Weekly").click()
  await button(page, "Day: Friday").click()
  await page.getByRole("menuitemradio", { name: "Sunday" }).click()
  await page.getByLabel("Time", { exact: true }).fill("half past")
  const said = await summary(page).textContent()
  await elsewhere()

  await expect(task(page)).toHaveValue("Check the site")
  await expect(task(page)).toBeFocused()
  await expect(page.getByLabel("Name (optional)")).toHaveValue("Site check")
  await expect(page.getByRole("checkbox", { name: /^vector \d/ })).toBeChecked()
  await expect(page.getByRole("checkbox", { name: /^vectordev\.ai \d/ })).toBeChecked()
  await expect(page.getByRole("button", { name: /^Each run in vector: Continue: Warn/ })).toBeVisible()
  await expect(button(repeat(page), "Weekly")).toHaveAttribute("aria-pressed", "true")
  await expect(button(page, "Day: Sunday")).toBeVisible()
  await expect(page.getByLabel("Time", { exact: true })).toHaveValue("half past")
  await expect(summary(page)).toHaveText(said!)
  // They are still words of one's own.
  await page.keyboard.press("Escape")
  await expect(task(page)).toHaveValue("Check the site")

  // Left without another change it is kept again, and Create ends it.
  await elsewhere()
  await page.getByLabel("Time", { exact: true }).fill("9 am")
  await create(page).click()
  await expect(page.locator('[data-vxs-auto="pill"]')).toContainText("first run Nov 15, 9:00 AM")
  expect(await calls(page)).toEqual([
    [
      "create",
      expect.objectContaining({
        prompt: "Check the site",
        title: "Site check",
        targets: [expect.objectContaining({ directory: VECTOR, sessionId: "ses_warn" }), { directory: SITE }],
      }),
    ],
  ])
  // The next one, written on the same screen, is kept like the first.
  await button(page, "New automation").click()
  await task(page).fill("The next one")
  await elsewhere()
  await expect(task(page)).toHaveValue("The next one")
  await button(page.locator('[data-vxs-auto="form"]'), "Cancel").click()
  await elsewhere()
  await expect(button(page, "New automation")).toBeVisible()

  await button(page, "New automation").click()
  await task(page).fill("Not this")
  await button(page.locator('[data-vxs-auto="form"]'), "Cancel").click()
  await elsewhere()
  await expect(button(page, "New automation")).toBeVisible()
})

for (const [says, makes] of [
  ["it opens no second form when the automation was made", true],
  ["the words are there again when it was not", false],
] as const)
  test(`left while the scheduler was still making it, ${says}`, async ({ page }) => {
    await open(page, { records: [] })
    await page.evaluate(() => {
      const self = window as unknown as Fake & { answer: () => void }
      const api = self.api!.scheduledAgents as { create: (input: unknown) => Promise<unknown> }
      const create = api.create
      const held = new Promise<void>((resolve) => (self.answer = resolve))
      api.create = (input) => held.then(() => create(input))
    })
    if (!makes) await fail(page, "create", "The disk is full")
    await button(page, "New automation").click()
    await task(page).fill("Check the site")
    await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
    await create(page).click()
    await expect(create(page)).toHaveAttribute("aria-disabled", "true")
    // Twice there and back, and a form opened by hand meanwhile.
    for (const _ of [1, 2]) {
      await leave(page)
      await back(page)
      await expect(button(page, "New automation")).toBeVisible()
    }
    await button(page, "New automation").click()
    await expect(task(page)).toHaveValue("")
    await button(page.locator('[data-vxs-auto="form"]'), "Cancel").click()
    await page.evaluate(() => (window as unknown as { answer: () => void }).answer())
    if (makes) {
      await expect(page.locator("[data-automation]")).toHaveCount(1)
      await expect(task(page)).toHaveCount(0)
      return
    }
    await expect(page.getByText("The disk is full")).toBeVisible()
    await expect(task(page)).toHaveValue("Check the site")
    await page.keyboard.press("Escape")
    await expect(task(page)).toHaveValue("Check the site")
  })

const ANSWER = { contentType: "application/json", headers: { "access-control-allow-origin": "*" } }
/** An engine with zero data retention, as `state` says it is now; undefined is an engine that fails to say. */
async function retention(page: Page, state: { enabled?: boolean }) {
  await page.route(/\/experimental\/capabilities(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      ...ANSWER,
      body: JSON.stringify({ backgroundSubagents: false, zeroDataRetention: true }),
    }),
  )
  await page.route(/\/zdr(?:\?|$)/, (route) => {
    if (state.enabled === undefined) return route.fulfill({ status: 500, ...ANSWER, body: "{}" })
    const body = {
      enabled: state.enabled,
      ...{ web: false, forced: false, locked: false, review: { privacy: "standard", attested: [] } },
      ...{ attested: [], held: [], problems: [], unreadable: [], legacy: [], models: [] },
    }
    return route.fulfill({ status: 200, ...ANSWER, body: JSON.stringify(body) })
  })
}

const OPUS = { providerID: "anthropic", modelID: "claude-opus-5" }
const GEMINI = { providerID: "google", modelID: "gemini-3-pro" }

/** A key of the person's own for each of two providers, of which agents in their own workspace can use the first. */
async function ownKeys(page: Page) {
  const provider = (key: typeof OPUS, name: string, model: string, npm: string) => ({
    ...{ id: key.providerID, name, source: "api", env: [], options: {} },
    models: {
      [key.modelID]: {
        ...{ id: key.modelID, providerID: key.providerID, name: model, api: { id: key.modelID, npm, url: "" } },
        ...{ limit: { context: 200_000, output: 32_000 }, cost: { input: 1, output: 1 }, variants: {} },
      },
    },
  })
  const all = [
    provider(OPUS, "Anthropic", "Claude Opus 5", "@ai-sdk/anthropic"),
    provider(GEMINI, "Google", "Gemini 3 Pro", "@ai-sdk/google"),
  ]
  await page.route(/\/provider(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      ...ANSWER,
      body: JSON.stringify({ all, connected: all.map((item) => item.id), default: {} }),
    }),
  )
}
const lastUsed = (...recent: (typeof OPUS)[]) => ({
  "vector.global.dat:model": JSON.stringify({ user: [], recent, variant: {} }),
})
const withheld = "Google: Agents in a new workspace can’t use this provider yet. A normal session can."

test("a last used model no automation can run makes way for the one before it, and the form says so", async ({
  page,
}) => {
  await open(page, { records: [], storage: lastUsed(GEMINI, OPUS), before: () => ownKeys(page) })
  await button(page, "New automation").click()
  await task(page).fill("Review the branch")
  const vector = page.getByRole("checkbox", { name: /^vector \d/ })
  await vector.setChecked(true)
  const words = `Runs use Claude Opus 5, because Gemini 3 Pro can’t run here. ${withheld}`
  await expect(page.locator("#vxs-auto-model")).toHaveText(words)
  await expect(create(page)).toHaveAccessibleDescription(new RegExp(words))
  await vector.setChecked(false)
  await expect(page.locator("#vxs-auto-model")).toBeEmpty()
  await vector.setChecked(true)
  await create(page).click()
  await expect(page.getByText("Automation created", { exact: false })).toBeVisible()
  expect(await calls(page)).toEqual([
    ["create", expect.objectContaining({ model: { providerID: OPUS.providerID, id: OPUS.modelID } })],
  ])
})

test("without a model an automation can run, the form says why and Create makes nothing", async ({ page }) => {
  await open(page, { records: [], storage: lastUsed(GEMINI), before: () => ownKeys(page) })
  await button(page, "New automation").click()
  await task(page).fill("Review the branch")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  const words = `Gemini 3 Pro can’t run an automation. ${withheld} Choose another model in a session first.`
  await expect(page.locator("#vxs-auto-model")).toHaveText(words)
  await expect(create(page)).toHaveAttribute("aria-disabled", "true")
  await expect(create(page)).toHaveAttribute("title", words)
  await create(page).click({ force: true })
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-vxs-auto="form"]')).toBeVisible()
  expect(await calls(page)).toEqual([])
})

test("a run that continues a session takes that session's model, and one beside it that starts anew needs one", async ({
  page,
}) => {
  await open(page, { records: [], storage: lastUsed(GEMINI), before: () => ownKeys(page) })
  await button(page, "New automation").click()
  await task(page).fill("Review the branch")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  const note = page.locator("#vxs-auto-model")
  await expect(note).toHaveText(/^Gemini 3 Pro can’t run an automation\./)
  await page.getByRole("button", { name: /^Each run in vector: / }).click()
  await page.getByRole("menuitemradio", { name: /^Continue: Warn/ }).click()
  await expect(note).toBeEmpty()
  await expect(create(page)).not.toHaveAttribute("aria-disabled")
  const site = page.getByRole("checkbox", { name: /^vectordev\.ai \d/ })
  await site.setChecked(true)
  await expect(note).toHaveText(/^Gemini 3 Pro can’t run an automation\./)
  await expect(create(page)).toHaveAttribute("aria-disabled", "true")
  await site.setChecked(false)
  await create(page).click()
  await expect(page.getByText("Automation created", { exact: false })).toBeVisible()
  expect(await calls(page)).toEqual([
    [
      "create",
      expect.objectContaining({
        model: undefined,
        targets: [{ directory: expect.any(String), sessionId: "ses_warn" }],
      }),
    ],
  ])
})

const chatHeld = `“Warn on review model evidence” uses Gemini 3 Pro, which can’t run an automation. ${withheld} Send a message there with another model first.`

test("a session whose model no automation can run is not continued, and the form says why", async ({ page }) => {
  await open(page, {
    records: [],
    storage: lastUsed(OPUS),
    before: () => ownKeys(page),
    model: { ses_warn: GEMINI },
  })
  await button(page, "New automation").click()
  await task(page).fill("Review the branch")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  const note = page.locator("#vxs-auto-model")
  await expect(note).toBeEmpty()
  await page.getByRole("button", { name: /^Each run in vector: / }).click()
  await page.getByRole("menuitemradio", { name: /^Continue: Warn/ }).click()
  await expect(note).toHaveText(chatHeld)
  await expect(create(page)).toHaveAttribute("aria-disabled", "true")
  await expect(create(page)).toHaveAttribute("title", chatHeld)
  await create(page).click({ force: true })
  await expect(page.locator('[data-vxs-auto="form"]')).toBeVisible()
  expect(await calls(page)).toEqual([])
  await page.getByRole("button", { name: /^Each run in vector: / }).click()
  await page.getByRole("menuitemradio").first().click()
  await expect(note).toBeEmpty()
  await expect(create(page)).not.toHaveAttribute("aria-disabled")
})

test("a session with a model an automation can run is continued with it", async ({ page }) => {
  await open(page, {
    records: [],
    storage: lastUsed(GEMINI),
    before: () => ownKeys(page),
    model: { ses_warn: OPUS },
  })
  await button(page, "New automation").click()
  await task(page).fill("Review the branch")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  await page.getByRole("button", { name: /^Each run in vector: / }).click()
  await page.getByRole("menuitemradio", { name: /^Continue: Warn/ }).click()
  await expect(page.locator("#vxs-auto-model")).toBeEmpty()
  await create(page).click()
  await expect(page.getByText("Automation created", { exact: false })).toBeVisible()
  expect(await calls(page)).toEqual([
    ["create", expect.objectContaining({ targets: [{ directory: expect.any(String), sessionId: "ses_warn" }] })],
  ])
})

test("switch off: today's form names the model it takes, and makes nothing without one", async ({ page }) => {
  await open(page, { on: false, path: "home", records: [], storage: lastUsed(GEMINI), before: () => ownKeys(page) })
  await page.locator('[data-action="home-open-automations"]').click()
  const panel = page.locator("[data-vector-automations]")
  await button(panel, "New automation").first().click()
  await panel.locator("textarea").fill("Do the old thing")
  await panel.getByRole("checkbox").first().setChecked(true)
  await expect(panel.getByRole("status")).toHaveText(
    `Gemini 3 Pro can’t run an automation. ${withheld} Choose another model in a session first.`,
  )
  await expect(panel.getByRole("button", { name: "Create automation", exact: true })).toBeDisabled()
})

test("switch off: today's form does not continue a session whose model no automation can run", async ({ page }) => {
  await open(page, {
    on: false,
    path: "home",
    records: [],
    storage: lastUsed(OPUS),
    before: () => ownKeys(page),
    model: { ses_warn: GEMINI },
  })
  await page.locator('[data-action="home-open-automations"]').click()
  const panel = page.locator("[data-vector-automations]")
  await button(panel, "New automation").first().click()
  await panel.locator("textarea").fill("Do the old thing")
  await panel.getByRole("checkbox").first().setChecked(true)
  const make = panel.getByRole("button", { name: "Create automation", exact: true })
  await expect(make).toBeEnabled()
  await panel.locator("select", { hasText: "Warn on review model evidence" }).selectOption("ses_warn")
  await expect(panel.getByRole("status")).toHaveText(chatHeld)
  await expect(make).toBeDisabled()
})

test("while zero data retention refuses every run, the form and the waiting cards say so", async ({ page }) => {
  const state: { enabled?: boolean } = { enabled: true }
  const events: { send: (event: unknown) => Promise<unknown> }[] = []
  await open(page, {
    records: [morning, { ...nightly, status: "running" }, weekly, LATE],
    before: async () => {
      await retention(page, state)
      events.push(
        await installSseTransport<unknown>(page, {
          server: "http://127.0.0.1:4096",
          path: "/global/event",
          connected: true,
        }),
      )
    },
  })
  const next = "Zero data retention is on. Until it is off, runs are refused."
  await expect(card(page, "morning")).toContainText(next)
  // The one at work has begun, and the paused one has no next run. Run now on the late one would be refused.
  await expect(card(page, "late")).toContainText(next)
  await expect(page.getByText(next)).toHaveCount(2)
  await button(page, "New automation").click()
  const notice = page.locator('[data-vxs-auto="notice"][data-refused]')
  await expect(notice).toHaveText("Zero data retention is on. Until it is off, every run is refused before it starts.")
  // It can be written for later.
  await task(page).fill("Check the site")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  await expect(create(page)).not.toHaveAttribute("aria-disabled")
  await expect(create(page)).toHaveAccessibleDescription(/^Zero data retention is on\..* Every day at 9:00 AM/)

  // Turned off in Settings, which makes the engine read its settings again.
  state.enabled = false
  await events[0]!.send({ directory: "global", payload: { type: "global.disposed", properties: {} } })
  await expect(notice).toHaveCount(0)
  await expect(page.getByText(next)).toHaveCount(0)
  await create(page).click()
  await expect.poll(async () => (await calls(page)).length).toBe(1)
})

test("zero data retention that cannot be read counts as on", async ({ page }) => {
  await open(page, { records: [morning], before: () => retention(page, {}) })
  await expect(card(page, "morning")).toContainText(
    "Runs are refused while zero data retention is on, and Vector could not read it.",
  )
  await button(page, "New automation").click()
  await expect(page.locator('[data-vxs-auto="notice"][data-refused]')).toHaveText(
    "Vector could not read zero data retention. While it is on, every run is refused before it starts.",
  )
})

test("a picked session that is archived, or held to zero data retention, is let go and said", async ({ page }) => {
  const events: { send: (event: unknown) => Promise<unknown> }[] = []
  const setup = await open(page, {
    records: [],
    before: async () => {
      events.push(
        await installSseTransport<unknown>(page, {
          server: "http://127.0.0.1:4096",
          path: "/global/event",
          connected: true,
        }),
      )
    },
  })
  const session = setup.mock.sessions.find((item) => item.id === "ses_warn") as unknown as {
    directory: string
    time: { created: number; updated: number }
  }
  const send = (change: { archived?: number; metadata?: object }) =>
    events[0]!.send({
      directory: session.directory,
      payload: {
        type: "session.updated",
        properties: {
          info: { ...session, metadata: change.metadata, time: { ...session.time, archived: change.archived } },
        },
      },
    })
  const each = page.getByRole("button", { name: /^Each run in vector: / })
  const gone = "The session picked in vector is not available any more, so each run there starts a new one."
  await button(page, "New automation").click()
  await task(page).fill("Check the site")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  for (const change of [{ metadata: { "vector.zdr": { since: 1 } } }, { archived: Date.now() }]) {
    await send({})
    await each.click()
    await page.getByRole("menuitemradio", { name: /^Continue: Warn/ }).click()
    await expect(each).toHaveAccessibleName(/Continue: Warn/)
    await expect(summary(page)).not.toContainText(gone)
    await send(change)
    await expect(each).toHaveAccessibleName(/Start a new session each run/)
    await expect(summary(page)).toContainText(`${gone} Every day at 9:00 AM`)
    await each.click()
    await expect(page.getByRole("menuitemradio", { name: /^Continue: Warn/ })).toHaveCount(0)
    await page.keyboard.press("Escape")
  }
  // It is still said after a look elsewhere, for every repository, until the person chooses there again.
  await send({})
  await page.getByRole("checkbox", { name: /^vectordev\.ai \d/ }).setChecked(true)
  const site = page.getByRole("button", { name: /^Each run in vectordev\.ai: / })
  await each.click()
  await page.getByRole("menuitemradio", { name: /^Continue: Warn/ }).click()
  await site.click()
  await page
    .getByRole("menuitemradio", { name: /^Continue: / })
    .first()
    .click()
  await expect(site).toHaveAccessibleName(/Continue: /)
  await leave(page)
  const others = setup.mock.sessions.filter((item) => (item as { directory?: string }).directory === SITE)
  await send({ archived: Date.now() })
  for (const info of others)
    await events[0]!.send({
      directory: SITE,
      payload: {
        type: "session.updated",
        properties: { info: { ...info, time: { created: 1, updated: 2, archived: Date.now() } } },
      },
    })
  await back(page)
  const both = `${gone} ${gone.replace("vector", "vectordev.ai")} Every day at 9:00 AM`
  await expect(summary(page)).toContainText(both)
  await leave(page)
  await back(page)
  await expect(summary(page)).toContainText(both)
  await page.getByRole("checkbox", { name: /^vectordev\.ai \d/ }).setChecked(false)
  await expect(summary(page)).not.toContainText("picked in vectordev.ai")
  await expect(summary(page)).toContainText(gone)
  await create(page).click()
  await expect
    .poll(() => calls(page))
    .toEqual([["create", expect.objectContaining({ targets: [{ directory: VECTOR }] })]])
})

test("with another server open, runs and zero data retention are still this computer's", async ({ page }) => {
  // https: the app's security policy allows plain http to this computer only.
  const box = "https://build-box.test"
  const session = {
    ...{ id: "ses_box", slug: "ses_box", projectID: "proj_box", directory: VECTOR, title: "Sign the nightly build" },
    ...{ version: "dev", time: { created: 1, updated: 1 } },
  }
  const saved = JSON.parse(scenario().storage["vector.global.dat:server"]!) as object
  await open(page, {
    records: [morning],
    // The app starts with the other one open.
    storage: {
      "vector.global.dat:server": JSON.stringify({ ...saved, list: [box] }),
      "vector.settings.dat:defaultServerUrl": box,
    },
    before: async () => {
      await retention(page, { enabled: true })
      await page.route(`${box}/**`, (route) => {
        const path = new URL(route.request().url()).pathname
        const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" }
        if (path.endsWith("/event")) return route.fulfill({ contentType: "text/event-stream", body: "", headers })
        const answers: Record<string, unknown> = {
          "/global/health": { healthy: true, version: "2.0.0" },
          "/experimental/capabilities": { backgroundSubagents: false },
          "/session": [session],
          "/session/ses_box": session,
          ...Object.fromEntries(
            ["/session/status", "/global/config", "/config", "/provider/auth", "/mcp"].map((path) => [path, {}]),
          ),
          "/provider": { all: [], connected: [], default: {} },
        }
        return route.fulfill({ json: answers[path] ?? [], headers })
      })
    },
  })
  await expect(card(page, "morning")).toContainText("Zero data retention is on. Until it is off, runs are refused.")
  await button(card(page, "morning"), "Open run: Morning repo brief in vectordev.ai").click()
  await expect(page).toHaveURL(
    (url) => url.pathname === `/server/${base64Encode("http://127.0.0.1:4096")}/session/ses_site_1`,
  )
})

test("what the scheduler refuses is said, and nothing is lost", async ({ page }) => {
  await open(page)
  await button(page, "New automation").click()
  await task(page).fill("Keep me")
  await fail(page, "create", "The disk is full")
  await create(page).click()
  await expect(page.getByText("Could not create that automation")).toBeVisible()
  await expect(page.getByText("The disk is full")).toBeVisible()
  await expect(task(page)).toHaveValue("Keep me")
  await expect(create(page)).toHaveText("Create automation")

  await fail(page, "setPaused", "Not now")
  await button(page, "Pause Morning repo brief").focus()
  await page.keyboard.press("Enter")
  await expect(page.getByText("Could not pause that automation")).toBeVisible()
  await expect(card(page, "morning")).toContainText("next tomorrow at 8:00 AM")

  await fail(page, "list", "No answer")
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await expect(root(page).getByRole("alert")).toHaveText("Vector could not refresh automations: No answer")
  await expect(card(page, "morning")).toBeVisible()
})

test("a list that cannot be read is never called empty", async ({ page }) => {
  await open(page, {
    records: [],
    before: () => page.addInitScript(() => void ((window as unknown as Fake).schedulerFails.list = "No answer")),
  })
  await expect(root(page).getByRole("alert")).toHaveText("Vector could not refresh automations: No answer")
  await expect(page.getByText("Nothing scheduled")).toHaveCount(0)
})

test("a run cannot be resumed once it is over, and deleting one at work says that it stops", async ({ page }) => {
  await open(page, {
    records: [
      { ...nightly, status: "running" },
      {
        ...weekly,
        recurrence: { kind: "once", at: "2026-11-11T16:00:00.000Z" },
        // Paused while it was at work.
        status: "completed",
        paused: true,
      },
    ],
  })
  await expect(card(page, "weekly")).toContainText("Once on Nov 11, 4:00 PM · no further runs")
  await expect(button(page, "Resume Weekly review")).toHaveCount(0)
  // The one that is over is neither scheduled nor paused.
  await expect(root(page).locator("header")).toContainText("1 scheduled")
  await expect(root(page).locator("header")).not.toContainText("paused")
  await button(page, "Delete Nightly branch review").click()
  await expect(card(page, "nightly").getByRole("group", { name: "Confirm delete" })).toContainText(
    "The run at work now stops.",
  )
})

test("a form left open names and sends the next run from now, not from when it was filled in", async ({ page }) => {
  await open(page, { records: [] })
  await button(page, "New automation").click()
  await task(page).fill("Check the site")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  await page.getByLabel("Time", { exact: true }).fill("5:10 PM")
  await expect(summary(page)).toHaveText("Every day at 5:10 PM · first run Nov 11, 5:10 PM")
  // The line at the foot moves on by itself, and what is sent is right at any moment.
  await page.clock.setFixedTime(Date.parse("2026-11-11T17:30:00.000Z"))
  await expect(summary(page)).toHaveText("Every day at 5:10 PM · first run Nov 12, 5:10 PM", { timeout: 15_000 })
  await page.getByLabel("Time", { exact: true }).fill("6:10 PM")
  await expect(summary(page)).toHaveText("Every day at 6:10 PM · first run Nov 11, 6:10 PM")
  await page.clock.setFixedTime(Date.parse("2026-11-11T18:30:00.000Z"))
  await create(page).click()
  await expect(page.locator('[data-vxs-auto="pill"]')).toContainText("first run Nov 12, 6:10 PM")
  expect((await calls(page))[0]).toEqual(["create", expect.objectContaining({ runAt: "2026-11-12T18:10:00.000Z" })])

  await button(page, "New automation").click()
  await task(page).fill("Check it once")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  await button(repeat(page), "Once").click()
  await page.getByLabel("When").fill("today 7 pm")
  await expect(create(page)).not.toHaveAttribute("aria-disabled")
  await page.clock.setFixedTime(Date.parse("2026-11-11T21:30:00.000Z"))
  await create(page).click()
  await expect(summary(page)).toHaveText("That time has already passed. Pick a moment in the future.")
  expect(await calls(page)).toHaveLength(1)
})

test("a repository whose folder is gone is not the one an automation starts in", async ({ page }) => {
  await open(page, { path: "session" })
  // The desktop's own look at a folder. The repository is there at first, and is deleted while Vector is open.
  const there = (value: boolean) =>
    page.evaluate((value) => {
      const api = (window as unknown as { api: { pathExists?: (path: string) => Promise<boolean> } }).api
      api.pathExists = async () => value
      window.dispatchEvent(new Event("focus"))
    }, value)
  const ticked = root(page).getByRole("checkbox", { checked: true })
  await there(true)
  await row(page).click()
  await button(page, "New automation").click()
  await expect(ticked).toHaveCount(1)
  await button(root(page), "Cancel").click()

  await there(false)
  await button(page, "New automation").click()
  await expect(task(page)).toBeFocused()
  await expect(ticked).toHaveCount(0)
  await button(root(page), "Cancel").click()

  // Put back from the bin.
  await there(true)
  await button(page, "New automation").click()
  await expect(ticked).toHaveCount(1)
})

test("a session or a repository that changes leaves an open menu where it was", async ({ page }) => {
  const events: { send: (event: unknown) => Promise<unknown> }[] = []
  const setup = await open(page, {
    records: [],
    before: async () => {
      events.push(
        await installSseTransport<unknown>(page, {
          server: "http://127.0.0.1:4096",
          path: "/global/event",
          connected: true,
        }),
      )
    },
  })
  const session = setup.mock.sessions.find((item) => item.id === "ses_warn") as unknown as {
    directory: string
    title: string
    time: { created: number; updated: number }
  }
  const send = async (title: string) => {
    await events[0]!.send({
      directory: session.directory,
      payload: {
        type: "session.updated",
        properties: { info: { ...session, title, time: { ...session.time, updated: session.time.updated + 5000 } } },
      },
    })
  }
  await button(page, "New automation").click()
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  await button(page, "Each run in vector: Start a new session each run").focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitemradio", { name: "Start a new session each run" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(page.getByRole("menuitemradio", { name: /^Continue: Warn/ })).toBeFocused()
  await send("Warn, renamed")
  // The new title is there, on the row that still has the focus.
  await expect(page.getByRole("menuitemradio", { name: "Continue: Warn, renamed" })).toBeFocused()
  const project = (setup.mock.project as { time?: object }) ?? {}
  await events[0]!.send({
    directory: "global",
    payload: { type: "project.updated", properties: { ...project, time: { ...project.time, updated: 1 } } },
  })
  await send("Warn, renamed again")
  await expect(page.getByRole("menuitemradio", { name: "Continue: Warn, renamed again" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(button(page, "Each run in vector: Continue: Warn, renamed again")).toBeFocused()
})

test("the form's two buttons stay side by side at every width", async ({ page }) => {
  await open(page)
  await button(page, "New automation").click()
  for (const width of [440, 485, 530, 580, 640, 700]) {
    await page.setViewportSize({ width: 383 + width, height: 900 })
    const cancel = await button(root(page), "Cancel").boundingBox()
    const made = await create(page).boundingBox()
    expect(Math.abs(cancel!.y - made!.y), `stage of ${width}`).toBeLessThan(2)
  }
})

// No page holds the way to it back any more: each one shows itself what is still on its way.
test("Close waits for no engine: not for the session's chat, nor for one that answers nothing", async ({ page }) => {
  // Automations opened before the session's chat has arrived.
  const chat = Promise.withResolvers<void>()
  await open(page, {
    path: "session",
    before: () =>
      page.route(/127\.0\.0\.1:4096\/session\/ses_warn\/message/, async (route) => {
        await chat.promise
        await route.fallback()
      }),
  })
  const from = page.url()
  await row(page).click()
  await expect(root(page)).toBeVisible()
  await button(page, "Close automations").click()
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(from)
  chat.resolve()

  await row(page).click()
  await expect(root(page)).toBeVisible()
  const engine = Promise.withResolvers<void>()
  await page.route(/127\.0\.0\.1:4096/, async (route) => {
    await engine.promise
    await route.fallback()
  })
  await button(page, "Close automations").click()
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(from)
  engine.resolve()
})

test("the page opened last is the one that Close goes back to, also over a chat that has not arrived", async ({
  page,
}) => {
  const chat = Promise.withResolvers<void>()
  await open(page, {
    path: "session",
    before: () =>
      page.route(/127\.0\.0\.1:4096\/session\/ses_warn\/message/, async (route) => {
        await chat.promise
        await route.fallback()
      }),
  })
  await row(page).click()
  await button(page, "Close automations").click()
  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^New session/ })
    .click()
  await expect(page).toHaveURL(/draftId=/)
  const draft = page.url()
  await row(page).click()
  await button(page, "Close automations").click()
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(draft)
  chat.resolve()
})

test("a session opened from the sidebar takes the window at once, on an engine that answers nothing", async ({
  page,
}) => {
  await open(page, { path: "session" })
  await row(page).click()
  await button(page, "New automation").click()
  await expect(task(page)).toBeFocused()
  const engine = Promise.withResolvers<void>()
  await page.route(/127\.0\.0\.1:4096/, async (route) => {
    await engine.promise
    await route.fallback()
  })
  await page
    .locator('[data-vxs-part="tree-host"] [data-component="vxs-tree-row"]')
    .filter({ hasText: "Shorten Windows installer progress copy" })
    .click()
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(/ses_installer/)
  engine.resolve()
})

test("with the sidebar hidden the header keeps clear of the frame's buttons and shows what is live", async ({
  page,
}) => {
  await open(page, { storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "hidden", width: 383, collapsed: "hidden" }) } })
  const chrome = await page.locator('[data-vxs-part="hidden-chrome"]').boundingBox()
  const title = await page.getByRole("heading", { level: 1, name: "Automations" }).boundingBox()
  expect(chrome!.width).toBeGreaterThan(80)
  expect(title!.x).toBeGreaterThan(chrome!.x + chrome!.width)
  await root(page)
    .getByRole("button", { name: /^Live: / })
    .click()
  await expect(page.getByRole("dialog").getByText("Fix Codium P8 CI")).toBeVisible()
  // Escape closes the popover first and the screen after it.
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(root(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(root(page)).toHaveCount(0)
})

test("a finished run shows without a click, and a focused button stays focused", async ({ page }) => {
  await open(page, { records: [{ ...morning, results: [], missedRuns: 0 }] })
  await expect(card(page, "morning").getByRole("listitem").first()).toContainText("not run yet")
  await button(page, "Pause Morning repo brief").focus()
  await set(page, [morning])
  await expect(card(page, "morning").getByRole("listitem").first()).toContainText("completed")
  await expect(button(page, "Pause Morning repo brief")).toBeFocused()
})

test("without a scheduler the screen says so and offers nothing that would do nothing", async ({ page }) => {
  await open(page, {
    before: () => page.addInitScript(() => void delete (window as unknown as Fake).api),
  })
  await expect(root(page)).toContainText("Automations run from the Vector desktop app")
  await expect(button(page, "New automation")).toHaveCount(0)
  await expect(page.locator('[data-vxs-auto="suggestions"]')).toHaveCount(0)
  await expect(page.getByText("Your automations")).toHaveCount(0)
  await expect(row(page)).toHaveText("Automations")
})

/** A repository whose GitHub Actions can take a schedule. Nothing is sent to GitHub: the calls are noted. */
const github = (page: Page) =>
  page.addInitScript(() => {
    const self = window as unknown as Fake
    self.githubCalls = []
    self.api!.githubAgents = {
      status: async () => ({
        repo: "owner/one",
        repositoryId: "17",
        authorityId: "authority",
        defaultBranch: "main",
        publicRepository: true,
        signedIn: true,
        canDispatch: true,
        workflow: "current",
        options: { mode: "own-key", keys: [], autoReview: false, version: "1.99.113", schedules: [] },
        listed: { agents: false },
        bound: "yours",
      }),
      schedules: async (input: unknown) => {
        self.githubCalls!.push(input)
        await (window as unknown as { githubHeld?: Promise<void> }).githubHeld
        return { url: "https://example.invalid/pull/1" }
      },
    }
  })

test("the tick for GitHub Actions is there again, and one that was being sent is not sent twice unseen", async ({
  page,
}) => {
  await open(page, { records: [], before: () => github(page) })
  const actions = page.getByRole("checkbox", { name: /^Run in GitHub Actions when this computer is off/ })
  const unsure = "The pull request for GitHub Actions may be open already: check on GitHub before you create another."
  await button(page, "New automation").click()
  await task(page).fill("Check the site")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  await actions.check()
  await leave(page)
  await back(page)
  await expect(actions).toBeChecked()
  await expect(summary(page)).toHaveText("Every day at 9:00 AM · first run Nov 12, 9:00 AM")

  await page.evaluate(() => {
    ;(window as unknown as { githubHeld: Promise<void> }).githubHeld = new Promise(() => {})
  })
  await create(page).click()
  await expect.poll(() => page.evaluate(() => (window as unknown as Fake).githubCalls!.length)).toBe(1)
  await leave(page)
  await back(page)
  await expect(summary(page)).toContainText(unsure)
  await expect(actions).toBeChecked()
  await expect(create(page)).toHaveAccessibleDescription(new RegExp(unsure))

  // So does one whose answer was no clear one.
  await page.evaluate(() => {
    const self = window as unknown as Fake & { githubHeld?: Promise<void> }
    self.githubHeld = Promise.reject(new Error("No answer"))
    self.githubHeld.catch(() => {})
  })
  await page.getByLabel("Name (optional)").fill("Site check")
  await create(page).click()
  await expect(page.getByText("The schedule result may be uncertain.", { exact: false })).toBeVisible()
  await leave(page)
  await back(page)
  await expect(summary(page)).toContainText(unsure)
  // Once a pull request is there, its link says it all.
  await page.evaluate(() => void delete (window as unknown as { githubHeld?: Promise<void> }).githubHeld)
  await expect(actions).toBeChecked()
  await create(page).click()
  await expect(page.getByRole("link", { name: "Open schedule update pull request" })).toBeVisible()
  await expect(summary(page)).not.toContainText(unsure)
  await button(page.locator('[data-vxs-auto="form"]'), "Cancel").click()

  // GitHub Actions cannot take it any more: the form says that the tick is gone.
  await button(page, "New automation").click()
  await task(page).fill("Check the site")
  await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
  await actions.check()
  await leave(page)
  await page.evaluate(() => {
    const api = (window as unknown as Fake).api!.githubAgents as { status: () => Promise<unknown> }
    api.status = async () => undefined
  })
  await back(page)
  await expect(summary(page)).toContainText("Run in GitHub Actions is not ticked now.")
  await expect(actions).toHaveCount(0)
  // Choosing again settles it.
  await button(repeat(page), "Weekdays").click()
  await expect(summary(page)).not.toContainText("is not ticked now")
})

test("a schedule in GitHub Actions opens a pull request and creates nothing on this computer", async ({ page }) => {
  await open(page, {
    records: [],
    before: () => github(page),
  })
  await button(page, "New automation").click()
  await task(page).fill("Check the site")
  const actions = page.getByRole("checkbox", { name: /^Run in GitHub Actions when this computer is off/ })
  if (!(await page.getByRole("checkbox", { name: /^vector \d/ }).isChecked()))
    await page.getByRole("checkbox", { name: /^vector \d/ }).check()
  await expect(create(page)).toHaveText("Create automation")
  await actions.check()
  await expect(page.getByText("This repository is public: its Actions logs are public.")).toBeVisible()
  await create(page).click()
  await expect(page.getByRole("link", { name: "Open schedule update pull request" })).toHaveAttribute(
    "href",
    "https://example.invalid/pull/1",
  )
  await expect(create(page)).toHaveAttribute("aria-disabled", "true")
  await create(page).click({ force: true })
  // A day later the first run is another one, the schedule is not: the link stays, and there is no second pull request.
  await page.clock.setFixedTime(Date.parse("2026-11-12T17:00:00.000Z"))
  await create(page).click({ force: true })
  await expect(summary(page)).toHaveText("Every day at 9:00 AM · first run Nov 13, 9:00 AM")
  await expect(page.getByRole("link", { name: "Open schedule update pull request" })).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as Fake).githubCalls!.length)).toBe(1)
  expect(await calls(page)).toEqual([])
})

for (const width of [228, 383, 460])
  test(`beside a sidebar of ${width} px nothing is cut off or out of reach`, async ({ page }) => {
    await open(page, {
      records: [nightly, morning, weekly],
      storage: { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width }) },
    })
    await page.setViewportSize({ width: 800, height: 700 })
    await button(page, "New automation").click()
    await button(repeat(page), "Weekly").click()
    await page.getByRole("checkbox", { name: /^vector \d/ }).setChecked(true)
    expect(
      await root(page).evaluate((element) => {
        const edge = element.getBoundingClientRect()
        return [...element.querySelectorAll("button, input, textarea, h1, h2, h4, p, [data-slot='name']")]
          .filter((item) => {
            const box = item.getBoundingClientRect()
            // A title squeezed to nothing is as lost as one that is cut off.
            if (item.matches("h1, h2, h4") && box.width < 40) return true
            if (item.matches("[data-slot='name']") && item.scrollWidth > item.clientWidth) return true
            return box.width > 0 && (box.left < edge.left || box.right > edge.right)
          })
          .map((item) => item.outerHTML.slice(0, 120))
      }),
    ).toEqual([])
    const scroll = page.locator('[data-vxs-auto="scroll"]')
    expect(await scroll.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
  })

test("switch off: today's screen still opens from Home, creates, pauses and deletes", async ({ page }) => {
  await open(page, { on: false, path: "home", records: [weekly] })
  await page.locator('[data-action="home-open-automations"]').click()
  const panel = page.locator("[data-vector-automations]")
  await expect(panel).toBeVisible()
  await expect(root(page)).toHaveCount(0)
  await button(panel, "New automation").first().click()
  await panel.locator("textarea").fill("Do the old thing")
  await panel.getByRole("checkbox").first().check()
  await panel.getByRole("button", { name: "Create automation", exact: true }).click()
  await expect(panel.getByText("Do the old thing").first()).toBeVisible()
  await button(panel, "Resume").first().click({ force: true })
  await button(panel, "Delete").first().click({ force: true })
  await expect.poll(async () => (await calls(page)).map((call) => call[0])).toEqual(["create", "setPaused", "remove"])
})
