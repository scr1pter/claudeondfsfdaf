// The Memory page (U29A) over a small engine that keeps what the page changes (signature-scenarios/brain.ts).
// Backups go through a fake bridge in the page; nothing leaves this machine.
// Run: bunx playwright test e2e/signature/brain.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import type { VaultPlatform } from "../../src/context/platform"
import { installScenario, NOW } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/brain"
import { FREE } from "../tools/signature-scenarios/models"
import { settingsSample } from "../tools/signature-scenarios/settings"
import { openSettings } from "../utils/app"
import { agentWorkspace, isolated, setWorkspaces, workspaceRoute } from "./agent-workspace"
import { seedSignature } from "./flag"
import { typeBehind } from "./type-behind"

type Input = NonNullable<Parameters<typeof scenario>[0]> & {
  tab?: string
  provider?: object
  on?: boolean
  route?: string
}

async function open(page: Page, input: Input = {}) {
  const sample = settingsSample("more")
  const { tab, provider, on = true, route, ...options } = input
  const setup = scenario({ settings: "memory", board: "more", ...sample.scenarioOptions, ...options })
  if (provider) setup.mock.provider = provider
  await page.setViewportSize({ width: 1520, height: 900 })
  // The sample's ages are counted from its own clock.
  await page.clock.setFixedTime(new Date(NOW))
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on, storage: { ...setup.storage, ...sample.storage } })
  await page.goto(route ?? setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (!on) return
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(brain(page)).toBeVisible()
  if (tab) await page.getByRole("tab", { name: tab }).first().click()
}

const brain = (page: Page) => page.locator("[data-vxs-brain]")
const says = (page: Page, text: string | RegExp) =>
  expect(brain(page).locator('[data-brain="status"]')).toContainText(text)
/** An open document says it in its own place, under its views. */
const saysHere = (page: Page, text: string) => expect(brain(page).locator('[data-brain="said"]')).toContainText(text)
const entry = (page: Page, text: string) => brain(page).getByRole("article", { name: text })

/** The tag of what has the focus: BODY when nothing has it. */
const focused = (page: Page) => page.evaluate(() => document.activeElement?.tagName)

/** Presses a switch where it is drawn: the drawing lies over the box that is the switch. */
async function flip(page: Page, control: Locator) {
  await control.scrollIntoViewIfNeeded()
  const box = (await page.locator(`#${await control.getAttribute("name")}-control`).boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/** Asks the engine as another window, a session or the command line would, then comes back to this window. */
async function elsewhere(page: Page, method: "POST" | "DELETE", path: string, body?: object) {
  await page.evaluate(
    (input) =>
      fetch(`http://127.0.0.1:4096${input.path}`, {
        method: input.method,
        headers: { "content-type": "application/json" },
        body: input.body && JSON.stringify(input.body),
      }),
    { method, path, body },
  )
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
}

/** The bodies of what the page sends to one engine route, as it sends them. */
function sends(page: Page, path: RegExp) {
  const sent: { method: string; path: string; body: Record<string, unknown> }[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (request.method() === "GET" || request.method() === "OPTIONS" || !path.test(url.pathname)) return
    const json = /json/.test(request.headers()["content-type"] ?? "")
    sent.push({ method: request.method(), path: url.pathname, body: json ? (request.postDataJSON() ?? {}) : {} })
  })
  return sent
}

test("opened from an agent's own workspace, it is about that workspace's folder, and waits until that is known", async ({
  page,
}) => {
  const asked = new Set<string>()
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (request.method() === "OPTIONS" || !url.pathname.startsWith("/memory")) return
    const header = decodeURIComponent(request.headers()["x-vector-directory"] ?? "")
    asked.add(url.searchParams.get("directory") ?? header)
  })
  await agentWorkspace(page, "hold")
  await open(page, { route: workspaceRoute })
  await page.waitForTimeout(500)
  expect([...asked]).toEqual([])
  await setWorkspaces(page, "answer")
  await expect(brain(page).getByRole("article").first()).toBeVisible()
  await page.getByRole("tab", { name: "Insights" }).first().click()
  await page.getByRole("tab", { name: "Documents" }).first().click()
  await expect.poll(() => asked.size).toBe(1)
  expect([...asked]).toEqual([isolated])
})

test("tabs: arrow keys move and select, and the counts say what waits", async ({ page }) => {
  await open(page)
  const memory = page.getByRole("tab", { name: /^Memory/ })
  await expect(memory).toHaveAttribute("aria-selected", "true")
  await expect(memory).toContainText("2")
  await memory.focus()
  await page.keyboard.press("ArrowRight")
  await expect(page.getByRole("tab", { name: /^Skills/ })).toBeFocused()
  await expect(brain(page)).toHaveAttribute("data-tab", "skills")
  await page.keyboard.press("End")
  await expect(brain(page)).toHaveAttribute("data-tab", "backup")
  await page.keyboard.press("ArrowRight")
  await expect(memory).toBeFocused()
})

test("memory: approve, reject, remember, search and forget", async ({ page }) => {
  await open(page)
  const typecheck = entry(page, "Run bun typecheck from the package folder, not the root")
  await expect(typecheck).toContainText("From what you typed · 2d")
  await typecheck.getByRole("button", { name: "Approve" }).click()
  await says(page, "Approved. Vector will use it.")
  // The row left with the focus in it, so the next one that waits has it.
  await expect(entry(page, "Windows tests need --timeout 30000").getByRole("button").first()).toBeFocused()
  await entry(page, "Windows tests need --timeout 30000").getByRole("button", { name: "Reject" }).click()
  await says(page, "Rejected and forgotten.")
  await expect(entry(page, "Windows tests need --timeout 30000")).toHaveCount(0)

  const field = brain(page).getByRole("textbox", { name: "New memory" })
  await field.fill("Write release notes in the past tense")
  await field.press("Enter")
  await expect(field).toHaveValue("")
  const added = entry(page, "Write release notes in the past tense")
  await expect(added).toContainText("Added by you")

  // What the engine refuses stays in the box, with its reason.
  await field.fill("the secret is hidden")
  await field.press("Enter")
  await expect(brain(page).getByRole("alert").filter({ hasText: "looks like a secret" })).toBeVisible()
  await expect(field).toHaveValue("the secret is hidden")

  await brain(page).getByRole("searchbox", { name: "Search memory" }).fill("past tense")
  await expect(entry(page, "Release notes live in docs/vector/release/")).toHaveCount(0)
  await added.hover()
  await added.getByRole("button", { name: "More actions for this entry" }).click()
  await page.getByRole("menuitem", { name: "Forget…" }).click()
  await expect(added.getByRole("button", { name: "Cancel" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(added.getByRole("button", { name: "Cancel" })).toHaveCount(0)
  await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
  await added.getByRole("button", { name: "More actions for this entry" }).click()
  await page.getByRole("menuitem", { name: "Forget…" }).click()
  await added.getByRole("button", { name: "Forget", exact: true }).click()
  await expect(brain(page).getByText("Nothing in memory matches.")).toBeVisible()
})

test("memory: an entry that waits says where it came from, and can be forgotten", async ({ page }) => {
  await open(page)
  const removed = sends(page, /^\/memory\/m5t3n9w2c6$/)
  const row = entry(page, "Windows tests need --timeout 30000")
  await row.hover()
  await row.getByRole("button", { name: "More actions for this entry" }).click()
  await page.getByRole("menuitem", { name: "Where it came from" }).click()
  await expect(row.getByRole("group", { name: "Where it came from" })).toContainText("Not used yet")
  await row.getByRole("button", { name: "Close" }).click()
  await row.getByRole("button", { name: "More actions for this entry" }).click()
  await page.getByRole("menuitem", { name: "Forget…" }).click()
  expect(removed).toEqual([])
  await row.getByRole("button", { name: "Forget", exact: true }).dblclick()
  await expect(row).toHaveCount(0)
  await says(page, "Forgotten.")
  // The second click of the pair sent nothing.
  expect(removed.map((item) => item.method)).toEqual(["DELETE"])
})

test("memory: erasing what a session taught ends the question, though the entry stays", async ({ page }) => {
  await open(page)
  const erased = sends(page, /^\/memory\/sessions/)
  await brain(page).getByText("Your memory", { exact: true }).click()
  const row = entry(page, "Keep answers short, with the result first")
  await row.hover()
  await row.getByRole("button", { name: "More actions for this entry" }).click()
  await page.getByRole("menuitem", { name: "Where it came from" }).click()
  await expect(row).toContainText("just tell me the result first")
  await row.getByRole("button", { name: /…$/ }).click()
  expect(erased).toEqual([])
  await row.getByRole("button", { name: "Erase", exact: true }).click()
  await expect.poll(() => erased.length).toBe(1)
  await expect(row.getByRole("button", { name: "Erase", exact: true })).toHaveCount(0)
  await expect(row).toBeVisible()
})

test("memory: another scope that cannot be read says so, never that nothing is there", async ({ page }) => {
  await open(page)
  await expect(entry(page, "Keep the Changes panel layout as it is")).toBeVisible()
  const failing = { on: true }
  await page.route(
    (url) => url.pathname === "/memory" && url.searchParams.get("scope") === "personal",
    (route) => (failing.on ? route.fulfill({ status: 500, json: {} }) : route.fallback()),
  )
  await brain(page).getByText("Your memory", { exact: true }).click()
  const alert = brain(page).getByRole("alert").filter({ hasText: "could not read this" })
  await expect(alert).toBeVisible()
  await expect(brain(page).getByText(/Nothing remembered/)).toHaveCount(0)
  await expect(entry(page, "Keep the Changes panel layout as it is")).toHaveCount(0)
  failing.on = false
  await alert.getByRole("button", { name: "Try again" }).click()
  await expect(entry(page, "Keep answers short, with the result first")).toBeVisible()
  await expect(alert).toHaveCount(0)
})

test("memory: back in the window, what changed elsewhere is read again and an unfinished edit stays", async ({
  page,
}) => {
  await open(page)
  const editing = entry(page, "Run the app typecheck before asking for a review")
  await editing.hover()
  await editing.getByRole("button", { name: "More actions for this entry" }).click()
  await page.getByRole("menuitem", { name: "Edit" }).click()
  const box = editing.getByRole("textbox")
  await box.fill("Run the app typecheck before asking for a review, and")

  await expect(entry(page, "Release notes live in docs/vector/release/")).toBeVisible()
  await elsewhere(page, "DELETE", "/memory/m1p6s8b3y5")
  await expect(entry(page, "Release notes live in docs/vector/release/")).toHaveCount(0)
  await expect(box).toHaveValue("Run the app typecheck before asking for a review, and")
})

test("memory: newer entries do not push out a row that is being edited", async ({ page }) => {
  await open(page)
  const editing = entry(page, "Run the app typecheck before asking for a review")
  await editing.hover()
  await editing.getByRole("button", { name: "More actions for this entry" }).click()
  await page.getByRole("menuitem", { name: "Edit" }).click()
  const box = editing.getByRole("textbox")
  await box.fill("Run the app typecheck before asking for a review, and")

  // Three show before "Show more", and this row was one of them.
  await elsewhere(page, "POST", "/memory", { kind: "lesson", text: "Learned meanwhile, first", scope: "repository" })
  await elsewhere(page, "POST", "/memory", { kind: "lesson", text: "Learned meanwhile, second", scope: "repository" })
  await expect(entry(page, "Learned meanwhile, second")).toBeVisible()
  // The key keeps words that were changed; Cancel is what drops them.
  await box.press("Escape")
  await expect(box).toHaveValue("Run the app typecheck before asking for a review, and")
  await editing.getByRole("button", { name: "Cancel" }).click()
  await expect(editing).toHaveCount(0)
})

test("memory: rows found for other words do not stay under a search that cannot be read", async ({ page }) => {
  await open(page)
  const box = brain(page).getByRole("searchbox", { name: "Search memory" })
  await box.fill("typecheck")
  await expect(entry(page, "Release notes live in docs/vector/release/")).toHaveCount(0)
  await expect(entry(page, "Run the app typecheck before asking for a review")).toBeVisible()
  const failing = { on: true }
  await page.route(
    (url) => url.pathname === "/memory" && url.searchParams.has("query"),
    (route) => (failing.on ? route.abort() : route.fallback()),
  )
  await box.fill("release")
  const alert = brain(page).getByRole("alert").filter({ hasText: "cannot reach its server" })
  await expect(alert).toBeVisible()
  await expect(entry(page, "Run the app typecheck before asking for a review")).toHaveCount(0)
  await expect(brain(page).getByText("Nothing in memory matches.")).toHaveCount(0)
  failing.on = false
  await alert.getByRole("button", { name: "Try again" }).click()
  await expect(entry(page, "Release notes live in docs/vector/release/")).toBeVisible()
})

test("memory: an entry's words are text, never markup", async ({ page }) => {
  await open(page)
  const field = brain(page).getByRole("textbox", { name: "New memory" })
  await field.fill('<img src=x onerror="window.__ran = true"> stays text')
  await field.press("Enter")
  await expect(brain(page).getByText('<img src=x onerror="window.__ran = true"> stays text')).toBeVisible()
  expect(await page.evaluate(() => "__ran" in window)).toBe(false)
})

test("memory: use in reviews asks before it changes", async ({ page }) => {
  await open(page)
  const control = brain(page).getByRole("switch", { name: "Use in reviews" })
  await expect(control).toBeEnabled()
  await expect(control).not.toBeChecked()
  await control.press("Space")
  await expect(brain(page).getByText(/will use the approved entries below/)).toBeVisible()
  await expect(control).not.toBeChecked()
  await brain(page).getByRole("button", { name: "Use them", exact: true }).click()
  await expect(control).toBeChecked()
})

test("memory: without the staged review settings there is no switch for them, and Search does not lead to one", async ({
  page,
}) => {
  await open(page, { reviews: false })
  await expect(entry(page, "Release notes live in docs/vector/release/")).toBeVisible()
  await expect(brain(page).getByRole("textbox", { name: "New memory" })).toBeVisible()
  await expect(brain(page).getByText("Review memory for this repository")).toHaveCount(0)
  await expect(brain(page).getByRole("switch", { name: "Use in reviews" })).toHaveCount(0)
  await page.keyboard.press("Meta+k")
  await page.getByRole("dialog", { name: "Search" }).getByRole("combobox").fill("vectorscope")
  const found = page.getByRole("dialog", { name: "Search" }).getByRole("option")
  await expect(found.first()).toBeVisible()
  // The jobs of Default models and Vector Local name Vectorscope for everyone.
  await expect(found.filter({ hasText: "Default models" }).first()).toBeVisible()
  await expect(found.filter({ hasText: /Review memory|Settings › (Memory|Agents$|Vectorscope)/ })).toHaveCount(0)
})

test("memory: a file you import waits for your review, and a backup of it can be exported", async ({ page }) => {
  await open(page)
  await brain(page)
    .getByLabel("Import memory from a file")
    .setInputFiles({
      name: "memory.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("- Imported from a sample file"),
    })
  const imported = entry(page, "Imported from a sample file")
  await expect(brain(page).locator('[data-filter="review"]')).toHaveAttribute("aria-pressed", "true")
  await expect(imported.getByRole("button", { name: "Approve" })).toBeVisible()
  await brain(page)
    .getByRole("button", { name: /^Approve all/ })
    .click()
  await expect(brain(page).getByText("Vector uses them now.")).toBeVisible()
  await expect(imported).toHaveCount(0)
  await brain(page).locator('[data-filter="active"]').click()
  await expect(imported).toBeVisible()
  const download = page.waitForEvent("download")
  await brain(page).getByRole("button", { name: "Export as JSON" }).click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/\.json$/)
  const text = await new Response(
    new ReadableStream({
      async start(controller) {
        for await (const chunk of await file.createReadStream()) controller.enqueue(chunk)
        controller.close()
      },
    }),
  ).text()
  expect(text).toContain("Imported from a sample file")
})

/** The documents the page asks a preview for. */
function estimates(page: Page) {
  const asked: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (request.method() === "GET" && url.pathname.endsWith("/distill")) asked.push(url.pathname)
  })
  return asked
}

test("skills: approve a draft, and the row takes its place in use", async ({ page }) => {
  await open(page, { tab: "Skills" })
  await brain(page).getByRole("button", { name: "Approve", exact: true }).click()
  await says(page, /Approved/)
  await expect(page.getByRole("tab", { name: /^Skills/ })).not.toContainText("1")
  await expect(brain(page).getByText("No skill waits for your review.")).toBeVisible()
  const row = brain(page).getByRole("article", { name: "learned-typecheck-app", exact: true })
  await expect(row).toContainText("v1")
  await expect(row).toContainText("not loaded yet")
})

test("skills: what one holds and how it went can be read without changing it", async ({ page }) => {
  await open(page, { tab: "Skills" })
  const row = brain(page).getByRole("article", { name: "learned-lockfile-install", exact: true })
  await row.hover()
  await row.getByRole("button", { name: /^More actions/ }).click()
  await page.getByRole("menuitem", { name: "Steps and commands" }).click()
  await expect(row).toContainText("4 failed · 1 check not run")
  await expect(row).toContainText("Commands it runs: bun install, bun test --timeout 30000")
  await expect(row.getByRole("button", { name: "Close" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(row.getByRole("button", { name: "Close" })).toHaveCount(0)
  await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
})

test("skills: the menus in the rows open, choose and give the focus back", async ({ page }) => {
  const sent = sends(page, /\/memory\/settings$/)
  await open(page, { tab: "Skills" })
  const learning = brain(page).getByRole("button", { name: /^How Vector learns skills/ })
  await learning.click()
  await page.getByRole("menuitemradio", { name: "Off" }).click()
  await expect(learning).toHaveAccessibleName("How Vector learns skills, Off")
  await expect(learning).toBeFocused()
  await learning.press("Enter")
  await expect(page.getByRole("menu")).toBeVisible()
  await page.keyboard.press("Home")
  await page.keyboard.press("Enter")
  await expect(learning).toHaveAccessibleName("How Vector learns skills, Review first")
  await expect(learning).toBeFocused()
  // The row shows the choice at once, the request follows.
  await expect.poll(() => sent.map((item) => item.body)).toEqual([{ skills: "off" }, { skills: "review" }])
})

test("memory: what Vector may learn is saved, with the mouse and with the keyboard", async ({ page }) => {
  const sent = sends(page, /\/memory\/settings$/)
  await open(page)
  const learn = brain(page).getByRole("switch", { name: "Let Vector learn as it works" })
  await flip(page, learn)
  await expect(learn).not.toBeChecked()
  await learn.press("Space")
  await expect(learn).toBeChecked()
  await brain(page).getByRole("button", { name: "Your memory", exact: true }).click()
  const formats = brain(page).getByRole("switch", { name: "Formats" })
  await flip(page, formats)
  await expect(formats).not.toBeChecked()
  const helper = brain(page).getByRole("button", { name: /^When a model may help Vector learn/ })
  await helper.press("Enter")
  await page.getByRole("menuitemradio").last().press("Enter")
  await expect(helper).toBeFocused()
  await expect
    .poll(() => sent.map((item) => Object.keys(item.body)[0]))
    .toEqual(["learning", "learning", "facets", "modelLearner"])
})

test("workflow insights: the mode and the reset are saved", async ({ page }) => {
  await open(page, { tab: "Workflow insights" })
  await expect(brain(page).getByRole("table")).toContainText("Balanced · solo · Codium Auto")
  // What the tooltips say is there for a screen reader too.
  await expect(brain(page).getByRole("cell", { name: /9 of 12/ })).toHaveCount(1)
  const saved = sends(page, /^\/memory\/settings$/)
  await brain(page).getByText("Off", { exact: true }).click()
  await expect.poll(() => saved.map((item) => item.body)).toEqual([{ workflow: "off" }])
  await says(page, "Vector records no workflow insights.")
  await expect(brain(page).getByRole("switch", { name: "Explore cheaper settings" })).toBeDisabled()
  await brain(page).getByRole("button", { name: "Reset", exact: true }).click()
  await brain(page).locator('[data-brain="confirm"]').getByRole("button", { name: "Reset", exact: true }).click()
  await expect(brain(page).getByRole("table")).not.toContainText("Balanced")
})

test("documents: open one, edit a record, keep the suggestions, go back", async ({ page }) => {
  await open(page, { tab: "Documents" })
  await brain(page).getByRole("button", { name: "Review 6" }).click()
  const record = brain(page).locator('[data-record="r3n8w5t2h6v9a"]')
  await record.getByRole("button", { name: "Edit" }).click()
  const box = record.getByRole("textbox", { name: "Edit record" })
  await expect(box).toBeFocused()
  // Escape closes the box, and Settings stays. Words that were changed are given up by Cancel only.
  await box.press("Escape")
  await expect(box).toHaveCount(0)
  await record.getByRole("button", { name: "Edit" }).click()
  await box.fill("Brain helpers have their own share.")
  await box.press("Escape")
  await expect(box).toHaveValue("Brain helpers have their own share.")
  await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
  await record.getByRole("button", { name: "Save" }).click()
  await expect(record).toContainText("Brain helpers have their own share.")
  // A typed path is kept too, also from the empty field after it.
  await record.getByRole("button", { name: /^More/ }).click()
  await page.getByRole("menuitem", { name: /^Link to file/ }).click()
  const path = record.getByRole("form").getByRole("textbox").first()
  await path.fill("src/auth/session.ts")
  await page.keyboard.press("Tab")
  await page.keyboard.press("Escape")
  await expect(path).toHaveValue("src/auth/session.ts")
  await path.fill("")
  await page.keyboard.press("Escape")
  await expect(path).toHaveCount(0)
  await expect(record).toContainText("Edited by you")
  await expect(record.getByRole("button", { name: "Edit" })).toBeFocused()

  await brain(page).getByRole("button", { name: "Keep all" }).click()
  await expect(brain(page).getByRole("button", { name: "Keep all" })).toHaveCount(0)
  await expect(brain(page).getByRole("group", { name: "Kind of record" }).getByRole("button").first()).toBeFocused()

  await page.getByRole("tab", { name: "Pages" }).click()
  await brain(page).getByRole("spinbutton", { name: /Page/ }).fill("7")
  await page.keyboard.press("Enter")
  await expect(brain(page).locator("mark")).toContainText("Plus includes four smaller models")

  await brain(page).getByRole("button", { name: "All documents" }).click()
  await expect(brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true })).toBeFocused()
  // What was kept is not a suggestion any more.
  await expect(brain(page).getByRole("button", { name: /^Review \d/ })).toHaveCount(0)
})

test("documents: the focus stays with a record that is forgotten, and with the links when one goes", async ({
  page,
}) => {
  await open(page, { tab: "Documents" })
  await brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true }).click()
  const record = brain(page)
    .locator("[data-record]")
    .filter({ has: page.getByRole("button", { name: "Forget" }) })
    .last()
  const id = await record.getAttribute("data-record")
  await record.getByRole("button", { name: "Forget" }).press("Enter")
  await expect(brain(page).locator(`[data-record="${id}"]`).getByRole("button", { name: "Forget" })).toHaveCount(0)
  await expect(page.locator(":focus")).toBeVisible()
  await expect(page.locator("body")).not.toBeFocused()

  await page.getByRole("tab", { name: "Code links" }).click()
  const links = brain(page).getByRole("button", { name: "Unlink" })
  const count = await links.count()
  expect(count).toBeGreaterThan(0)
  // One slow answer: the link is gone long before the page has read everything again.
  await page.route(/\/memory\/settings(?:\?|$)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600))
    await route.fallback()
  })
  await links.first().press("Enter")
  await expect(links).toHaveCount(count - 1)
  await expect(count > 1 ? links.first() : page.getByRole("tab", { name: "Code links" })).toBeFocused()
})

test("documents: a link that goes only after a slow answer still hands the focus on", async ({ page }) => {
  await open(page, { tab: "Documents" })
  await brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true }).click()
  await page.getByRole("tab", { name: "Code links" }).click()
  const links = brain(page).getByRole("button", { name: "Unlink" })
  await expect(links).toHaveCount(1)
  // Longer than a changed row waits before it takes the next press.
  await page.route(/\/memory\/documents\/[^/?]+(\?|$)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4_000))
    await route.fallback()
  })
  await links.press("Enter")
  await expect(links).toHaveCount(0)
  await expect(page.getByRole("tab", { name: "Code links" })).toBeFocused()
})

test("documents: a switch pressed while a menu still fades keeps the focus, also while it saves", async ({ page }) => {
  await open(page, { tab: "Documents" })
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.addStyleTag({ content: '[role="menu"] { animation-duration: 1500ms !important; }' })
  const actions = brain(page).getByRole("button", { name: "More actions for Codium tiers v3.pdf" })
  await actions.press("Enter")
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("menuitem", { name: "Replace…" }).press("Enter")
  await chooser
  await expect(actions).toBeFocused()
  const helpers = brain(page).getByRole("switch", { name: "Use Codium for Brain helpers" })
  // Longer than the menu fades.
  await page.route(/\/memory\//, async (route) => {
    if (route.request().method() !== "GET") await page.locator('[role="menu"]').waitFor({ state: "detached" })
    await route.fallback()
  })
  await helpers.press("Space")
  await expect(page.locator('[role="menu"]')).toHaveCount(1)
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await expect(helpers).toBeChecked()
  await expect(helpers).toBeFocused()
})

test("documents: by keyboard, Replace asks for a file, and a control that is used up hands the focus on", async ({
  page,
}) => {
  await open(page, { tab: "Documents" })
  const actions = brain(page).getByRole("button", { name: "More actions for Codium tiers v3.pdf" })
  await actions.press("Enter")
  const chooser = page.waitForEvent("filechooser")
  await page.getByRole("menuitem", { name: "Replace…" }).press("Enter")
  await chooser
  await expect(actions).toBeFocused()

  const helpers = brain(page).getByRole("switch", { name: "Use Codium for Brain helpers" })
  await helpers.press("Space")
  await expect(helpers).toBeChecked()
  await expect(helpers).toBeFocused()

  await brain(page).getByRole("button", { name: "Download (24 MB)" }).press("Enter")
  await expect(brain(page).getByRole("button", { name: "Download (24 MB)" })).toHaveCount(0)
  await expect.poll(() => focused(page)).toBe("BUTTON")

  // Pause becomes Resume in the same place, so the next Enter resumes.
  await brain(page).getByRole("button", { name: "Pause embedding" }).press("Enter")
  await expect(brain(page).getByRole("button", { name: "Resume embedding" })).toBeFocused()

  await brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true }).click()
  const more = brain(page).getByRole("button", { name: "Show more", exact: true })
  while (await more.count()) {
    const before = await brain(page).locator("[data-record]").count()
    await more.press("Enter")
    await expect.poll(() => brain(page).locator("[data-record]").count()).toBeGreaterThan(before)
    await expect.poll(() => focused(page)).toBe("BUTTON")
  }
})

test("an open document: Cancel under Find more, and the last record of a kind forgotten, keep the focus", async ({
  page,
}) => {
  await open(page, { tab: "Documents" })
  await brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true }).click()
  const find = brain(page).getByRole("button", { name: "Find more with a model…" })
  await find.press("Enter")
  await brain(page)
    .getByRole("group", { name: "Find more with a model…" })
    .getByRole("button", { name: "Cancel" })
    .press("Enter")
  await expect(find).toBeFocused()

  await brain(page)
    .getByRole("button", { name: /^Open questions/ })
    .click()
  await expect(brain(page).locator("[data-records] [data-record]")).toHaveCount(1)
  await brain(page).locator("[data-records]").getByRole("button", { name: "Forget", exact: true }).press("Enter")
  await saysHere(page, "Forgotten")
  await page.waitForTimeout(600)
  await expect.poll(() => focused(page)).toBe("BUTTON")
})

test("an open document: what was forgotten stays in its place in All, and can be restored there", async ({ page }) => {
  await open(page, { tab: "Documents" })
  await brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true }).click()
  const second = brain(page).locator("[data-records] [data-record]").nth(1)
  const words = await second.locator('[data-part="words"]').innerText()
  await second.getByRole("button", { name: "Forget", exact: true }).click()
  await saysHere(page, "Forgotten")
  await expect(second).toContainText("Not used: you set it aside")
  await expect(second).toContainText(words)
  await second.getByRole("button", { name: "Restore" }).click()
  await saysHere(page, "Restored")
  await expect(second).toContainText(words)
  await expect(second.getByRole("button", { name: "Forget", exact: true })).toBeVisible()
})

test("an engine that answers with nothing it was asked for takes no tab down", async ({ page }) => {
  await open(page, {})
  // After the sample's own answers, so these come first.
  const empty: string[] = []
  await page.route(/\/memory(\/|\?|$)/, (route) => {
    if (route.request().resourceType() !== "fetch") return route.fallback()
    empty.push(route.request().url())
    return route.fulfill({ json: {} })
  })
  await page.reload()
  // Settings may still be open after a reload: it covers the sidebar.
  await page.locator("[data-vxs-sidebar]:visible, [data-vxs-brain]").first().waitFor()
  if (!(await brain(page).isVisible())) await page.keyboard.press("F9")
  for (const name of ["Skills", "Memory", "Insights", "Documents", "Backup"]) {
    const tab = brain(page).getByRole("tab", { name }).first()
    await tab.click()
    await expect(tab).toHaveAttribute("aria-selected", "true")
    await page.waitForTimeout(500)
    await expect(brain(page)).toBeVisible()
    if (name !== "Memory") continue
    await brain(page).getByRole("button", { name: "Your memory", exact: true }).click()
    await expect(brain(page).getByText("Your memory file", { exact: true })).toBeVisible()
  }
  expect(empty.length).toBeGreaterThan(0)
})

test("backup: choosing the place keeps the focus", async ({ page }) => {
  await open(page, { tab: "Backup" })
  const place = brain(page).getByRole("button", { name: "Private GitHub repository" })
  await place.press("Enter")
  await page.waitForTimeout(600)
  await expect.poll(() => focused(page)).toBe("BUTTON")

  const repository = brain(page).getByRole("textbox", { name: "Private GitHub repository for backups" })
  await repository.fill("someone/brain-backup")
  await repository.press("Enter")
  await page.waitForTimeout(600)
  await expect(
    brain(page)
      .getByText(/someone\/brain-backup/)
      .first(),
  ).toBeVisible()
  await expect(repository).toBeFocused()
})

for (const how of ["Enter", "click"] as const)
  test(`letters typed right behind Edit are in the entry, by ${how}`, async ({ page }) => {
    await open(page, {})
    const row = entry(page, "Release notes live in docs/vector/release/")
    await row.hover()
    await row.getByRole("button", { name: "More actions for this entry" }).click()
    await typeBehind(page, page.getByRole("menuitem", { name: "Edit", exact: true }), how, "Pin Down it")
    await expect(brain(page).locator('[data-brain="editor"]').getByRole("textbox")).toHaveValue(/Pin Down it/)
  })

test("a save the engine refuses keeps the text and the focus", async ({ page }) => {
  await open(page, {})
  await page.route(/\/memory\//, (route) =>
    route.request().method() === "GET" ? route.fallback() : route.fulfill({ status: 500, json: {} }),
  )
  const row = entry(page, "Release notes live in docs/vector/release/")
  await row.hover()
  await row.getByRole("button", { name: "More actions for this entry" }).click()
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click()
  const box = brain(page).locator('[data-brain="editor"]')
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(box.getByRole("textbox")).toBeFocused()
  await box.getByRole("textbox").fill("Release notes live elsewhere")
  await box.getByRole("button", { name: "Save" }).press("Enter")
  await expect(brain(page).getByRole("alert").first()).toBeVisible()
  await expect(box.getByRole("textbox")).toHaveValue("Release notes live elsewhere")
  await expect(box.getByRole("button", { name: "Save" })).toBeFocused()
})

test("documents: a row counts what a model suggested, not what is held in the document", async ({ page }) => {
  await open(page, { tab: "Documents" })
  const row = brain(page).locator('[data-document="d4k2q7m3x"]')
  await expect(row).toContainText("6 suggestions")
  await row.getByRole("button", { name: "Review 6" }).click()
  const box = brain(page).locator("[data-suggestions]")
  await expect(box.locator("[data-record]")).toHaveCount(6)
  await box.locator("[data-record]").first().getByRole("button", { name: "Drop" }).click()
  await expect(box.locator("[data-record]")).toHaveCount(5)
  await expect(box.locator("[data-record]").first().getByRole("button").first()).toBeFocused()
  await brain(page).getByRole("button", { name: "All documents" }).click()
  await expect(row.getByRole("button", { name: "Review 5" })).toBeVisible()
})

test("documents: another kind that cannot be read says so", async ({ page }) => {
  await open(page, { tab: "Documents" })
  await brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true }).click()
  await page.route(
    (url) => url.pathname === "/memory/records" && url.searchParams.get("kind") === "decision",
    (route) => route.fulfill({ status: 500, json: {} }),
  )
  await brain(page)
    .getByRole("group", { name: "Kind of record" })
    .getByRole("button", { name: /^Decision/ })
    .click()
  await expect(brain(page).getByRole("alert").filter({ hasText: "could not read this" })).toBeVisible()
  await expect(brain(page).getByText(/Vector found no/)).toHaveCount(0)
})

test("documents: an open one that was forgotten elsewhere leaves the screen", async ({ page }) => {
  await open(page, { tab: "Documents" })
  const opening = page.waitForRequest((request) => /^\/memory\/documents\/[^/]+$/.test(new URL(request.url()).pathname))
  await brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true }).click()
  const id = new URL((await opening).url()).pathname
  const learned = brain(page).locator("[data-records]")
  await expect(learned).toBeVisible()
  await elsewhere(page, "DELETE", id)
  await expect(brain(page).getByText("This document is gone.")).toBeVisible()
  await expect(learned).toHaveCount(0)
  await brain(page).getByRole("button", { name: "All documents" }).click()
  await expect(brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true })).toHaveCount(0)
})

test("documents: what a model suggested does not vanish when only that list cannot be read", async ({ page }) => {
  await open(page, { tab: "Documents" })
  await page.route(
    (url) => url.pathname === "/memory/records" && url.searchParams.get("status") === "held",
    (route) => route.fulfill({ status: 500, json: {} }),
  )
  await brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true }).click()
  await expect(brain(page).getByRole("button", { name: "Keep all" })).toBeVisible()
})

test("documents: forgetting one asks first", async ({ page }) => {
  await open(page, { tab: "Documents" })
  const removed = sends(page, /^\/memory\/documents\/d4k2q7m3x$/)
  await brain(page).getByRole("button", { name: "Codium tiers v3.pdf", exact: true }).click()
  await brain(page).getByRole("button", { name: "Forget this document…" }).click()
  await expect(brain(page).getByRole("button", { name: "Cancel" })).toBeFocused()
  expect(removed).toEqual([])
  await brain(page)
    .getByRole("group", { name: "Forget this document…" })
    .getByRole("button", { name: "Forget", exact: true })
    .click()
  await expect(brain(page).locator('[data-document="d8r5t1w6z"]')).toBeVisible()
  await expect(brain(page).locator('[data-document="d4k2q7m3x"]')).toHaveCount(0)
  expect(removed.map((item) => item.method)).toEqual(["DELETE"])
})

test("documents: nothing is sent to a model before the preview and Send", async ({ page }) => {
  await open(page, { tab: "Documents" })
  const sent: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/distill")) sent.push(request.url())
  })
  const helper = brain(page).locator('[data-helper="documents"]')
  const asked = estimates(page)
  await helper.getByRole("button", { name: "Prepare preview" }).click()
  const send = helper.getByRole("button", { name: "Send these documents to the model" })
  // Codium has not been allowed yet: the engine says so once, and no other document is asked about.
  await expect(helper).toContainText("Turn on Use Codium for Brain helpers in Settings > Memory first.")
  await expect(send).toBeDisabled()
  expect(asked).toHaveLength(1)
  expect(sent).toEqual([])

  await brain(page).getByRole("switch", { name: "Use Codium for Brain helpers" }).press("Space")
  await says(page, "Saved in your personal Brain settings.")
  await helper.getByRole("button", { name: "Prepare the preview" }).click()
  await expect(helper).toContainText("Runs on Codium Auto (Codium).")
  const box = helper.getByRole("group", { name: "What a model would receive" })
  await expect(box).toBeFocused()
  await send.click()
  await expect(helper).toContainText("Finished.")
  // The button that was pressed is gone; the box keeps the focus.
  await expect(box).toBeFocused()
  expect(sent.length).toBeGreaterThan(0)
})

test("documents: a preview goes past what the rules covered, and closing it stops the asking", async ({ page }) => {
  await open(page, { tab: "Documents" })
  await brain(page).getByRole("switch", { name: "Use Codium for Brain helpers" }).press("Space")
  await says(page, "Saved in your personal Brain settings.")
  const held: { release?: () => void } = {}
  const first = { slow: false }
  await page.route(
    (url) => url.pathname === "/memory/documents/d4k2q7m3x/distill",
    async (route) => {
      if (first.slow) await new Promise<void>((resolve) => (held.release = resolve))
      await route.fulfill({
        json: {
          enabled: true,
          refused: { reason: "nothing", message: "There is nothing for a model to read." },
          sections: 0,
          input: 0,
          output: 4_000,
        },
      })
    },
  )
  const asked = estimates(page)
  const helper = brain(page).locator('[data-helper="documents"]')
  await helper.getByRole("button", { name: "Prepare preview" }).click()
  await expect(helper).toContainText("Runs on Codium Auto (Codium).")
  expect(asked).toHaveLength(2)

  await helper.getByRole("button", { name: "Cancel" }).click()
  first.slow = true
  await helper.getByRole("button", { name: "Prepare preview" }).click()
  await expect.poll(() => !!held.release).toBe(true)
  await helper.getByRole("button", { name: "Cancel" }).click()
  const answered = page.waitForResponse((response) => response.url().includes("/d4k2q7m3x/distill"))
  held.release?.()
  await (await answered).finished()
  // Time enough for the next request, if the closed preview still went on.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)))
  await expect(helper.getByRole("button", { name: "Prepare preview" })).toHaveAttribute("aria-expanded", "false")
  expect(asked).toHaveLength(3)
})

test("the first look at a repository is previewed, and only Send asks the model", async ({ page }) => {
  await open(page, { tab: "Documents" })
  const sent = sends(page, /\/distill/)
  await brain(page).getByRole("switch", { name: "Use Codium for Brain helpers" }).press("Space")
  await says(page, "Saved in your personal Brain settings.")
  const helper = brain(page).locator('[data-helper="bootstrap"]')
  await helper.getByRole("button", { name: "Prepare preview" }).click()
  await expect(helper).toContainText("Codium tiers v3.pdf")
  expect(sent).toEqual([])
  await helper.getByRole("button", { name: "Send these documents to the model" }).click()
  await expect(helper).toContainText("Finished.")
  expect(sent).toHaveLength(1)
})

test("documents: Escape in the preview's model menu closes the menu, not the preview", async ({ page }) => {
  await open(page, { tab: "Documents", provider: { all: [FREE], connected: [FREE.id], default: {} } })
  const helper = brain(page).locator('[data-helper="bootstrap"]')
  await helper.getByRole("button", { name: "Prepare preview" }).click()
  const model = helper.getByRole("button", { name: /^Model, / })
  await model.click()
  await expect(page.getByRole("menuitemradio", { name: "Free model 1" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(model).toBeFocused()
  // The next one is the preview's own.
  await page.keyboard.press("Escape")
  await expect(model).toHaveCount(0)
})

test("documents: a free model that may train on prompts says so where a model is chosen", async ({ page }) => {
  await open(page, { tab: "Documents", provider: { all: [FREE], connected: [FREE.id], default: {} } })
  const helper = brain(page).locator('[data-helper="bootstrap"]')
  await helper.getByRole("button", { name: "Prepare preview" }).click()
  await helper.getByRole("button", { name: /^Model, / }).click()
  const row = (name: string) => page.getByRole("menuitemradio", { name })
  await expect(row("Free model 1")).toContainText("May train on your prompts")
  await expect(row("Free model 2")).not.toContainText("May train on your prompts")
})

test("flag off: a free model that may train on prompts says so where a model is chosen", async ({ page }) => {
  await open(page, { on: false, provider: { all: [FREE], connected: [FREE.id], default: {} } })
  const settings = await openSettings(page, "Memory")
  const row = (name: string) => settings.getByLabel("Bootstrap model").locator("option").filter({ hasText: name })
  await expect(row("Free model 1")).toContainText("May train on your prompts")
  await expect(row("Free model 2")).not.toContainText("May train on your prompts")
})

test("backup: restoring asks first, over a fake vault", async ({ page }) => {
  await open(page, { tab: "Backup" })
  const restored = () => page.evaluate(() => window.__vectorRestored ?? [])
  await brain(page)
    .getByRole("button", { name: /^Restore/ })
    .first()
    .click()
  const confirm = brain(page).getByRole("button", { name: "Restore this version" })
  await expect(confirm).toBeVisible()
  expect(await restored()).toEqual([])
  await confirm.click()
  await says(page, /Restored/)
  expect(await restored()).toEqual(["v3"])
  // The versions are read again after it, and the row that was used still has the focus.
  await page.waitForTimeout(600)
  await expect(
    brain(page)
      .getByRole("button", { name: /^Restore/ })
      .first(),
  ).toBeFocused()
})

test("research: forgetting a source asks first, sends once, and the focus stays with the run", async ({ page }) => {
  await open(page, { tab: "Documents" })
  const sent = sends(page, /\/sources\//)
  const run = brain(page).getByRole("article", { name: "What people ask about Codium" })
  const link = run.getByRole("button", { name: "What people ask about Codium" })
  await link.click()
  const forget = run.getByRole("button", { name: "Forget source" })
  const question = run.getByRole("group", { name: /^Forget S\d+$/ })
  // The second press of a double click does not answer the question the first one asks.
  await forget.dblclick()
  await expect(question).toContainText("Forget this source’s page? Notes that quoted it will say so.")
  await question.getByRole("button", { name: "Cancel" }).click()
  await expect(question).toHaveCount(0)
  await forget.press("Enter")
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(question).toHaveCount(0)
  await expect(forget).toBeFocused()
  expect(sent).toHaveLength(0)
  await forget.press("Enter")
  await question.getByRole("button", { name: "Forget", exact: true }).dblclick()
  await expect(run.getByRole("listitem")).toHaveCount(0)
  await expect(link).toBeFocused()
  expect(sent).toHaveLength(1)
})

test("backup: a move that fails keeps the versions that were on their way", async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener("vector-test-hold", () => {
      const vault = (window as Window & { __vectorBrainVault?: VaultPlatform }).__vectorBrainVault!
      const versions = vault.versions
      const waiting: (() => void)[] = []
      Object.assign(vault, {
        versions: () => new Promise((resolve) => waiting.push(() => resolve(versions()))),
        configure: async () => ({ ok: false, message: "That did not work.", status: await vault.status() }),
      })
      window.addEventListener("vector-test-release", () => {
        Object.assign(vault, { versions })
        waiting.forEach((next) => next())
      })
    })
  })
  await open(page)
  await page.evaluate(() => window.dispatchEvent(new Event("vector-test-hold")))
  await page.getByRole("tab", { name: "Backup" }).click()
  await brain(page).getByText("Private GitHub repository", { exact: true }).click()
  await says(page, "That did not work.")
  await page.evaluate(() => window.dispatchEvent(new Event("vector-test-release")))
  await expect(brain(page).getByRole("button", { name: /^Restore/ })).toHaveCount(3)
})

test("backup: a new computer gets its memory back with the recovery code", async ({ page }) => {
  await open(page, { tab: "Backup", vault: "other" })
  await brain(page).getByRole("button", { name: "Show versions" }).click()
  await brain(page)
    .getByRole("button", { name: /^Restore/ })
    .first()
    .click()
  const code = brain(page).getByRole("textbox", { name: "Recovery code" })
  const confirm = brain(page).getByRole("button", { name: "Restore this version" })
  await expect(confirm).toBeDisabled()
  await code.fill("SAMPLE-CODE-MISTYPED")
  await confirm.click()
  // A refused code stays, to be corrected.
  await says(page, "That recovery code does not open this vault.")
  await expect(code).toHaveValue("SAMPLE-CODE-MISTYPED")
  await code.fill("SAMPLE-CODE-NOT-REAL")
  await confirm.click()
  await says(page, /Restored/)
  await expect(code).toHaveCount(0)
  await expect(brain(page).getByText("From this computer").first()).toBeVisible()
  await expect(brain(page).getByRole("button", { name: "Show versions" })).toHaveCount(0)
})

test("backup: a first backup over another computer's vault leads to its versions", async ({ page }) => {
  await open(page, { tab: "Backup", vault: "other" })
  await brain(page).getByRole("button", { name: "Back up now" }).click()
  await says(page, "already holds a vault")
  await expect(brain(page).getByText("From another computer").first()).toBeVisible()
})

test("held prompt files: review, then approve", async ({ page }) => {
  await open(page, { held: true })
  const banner = page.getByRole("region", { name: "Prompt files held" })
  await expect(banner).toContainText("2 prompt files outside this repository changed")
  // The app's own line is there and hidden, so the same words are not on the screen twice.
  await expect(page.locator('[data-component="prompt-trust-banner"]')).toHaveCount(1)
  await expect(page.locator('[data-component="prompt-trust-banner"]')).toBeHidden()
  // It lies over the page, as wide as it, and never beside it.
  const [over, under] = [(await banner.boundingBox())!, (await brain(page).boundingBox())!]
  const body = (await page.locator('[data-vxs-settings="body"]').boundingBox())!
  expect(over.width).toBeCloseTo(body.width, 0)
  expect(under.y).toBeGreaterThanOrEqual(over.y + over.height)
  await banner.getByRole("button", { name: "Review" }).click()
  await expect(banner.getByRole("listitem")).toHaveCount(2)
  await banner.getByRole("button", { name: "Approve" }).click()
  await expect(banner).toHaveCount(0)
  await says(page, "Approved.")
})

test("held prompt files: once the question is put away, the app's own line is back", async ({ page }) => {
  await open(page, { held: true })
  const banner = page.getByRole("region", { name: "Prompt files held" })
  await expect(page.locator('[data-component="prompt-trust-banner"]')).toBeHidden()
  await banner.getByRole("button", { name: "Review" }).click()
  await banner.getByRole("button", { name: "Keep them off" }).click()
  await expect(banner).toHaveCount(0)
  await expect(page.locator('[data-component="prompt-trust-banner"]')).toBeVisible()
})

test("memory: clearing a search never says nothing is remembered before the answer is in", async ({ page }) => {
  await open(page)
  const box = brain(page).getByRole("searchbox", { name: "Search memory" })
  await box.fill("no entry has these words")
  await expect(
    brain(page)
      .getByRole("status")
      .filter({ hasText: /No|Nothing/ })
      .first(),
  ).toBeVisible()
  await page.route(
    (url) => url.pathname === "/memory" && !url.searchParams.has("query"),
    (route) => route.fulfill({ status: 500, json: {} }),
  )
  await box.fill("")
  await expect(brain(page).getByRole("alert").filter({ hasText: "could not read this" })).toBeVisible()
  await expect(brain(page).getByText(/Nothing remembered/)).toHaveCount(0)
})

test("a guest is told whose memory it is", async ({ page }) => {
  await open(page, { guest: true })
  await expect(brain(page).getByRole("status").filter({ hasText: "owner" }).first()).toBeVisible()
  // Not even a switch that cannot be used: it would show the owner's setting, or a guess at it.
  await expect(brain(page).getByText("Let Vector learn as it works", { exact: true })).toBeVisible()
  await expect(brain(page).getByRole("switch", { name: "Let Vector learn as it works" })).toHaveCount(0)
})

test("memory: learning is never shown as on while the settings cannot be read", async ({ page }) => {
  await open(page)
  const failing = { how: "" }
  await page.route(
    (url) => url.pathname === "/memory/settings",
    (route) => {
      if (route.request().method() !== "GET" || !failing.how) return route.fallback()
      return failing.how === "away" ? route.abort() : route.fulfill({ status: 500, json: {} })
    },
  )
  const learning = brain(page).getByRole("switch", { name: "Let Vector learn as it works" })
  await flip(page, learning)
  await expect(learning).not.toBeChecked()

  for (const [how, words] of [
    ["broken", "Vector could not read this. Try again in a moment."],
    ["away", "Vector cannot reach its server. What is stored is safe."],
  ] as const) {
    // What was read stays, and cannot be changed blindly, when a later read fails.
    failing.how = how
    await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    await expect(learning).toBeDisabled()
    await expect(learning).not.toBeChecked()

    // Opened now, the page has never read it.
    await page.reload()
    // Settings may still be open after a reload: it covers the sidebar.
    await page.locator("[data-vxs-sidebar]:visible, [data-vxs-brain]").first().waitFor()
    if (!(await brain(page).isVisible())) await page.keyboard.press("F9")
    await expect(brain(page).getByText(words)).toBeVisible()
    await expect(learning).toHaveCount(0)
    await expect(brain(page).getByText(/Vector will learn as it works|Vector will not add/)).toHaveCount(0)
    await brain(page).getByRole("button", { name: "Your memory", exact: true }).click()
    await expect(brain(page).getByText("What Vector may learn about you")).toHaveCount(0)
    await page.getByRole("tab", { name: "Skills" }).first().click()
    await expect(brain(page).getByText(words).first()).toBeVisible()
    await expect(brain(page).getByRole("button", { name: /^How Vector learns skills/ })).toHaveCount(0)
    await page.getByRole("tab", { name: "Memory" }).first().click()

    failing.how = ""
    await brain(page).getByRole("button", { name: "Try again" }).click()
    await expect(learning).toBeEnabled()
    await expect(learning).not.toBeChecked()
  }
})

test("an engine that fails says so and can be asked again", async ({ page }) => {
  await open(page, { down: true })
  await expect(brain(page).getByRole("alert").getByRole("button", { name: "Try again" })).toBeVisible()
})

test("with nothing kept, every list says so", async ({ page }) => {
  await open(page, { empty: true })
  await expect(brain(page).getByText(/Nothing remembered for this repository yet/)).toBeVisible()
  await page.getByRole("tab", { name: "Documents" }).click()
  await expect(brain(page).getByText("No documents for this repository yet.")).toBeVisible()
  await expect(brain(page).getByText("No research kept for this repository.")).toBeVisible()
})
