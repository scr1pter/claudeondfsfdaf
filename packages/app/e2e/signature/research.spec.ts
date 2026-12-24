// Deep research in the Signature shell (U33): the plan above the message box, the chat's rows, the Sources pane and the
// report. The engine's shapes are the ones recorded in e2e/regression/deep-research.spec.ts, and what the engine is
// sent is compared word for word, because it reads the plan's answer as text.
// Run: bunx playwright test e2e/signature/research.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, {
  PLAN_REQUEST,
  QUESTION,
  RUN_ID,
  researcherID,
  type ResearchOptions,
} from "../tools/signature-scenarios/research"
import { editorBox, openEditor, withReadme } from "./editor"
import { seedSignature } from "./flag"

type Sent = { path: string; body: unknown }

async function open(
  page: Page,
  options: ResearchOptions,
  size = { width: 1520, height: 900 },
  chat?: number,
  zdr?: ZdrStatus,
  on = true,
) {
  const setup = withReadme(scenario(options))
  const sent: Sent[] = []
  await page.setViewportSize(size)
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(
    page,
    zdr ? { ...setup, mock: { ...setup.mock, capabilities: { zeroDataRetention: true } } } : setup,
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  if (zdr)
    await page.route(/\/zdr(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify(zdr),
      }),
    )
  await page.route(
    /\/(?:question\/[^/]+\/reply|session\/[^/]+\/(?:abort|prompt_async)|memory\/research\/)/,
    (route) => {
      const request = route.request()
      if (request.method() === "GET" || request.method() === "OPTIONS") return route.fallback()
      const text = request.postData()
      sent.push({
        path: `${request.method()} ${new URL(request.url()).pathname}`,
        body: text ? JSON.parse(text) : undefined,
      })
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: "true",
      })
    },
  )
  await seedSignature(page, {
    on,
    storage: {
      ...setup.storage,
      ...(chat && { "vector.global.dat:layout": JSON.stringify({ session: { width: chat } }) }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return sent
}

const setupDirectory = scenario({}).directory
const plan = (page: Page) => page.getByRole("region", { name: "Research plan" })
const sources = (page: Page) => page.locator('[data-vxs-research="sources"]')
const card = (page: Page) => page.locator('[data-vxs-research="report-card"]')
const artifacts = (page: Page) => page.locator('[data-vxs-screen="artifacts"]')
const box = (page: Page) => page.locator('[data-component="prompt-input"]')
/** What waits in the open session's queue, oldest first. */
const queued = (page: Page) =>
  page.evaluate(() =>
    Object.entries(localStorage)
      .filter(([key]) => key.includes("queue:"))
      .flatMap(([, value]) => (JSON.parse(value) as { items: { prompt: { content?: string }[] }[] }).items)
      .map((item) => item.prompt.map((part) => part.content ?? "").join("")),
  )
const reply = (text: string) => [{ path: `POST /question/${PLAN_REQUEST}/reply`, body: { answers: [[text]] } }]

async function openSources(page: Page) {
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator('[data-vxs-panels-menu] [role="menuitemradio"]', { hasText: "Sources" }).click()
  await expect(sources(page).getByRole("listitem").first()).toBeVisible()
}

// The engine's answer when zero data retention refuses the picked model.
const refused: ZdrStatus = {
  enabled: true,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
  log: { directory: "/home/someone/.local/share/vector/local", retain_days: 30 },
  models: [
    {
      providerID: "vector-plan",
      modelID: "vector/codium-auto",
      name: "Codium Auto",
      status: "needs-agreement",
      refusal: "codium-unaccepted",
      why: "Codium has no agreement yet.",
      fix: "Pick a model marked Ready.",
    },
  ],
}

test.describe("the plan", () => {
  test("zero data retention holds the box's reply to the plan, and Stop still closes the plan", async ({ page }) => {
    const sent = await open(page, { phase: "plan" }, undefined, undefined, refused)
    await expect(plan(page)).toBeVisible()
    await expect(page.locator('[data-component="zdr-banner"]')).toBeVisible()
    await box(page).click()
    await page.keyboard.type("Skip the third question")
    await expect(page.locator('[data-action="prompt-submit"]')).toBeDisabled()
    await page.keyboard.press("Enter")
    await expect(page.getByText("Zero data retention is on", { exact: true })).toBeVisible()
    await expect(box(page)).toHaveText("Skip the third question")
    await expect(plan(page)).toBeVisible()
    expect(sent).toEqual([])
    await box(page).fill("")
    await page.locator('[data-action="prompt-submit"]').click()
    await expect.poll(() => sent).toEqual(reply("Cancel"))
  })

  test("Start on an unchanged plan sends the word Start and nothing else", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await expect(plan(page).getByLabel("Question", { exact: true })).toHaveValue(QUESTION)
    // The card says it, so neither a tool row nor "Thinking" says it again.
    await expect(page.locator('[data-timeline-row="Thinking"]')).toBeHidden()
    await expect(page.locator('[data-vxs-research="row"]')).toHaveCount(0)
    // No press counts in an ask's first moment, so that none is given by accident.
    await expect(page.locator("[data-vxs-ask][data-armed]")).toHaveCount(1)
    await plan(page).getByRole("button", { name: "Start research" }).click()
    await expect.poll(() => sent).toEqual(reply("Start"))
  })

  test("a changed plan sends only what changed", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await plan(page).getByLabel("Sub-question 2").fill("What do they compare?")
    await plan(page).getByRole("button", { name: "Remove github.com" }).click()
    await plan(page).getByLabel("Add a site to sites to prefer").fill("https://arxiv.org/list")
    await page.keyboard.press("Enter")
    await expect(plan(page).getByRole("button", { name: "Remove arxiv.org" })).toBeVisible()
    await plan(page).getByLabel("Time window").fill("Since 2026")
    await expect(page.locator("[data-vxs-ask][data-armed]")).toHaveCount(1)
    await plan(page).getByRole("button", { name: "Start research" }).click()
    await expect.poll(() => sent.length).toBe(1)
    const text = (sent[0]!.body as { answers: string[][] }).answers[0]![0]!
    expect(JSON.parse(text.slice(text.indexOf("{")))).toEqual({
      action: "start",
      plan: {
        subquestions: ["Which limits confuse people most?", "What do they compare?", "What do they ask after buying?"],
        prefer_domains: ["vectordev.ai", "arxiv.org"],
        time_window: "Since 2026",
      },
    })
  })

  test("a plan that grows while it is changed can start at once", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await expect(page.locator("[data-vxs-ask][data-armed]")).toHaveCount(1)
    const before = (await plan(page).boundingBox())!
    await plan(page).getByLabel("Add a site to sites to prefer").focus()
    for (const name of ["one", "two", "three", "four", "five"]) {
      await page.keyboard.insertText(`a-long-name-for-a-site-${name}.example.com`)
      await page.keyboard.press("Enter")
    }
    await plan(page).getByRole("button", { name: "Start research" }).click()
    expect((await plan(page).boundingBox())!.height).toBeGreaterThan(before.height)
    await expect.poll(() => sent.length).toBe(1)
  })

  test("a plan without a question cannot start, and says why", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await plan(page).getByLabel("Question", { exact: true }).fill(" ")
    await expect(plan(page).getByRole("button", { name: "Start research" })).toBeDisabled()
    await expect(plan(page).getByRole("status")).not.toBeEmpty()
    expect(sent).toEqual([])
  })

  test("the ring goes round a whole field of the plan, and round nothing inside it", async ({ page }) => {
    await open(page, { phase: "plan" })
    const input = page.locator('[data-vxs-research="plan"]').getByRole("textbox", { name: /^Add a site/ })
    await input.focus()
    await expect(input).toHaveCSS("outline-style", "none")
    await expect(input.locator("xpath=..")).toHaveCSS("outline-style", "solid")
  })

  test("Reply to the plan takes the keyboard and sends plain words", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await plan(page).getByRole("button", { name: "Reply to the plan" }).click()
    const field = plan(page).getByRole("textbox", { name: "Reply to the plan" })
    await expect(field).toBeFocused()
    await plan(page).getByRole("button", { name: "Hide reply" }).click()
    await expect(field).toHaveCount(0)
    await plan(page).getByRole("button", { name: "Reply to the plan" }).click()
    await expect(field).toBeFocused()
    await page.keyboard.type("Look at refunds too")
    await page.keyboard.press("Enter")
    await expect.poll(() => sent).toEqual(reply("Look at refunds too"))
  })

  test("a reply too long for the plan is kept whole, and the card says why it cannot go", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await plan(page).getByRole("button", { name: "Reply to the plan" }).click()
    const field = plan(page).getByRole("textbox", { name: "Reply to the plan" })
    await field.fill("a".repeat(2_001))
    await expect(field).toHaveValue("a".repeat(2_001))
    await expect(plan(page).getByRole("status")).toContainText("over 2,000 characters")
    await expect(plan(page).getByRole("button", { name: "Send reply" })).toBeDisabled()
    await field.press("Enter")
    await expect(field).toHaveValue("a".repeat(2_001))
    expect(sent).toEqual([])
    await field.fill("a".repeat(2_000))
    await field.press("Enter")
    await expect.poll(() => sent).toEqual(reply("a".repeat(2_000)))
  })

  test("a message typed in the box is the plan's reply", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await expect(plan(page)).toBeVisible()
    await box(page).click()
    await page.keyboard.type("Skip the third part")
    await page.keyboard.press("Enter")
    await expect.poll(() => sent).toEqual(reply("Skip the third part"))
    await expect(box(page)).toHaveText("")
  })

  test("a message with a file waits its turn and does not answer the plan", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await expect(plan(page)).toBeVisible()
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({
        name: "notes.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Ask about refunds."),
      })
    await box(page).click()
    await page.keyboard.type("Use this file")
    await page.keyboard.press("Enter")
    await expect(page.getByText("Use this file").first()).toBeVisible()
    await expect(box(page)).toHaveText("")
    await expect(plan(page)).toBeVisible()
    expect(sent).toEqual([])
  })

  test("Stop closes the plan and leaves the turn to end by itself", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await expect(plan(page)).toBeVisible()
    await page.locator('[data-action="prompt-submit"]').click()
    await expect.poll(() => sent).toEqual(reply("Cancel"))
    // An abort would come right behind the reply.
    await page.waitForTimeout(500)
    expect(sent).toEqual(reply("Cancel"))
  })

  test("a message longer than the engine reads from a reply waits in the queue whole", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    const long = "Cover renewals as well. ".repeat(100).trim()
    await box(page).fill(long)
    await page.keyboard.press("Enter")
    await expect.poll(() => queued(page)).toEqual([long])
    await expect(plan(page)).toBeVisible()
    expect(sent).toEqual([])
  })

  test("the code editor's message box answers the plan, and queues what the plan cannot carry", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await expect(plan(page)).toBeVisible()
    await openEditor(page)
    const editor = editorBox(page)
    const long = "Cover renewals as well. ".repeat(100).trim()
    await editor.fill(long)
    await editor.press("Enter")
    await expect.poll(() => queued(page)).toEqual([long])
    await expect(editor).toHaveText("")
    expect(sent).toEqual([])
    await editor.fill("Skip the third part")
    await editor.press("Enter")
    await expect.poll(() => sent).toEqual(reply("Skip the third part"))
  })

  test("a shell command waits in the queue while the plan waits", async ({ page }) => {
    const sent = await open(page, { phase: "plan" })
    await box(page).click()
    await page.keyboard.type("!")
    await page.keyboard.type("ls")
    await page.keyboard.press("Enter")
    await expect.poll(() => queued(page)).toEqual(["ls"])
    expect(sent).toEqual([])
  })

  test("a reply that fails goes to the queue, and with the queue full back into the box behind newer words", async ({
    page,
  }) => {
    await open(page, { phase: "plan" })
    await expect(plan(page)).toBeVisible()
    const held: { release?: () => void } = {}
    const failures = { hold: false }
    await page.route(/\/question\/[^/]+\/reply/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      if (failures.hold) await new Promise<void>((resolve) => (held.release = resolve))
      return route.fulfill({
        status: 500,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ name: "UnknownError", data: {} }),
      })
    })
    for (const count of Array.from({ length: 20 }, (_, index) => index + 1)) {
      await box(page).fill(`Message ${count}`)
      await page.keyboard.press("Enter")
      await expect.poll(async () => (await queued(page)).length).toBe(count)
    }
    failures.hold = true
    await box(page).fill("The twenty-first")
    await page.keyboard.press("Enter")
    await expect.poll(() => !!held.release).toBe(true)
    await box(page).fill("Newer words")
    held.release?.()
    await expect(box(page)).toHaveText("Newer words The twenty-first")
    expect(await queued(page)).toHaveLength(20)
  })

  test("a note to the plan stands in the chat, and asks for another look only while the new plan waits", async ({
    page,
  }) => {
    const words = page.getByText("Updated the plan with your note. Check it once more, then start.")
    await open(page, { phase: "plan", note: 'Skip "arxiv.org"' })
    await expect(page.locator('[data-vxs-research="reply"] [data-slot="note"]')).toHaveText('Skip "arxiv.org"')
    await expect(words).toBeVisible()
    await open(page, { phase: "running", note: 'Skip "arxiv.org"' })
    await expect(page.locator('[data-vxs-research="reply"]')).toBeVisible()
    await expect(words).toHaveCount(0)
  })

  test("a closed plan says nothing was searched", async ({ page }) => {
    await open(page, { phase: "plan", answer: "cancel" })
    await expect(page.getByText("Research plan closed. Nothing was searched.")).toBeVisible()
    await expect(plan(page)).toHaveCount(0)
  })
})

test.describe("the run", () => {
  test("the chat has a lane for each researcher and a judge that waits", async ({ page }) => {
    await open(page, { phase: "running" })
    const rows = page.locator('[data-vxs-research="row"]')
    await expect(rows).toHaveCount(5)
    await expect(rows.nth(0)).toContainText("Started · Deep · 3 sub-questions")
    await expect(rows.nth(1)).toContainText("Reading github.com · Which limits confuse people most?")
    await expect(rows.nth(3)).toContainText("Searching · What do they ask after buying?")
    await expect(rows.nth(4)).toContainText("Checks the notes when the researchers finish")
  })

  test("the Sources tab turns while the run works", async ({ page }) => {
    const chip = page.locator('[data-vxs-part="panel-strip"]').getByRole("tab", { name: "Sources" })
    await open(page, { phase: "running" })
    await openSources(page)
    await expect(chip.locator('[data-vxs-part="pane-badge"]')).toBeVisible()
    await expect(chip.locator('[data-pane="sources"]')).toBeHidden()
  })

  test("Stop researcher ends that researcher only, and its chip stays and says so", async ({ page }) => {
    const sent = await open(page, { phase: "running" })
    await openSources(page)
    const chips = sources(page).getByRole("group", { name: "Choose a research browser" }).getByRole("button")
    await expect(chips).toHaveCount(3)
    await chips.nth(1).click()
    await expect(sources(page).getByRole("img", { name: "What Researcher 2 sees on vectordev.ai" })).toBeVisible()
    await sources(page).getByRole("button", { name: "Stop researcher" }).click()
    await expect.poll(() => sent.map((item) => item.path)).toEqual([`POST /session/${researcherID(2)}/abort`])
    await expect(chips).toHaveCount(3)
    await expect(chips.nth(1)).toContainText("Researcher 2 · stopped")
    await expect(chips.nth(1)).toHaveAttribute("aria-pressed", "true")
    await expect(sources(page).getByText("Researcher 2 stopped")).toBeVisible()
    await expect(sources(page).getByRole("button", { name: "Stop researcher" })).toBeDisabled()
    // The others can still be watched and stopped.
    await chips.nth(0).click()
    await expect(sources(page).getByRole("button", { name: "Stop researcher" })).toBeEnabled()
  })

  test("Stop browsing closes the lead's own browser and ends nobody's work", async ({ page }) => {
    const sent = await open(page, { phase: "running", leadBrowser: true })
    await openSources(page)
    const chips = sources(page).getByRole("group", { name: "Choose a research browser" }).getByRole("button")
    await expect(chips).toHaveCount(4)
    await expect(chips.nth(0)).toContainText("Research lead · vectordev.ai")
    await expect(sources(page).getByRole("button", { name: "Stop researcher" })).toHaveCount(0)
    await sources(page).getByRole("button", { name: "Stop browsing" }).click()
    await expect(chips.nth(0)).toContainText("Research lead · stopped")
    await expect(sources(page).getByText("Its browser is closed. The research goes on.")).toBeVisible()
    await expect(sources(page).getByRole("button", { name: "Stop browsing" })).toBeDisabled()
    expect(
      await page.evaluate(
        () => (window as unknown as { __researchWatch: { stopped: string[] } }).__researchWatch.stopped,
      ),
    ).toEqual([`${RUN_ID}:ses_faq`])
    // The run and every researcher go on, and a researcher can still be stopped.
    await expect(sources(page).getByRole("heading", { name: "Research run · 3 researchers" })).toBeVisible()
    await chips.nth(1).click()
    await expect(sources(page).getByRole("button", { name: "Stop researcher" })).toBeEnabled()
    expect(sent).toEqual([])
  })

  test("beside the pane Deep research is whole, and the project's chevron waits for the keyboard or the pointer", async ({
    page,
  }) => {
    // The board's chat is 481 px wide beside the pane.
    await open(page, { phase: "running" }, undefined, 481)
    await openSources(page)
    const row = page.locator('[data-component="vxs-chip-row"]')
    await expect(row).toHaveAttribute("data-step", "5")
    const speed = row.locator('[data-action="prompt-execution-mode"] [data-slot="label"]')
    await expect(speed).toHaveText("Deep research")
    expect(await speed.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    const project = row.locator('[data-action="prompt-project"]')
    await expect(project.locator('[data-slot="chevron"]')).toBeHidden()
    await project.hover()
    await expect(project.locator('[data-slot="chevron"]')).toBeVisible()
    await page.mouse.move(0, 0)
    await expect(project.locator('[data-slot="chevron"]')).toBeHidden()
    await project.focus()
    await page.keyboard.press("Enter")
    await expect(page.locator('[data-vxs-chips="project"]')).toBeVisible()
    await expect(project.locator('[data-slot="chevron"]')).toBeVisible()
  })

  test("Depth and Sources leave while the chat's run works, and come back for the next question", async ({ page }) => {
    await open(page, { phase: "running" })
    const chips = page.getByRole("group", { name: "Deep research options" })
    await expect(page.locator('[data-vxs-research="row"]').first()).toBeVisible()
    await expect(chips).toHaveCount(0)
    await box(page).fill("And what do they ask about refunds?")
    await expect(chips.getByRole("button", { name: /^Depth/ })).toBeVisible()
    await expect(chips.getByRole("button", { name: /^Sources/ })).toBeVisible()
  })

  test("a source opens to its notes, and a page still being read does not open", async ({ page }) => {
    await open(page, { phase: "running" })
    await openSources(page)
    const first = sources(page).getByRole("listitem").first()
    const button = first.getByRole("button", { name: /^Does unused Codium carry over/ })
    await button.click()
    await expect(button).toHaveAttribute("aria-expanded", "true")
    await expect(first.getByRole("list", { name: "Notes" }).getByRole("listitem")).toHaveCount(2)
    const pending = sources(page).locator('[data-slot="entry"] > button[aria-disabled="true"]')
    await expect(pending).toHaveCount(2)
    await pending.first().click({ force: true })
    await expect(pending.first()).not.toHaveAttribute("aria-expanded")
  })

  test("a run that was stopped says so in the chat and in the pane", async ({ page }) => {
    await open(page, { phase: "running", stopped: true })
    await expect(page.locator('[data-vxs-research="row"]').last()).toContainText("Stopped with the run")
    await openSources(page)
    await expect(sources(page).getByRole("heading", { name: "Research run · stopped" })).toBeVisible()
    // The tab has its globe back.
    await expect(page.locator('[data-vxs-part="panel-strip"] [data-pane="sources"]')).toBeVisible()
    await expect(sources(page).getByText("9 searches", { exact: true })).toBeVisible()
    await expect(sources(page).getByRole("button", { name: "Stop researcher" })).toHaveCount(0)
  })

  test("going on after Stop shows the new researcher at work and leaves the stopped ones stopped", async ({ page }) => {
    await open(page, { phase: "running", stopped: true, after: "researcher" })
    const rows = page.locator('[data-vxs-research="row"]')
    await expect(rows.filter({ hasText: "Researcher 4" })).toContainText("Searching · What about refunds?")
    await expect(rows.filter({ hasText: "Researcher 1" })).toContainText("Stopped with the run")
    await expect(rows.filter({ hasText: "Judge" })).toContainText("Checks the notes when the researchers finish")
    await openSources(page)
    await expect(sources(page).getByRole("heading", { name: "Research run · 1 researcher" })).toBeVisible()
  })

  test("another question does not wake a run that was stopped or broke", async ({ page }) => {
    for (const ended of [{ stopped: true }, { broken: true }]) {
      await open(page, { phase: "running", ...ended, after: "question" })
      const rows = page.locator('[data-vxs-research="row"]')
      await expect(page.locator('[data-action="prompt-submit"]')).toHaveAccessibleName("Stop")
      await expect(rows.filter({ hasText: "Judge" })).toContainText("Stopped with the run")
      await expect(rows.filter({ hasText: "Research stopped" })).toHaveCount("broken" in ended ? 1 : 0)
      await openSources(page)
      await expect(sources(page).getByRole("heading", { name: "Research run · stopped" })).toBeVisible()
    }
  })

  test("a lead whose background researchers are at work, or have just come back, has not stopped", async ({ page }) => {
    await open(page, { phase: "running", background: "working" })
    const judge = page.locator('[data-vxs-research="row"]').filter({ hasText: "Judge" })
    await expect(judge).toContainText("Checks the notes when the researchers finish")
    await openSources(page)
    await expect(sources(page).getByRole("heading", { name: "Research run · 3 researchers" })).toBeVisible()
  })

  test("between the last researcher and the lead's next turn the run is still going", async ({ page }) => {
    await open(page, { phase: "running", background: "back" })
    await openSources(page)
    await expect(sources(page).getByRole("heading", { name: "Research run · the lead goes on alone" })).toBeVisible()
    await expect(sources(page).getByText("stopped", { exact: false })).toHaveCount(0)
    await expect(page.locator('[data-vxs-research="row"]').filter({ hasText: "Judge" })).toBeVisible()
    // Nothing woke the lead: the run did end early, and then the pane says so.
    await expect(sources(page).getByRole("heading", { name: "Research run · stopped" })).toBeVisible({
      timeout: 20_000,
    })
  })

  test("a run that broke says so and does not look alive", async ({ page }) => {
    await open(page, { phase: "running", broken: true })
    await expect(page.locator('[data-vxs-research="row"]').last()).toContainText("Research stopped")
    await openSources(page)
    await expect(sources(page).getByRole("heading", { name: "Research run · stopped" })).toBeVisible()
    await expect(sources(page).getByText("so far", { exact: false })).toHaveCount(0)
  })

  test("a report that was not saved leaves the researchers in the chat", async ({ page }) => {
    await open(page, { phase: "running", unsaved: true })
    await expect(page.locator('[data-vxs-research="row"]').filter({ hasText: /^Researcher/ })).toHaveCount(3)
    await expect(page.getByRole("button", { name: /researchers read/ })).toHaveCount(0)
  })

  test("one researcher's next page leaves the other rows as they are", async ({ page }) => {
    const feed: unknown[] = []
    await open(page, { phase: "running", feed })
    const rows = page.locator('[data-vxs-research="row"]').filter({ hasText: /^Researcher/ })
    await expect(rows.nth(2)).toContainText("Searching")
    await rows.evaluateAll((list) => list.forEach((row) => row.setAttribute("data-kept", "")))
    feed.push({
      directory: setupDirectory,
      payload: {
        type: "message.part.updated",
        properties: {
          sessionID: researcherID(3),
          time: 1,
          part: {
            id: "prt_r3_4read",
            sessionID: researcherID(3),
            messageID: "msg_r3_assistant",
            type: "tool",
            callID: "call_live",
            tool: "research_read",
            state: { status: "running", input: { url: "https://arxiv.org/a" }, metadata: {}, time: { start: 1 } },
          },
        },
      },
    })
    await expect(rows.nth(2)).toContainText("Reading arxiv.org")
    await expect(page.locator("[data-kept]")).toHaveCount(3)
  })

  test("someone the repository does not belong to sees no sources", async ({ page }) => {
    await open(page, { phase: "running", guest: true })
    await page.locator('[data-vxs-tool="panels"]').click()
    await page.locator('[data-vxs-panels-menu] [role="menuitemradio"]', { hasText: "Sources" }).click()
    await expect(sources(page).getByText("Sources are visible to the repository owner.")).toBeVisible()
    await expect(sources(page).getByRole("listitem")).toHaveCount(0)
  })

  test("a page's title is text, never markup", async ({ page }) => {
    const title = '<img src=x onerror="window.__ran=1"> title'
    await open(page, { phase: "running", sourceTitle: title })
    await openSources(page)
    await expect(sources(page).getByText(title)).toBeVisible()
    expect(await page.evaluate(() => "__ran" in window)).toBe(false)
  })
})

test.describe("the report", () => {
  test("Open shows the report in Artifacts with no Back and no pager, and a citation opens its source", async ({
    page,
  }) => {
    await open(page, { phase: "report" })
    await expect(card(page)).toContainText("What people ask about Codium")
    await expect(card(page)).toContainText("12 sources")
    await card(page).getByRole("button", { name: "Open the report" }).click()
    const article = artifacts(page).getByRole("article", { name: "What people ask about Codium" })
    const head = artifacts(page).locator('[data-part="preview-head"]')
    await expect(head).toContainText("Report · Draft the Codium FAQ · ")
    await expect(head.getByRole("button")).toHaveCount(3)
    for (const name of ["Copy share link", "Download", "More actions"])
      await expect(head.getByRole("button", { name })).toBeVisible()
    await head.getByRole("button", { name: "Download" }).click()
    await expect(page.getByRole("menu", { name: "Download the report" }).getByRole("menuitem")).toHaveText([
      "Export Markdown",
      "Export JSON",
      "Export Word",
      "Export PDF",
    ])
    await page.keyboard.press("Escape")
    await expect(article.getByRole("heading", { name: /Which limits confuse people most/ })).toContainText("High")
    await expect(article.getByText("Confidence:").filter({ visible: true })).toHaveCount(0)
    await expect(article.locator("ol > li")).toHaveCount(12)
    const cite = article.getByRole("button", { name: "Citation 11: Plan limits, explained" })
    await cite.focus()
    await page.keyboard.press("Enter")
    await expect(article).toHaveCount(0)
    const row = sources(page).getByRole("button", { name: /^Plan limits, explained/ })
    await expect(row).toHaveAttribute("aria-expanded", "true")
    await expect(row).toBeFocused()
  })

  test("the researchers fold into one line that opens to them", async ({ page }) => {
    await open(page, { phase: "report" })
    const line = page.getByRole("button", { name: /3 researchers read 12 sources · a judge checked the notes/ })
    await expect(line).toHaveAttribute("aria-expanded", "false")
    await line.click()
    await expect(line).toHaveAttribute("aria-expanded", "true")
    await expect(page.locator('[data-vxs-research="rows"] [data-slot="lanes"] > *')).toHaveCount(3)
  })

  test("work after a report has rows of its own", async ({ page }) => {
    await open(page, { phase: "report", after: "researcher" })
    await expect(page.getByRole("button", { name: /3 researchers read 12 sources/ })).toBeVisible()
    await expect(page.locator('[data-vxs-research="row"]').filter({ hasText: "Researcher 4" })).toContainText(
      "Searching · What about refunds?",
    )
  })

  test("a judge that reads the finished report has a row while it works", async ({ page }) => {
    await open(page, { phase: "report", judge: false, after: "judge" })
    await expect(page.locator('[data-vxs-research="row"]').filter({ hasText: "Judge" })).toContainText(
      "Checking the notes",
    )
  })

  test("the judge of a run without researchers keeps its row, also once the report is written again", async ({
    page,
  }) => {
    const judge = page.locator('[data-vxs-research="row"]').filter({ hasText: "Judge" })
    await open(page, { phase: "report", alone: true, judge: false, after: "judged" })
    await expect(judge).toContainText("Checked the notes")
    await page.unrouteAll({ behavior: "ignoreErrors" })
    // The report after the judge is a second one.
    await open(page, { phase: "report", alone: true })
    await expect(judge).toContainText("Checked the notes")
  })

  test("the report is counted on the tab and in the Panels menu, and Forget in the chat takes the count away", async ({
    page,
  }) => {
    await open(page, { phase: "report" })
    await card(page).getByRole("button", { name: "Open the report" }).click()
    const tab = page.locator('[data-vxs-part="panel-strip"]').getByRole("tab", { name: /^Artifacts/ })
    // This engine has no list of the repository's artifacts, so the words claim no more than the session.
    await expect(tab.getByRole("img", { name: "1 artifact in this session" })).toHaveText("1")
    await page.route(new RegExp(`/memory/research/${RUN_ID}(?:\\?|$)`), (route) =>
      route.request().method() === "GET"
        ? route.fulfill({
            status: 400,
            contentType: "application/json",
            headers: { "access-control-allow-origin": "*" },
            body: JSON.stringify({ name: "BadRequest", data: { code: "not-found", message: "No such run" } }),
          })
        : route.fallback(),
    )
    await card(page).getByRole("button", { name: "Forget" }).click()
    // A press sooner than 0.4 s after the first is a double click (the test below).
    await page.waitForTimeout(500)
    await card(page).getByRole("button", { name: "Forget" }).click()
    // The pane had nothing but this report, so it closes, as on the board.
    await expect(page.getByText("You forgot this research. Its report, sources and notes are gone.")).toBeVisible()
    await expect(page.getByText("Forgot this research", { exact: true })).toBeVisible()
    await expect(tab).toBeHidden()
    await page.locator('[data-vxs-tool="panels"]').click()
    const row = page.getByRole("menuitemradio", { name: /^Artifacts/ })
    await expect(row).toBeVisible()
    await expect(row.locator('[data-vxs-part="pane-badge"]')).toHaveCount(0)
  })

  test("what a report says cannot load anything, run anything, take the app's window away or reach back into it", async ({
    page,
  }) => {
    const reached: string[] = []
    page.on("request", (request) => request.url().includes("evil.test") && reached.push(request.url()))
    await open(page, { phase: "report" })
    await page.route(new RegExp(`/memory/research/${RUN_ID}(?:\\?|$)`), (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          run: {
            id: RUN_ID,
            session_id: "ses_faq",
            question: QUESTION,
            status: "done",
            kept: true,
            updated_at: 1,
            created_at: 1,
          },
          sources: [],
          notes: [],
          queries: [],
          bytes: 1,
          guest: false,
          report: [
            "# Hostile",
            "[Away](/elsewhere) [Script](javascript:window.hacked=1) ![picture](https://evil.test/a.png)",
            '<img src="https://evil.test/b.png" onerror="window.hacked = 1"><script>window.hacked = 1</script><iframe src="https://evil.test/c"></iframe>',
          ].join("\n\n"),
        }),
      }),
    )
    await card(page).getByRole("button", { name: "Open the report" }).click()
    const article = artifacts(page).getByRole("article", { name: "Hostile" })
    await expect(article.getByText("Away")).toBeVisible()
    const address = page.url()
    // Middle click has no way of its own: an address inside the app goes nowhere.
    await article.getByText("Away").click({ button: "middle" })
    await page.waitForTimeout(500)
    expect(page.context().pages()).toHaveLength(1)
    // A link leaves by the app's one way out, a window of its own that cannot reach back.
    await page.context().route("**/elsewhere", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: `<title>Away</title><link rel="icon" href="data:,">`,
      }),
    )
    const popup = page.waitForEvent("popup")
    await article.getByText("Away").click()
    const away = await popup
    await expect(away).toHaveTitle("Away")
    expect(await away.evaluate(() => window.opener)).toBeNull()
    await expect(article.getByText("Script", { exact: true })).not.toHaveAttribute("href")
    await expect(article).toBeVisible()
    expect(page.url()).toBe(address)
    await expect(article.locator("img, script, iframe")).toHaveCount(0)
    expect(await page.evaluate(() => Reflect.get(window, "hacked"))).toBeUndefined()
    expect(reached).toEqual([])
  })

  test("with the switch off the report stays whole in the chat, and a citation opens Sources", async ({ page }) => {
    await open(page, { phase: "report" }, undefined, undefined, undefined, false)
    const report = page.locator('[data-component="research-report"]')
    await expect(report.getByRole("button", { name: "Export Markdown" })).toBeVisible()
    await expect(card(page)).toHaveCount(0)
    await report.locator('[data-component="research-citation"]').first().click()
    await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "false")
    await expect(page.locator("#review-panel").getByText("Codium plans").first()).toBeVisible()
    await expect(artifacts(page)).toHaveCount(0)
  })

  test("Back to sources and saved text hand the keyboard on", async ({ page }) => {
    await open(page, { phase: "report" })
    // The card opens Artifacts now; Sources still shows a report when it is asked for one.
    await page.evaluate((detail) => window.dispatchEvent(new CustomEvent("vector:open-research-sources", { detail })), {
      sessionID: "ses_faq",
      runID: RUN_ID,
      view: "report",
    })
    await sources(page).getByRole("button", { name: "Back to sources" }).click()
    await expect(sources(page).locator('[data-slot="list"]')).toBeFocused()
    await sources(page)
      .getByRole("button", { name: /^Codium plans/ })
      .click()
    await sources(page).getByRole("button", { name: "Show saved text" }).click()
    await expect(sources(page).getByRole("region", { name: "Codium plans" })).toBeFocused()
    await sources(page).getByRole("button", { name: "Back to sources" }).click()
    await expect(sources(page).getByRole("button", { name: /^Codium plans/ })).toBeFocused()
  })

  test("Forget asks first, and Keep it sends nothing", async ({ page }) => {
    const sent = await open(page, { phase: "report" })
    await card(page).getByRole("button", { name: "Forget" }).click()
    await expect(card(page).getByText("Forget the report, its sources and notes?")).toBeVisible()
    await expect(card(page).getByRole("button", { name: "Keep it" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(card(page).getByText("Forget the report, its sources and notes?")).toHaveCount(0)
    expect(sent).toEqual([])
    await expect(card(page).getByRole("button", { name: "Forget" })).toBeFocused()
    await page.route(new RegExp(`/memory/research/${RUN_ID}(?:\\?|$)`), (route) =>
      route.request().method() === "GET"
        ? route.fulfill({
            status: 400,
            contentType: "application/json",
            headers: { "access-control-allow-origin": "*" },
            body: JSON.stringify({ name: "BadRequest", data: { code: "not-found", message: "No such run" } }),
          })
        : route.fallback(),
    )
    await card(page).getByRole("button", { name: "Forget" }).click()
    // A press sooner than 0.4 s after the first is a double click (the test below).
    await page.waitForTimeout(500)
    await card(page).getByRole("button", { name: "Forget" }).click()
    await expect.poll(() => sent.map((item) => item.path)).toEqual([`DELETE /memory/research/${RUN_ID}`])
    await expect(page.getByText("You forgot this research. Its report, sources and notes are gone.")).toBeVisible()
    await expect(page.locator('[data-slot="gone"]')).toBeFocused()
  })

  test("a double click on Forget and a held Enter only ask", async ({ page }) => {
    const sent = await open(page, { phase: "report" })
    const question = card(page).getByText("Forget the report, its sources and notes?")
    const forget = card(page).getByRole("button", { name: "Forget" })
    const box = (await forget.boundingBox())!
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
    await expect(question).toBeVisible()
    // The second press may land on the question's own Forget, wherever this window puts it.
    await card(page).getByRole("button", { name: "Keep it" }).click()
    // Two presses at once, which the browser does not call a double click.
    const again = await forget.elementHandle()
    await page.evaluate(
      ([button, root]) => {
        ;(button as HTMLElement).click()
        ;[...root!.querySelectorAll("button")].find((item) => item.textContent?.trim() === "Forget")!.click()
      },
      [again!, (await card(page).elementHandle())!] as const,
    )
    await expect(question).toBeVisible()
    await card(page).getByRole("button", { name: "Keep it" }).click()

    await forget.focus()
    await page.keyboard.down("Enter")
    await page.keyboard.down("Enter")
    await page.keyboard.down("Enter")
    await page.keyboard.up("Enter")
    await expect(question).toBeVisible()
    await expect(card(page).getByRole("button", { name: "Keep it" })).toBeFocused()
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
  })

  test("with no room beside the chat the report opens inside its card", async ({ page }) => {
    await open(page, { phase: "report" }, { width: 700, height: 900 })
    await card(page).getByRole("button", { name: "Open the report" }).click()
    await expect(card(page).getByRole("article")).toBeVisible()
    await expect(artifacts(page)).toHaveCount(0)
    // No pane fits here, so a citation goes to its line in the report's own list.
    await card(page).getByRole("button", { name: "Citation 11: Plan limits, explained" }).click()
    await expect(card(page).locator('li[data-source="S11"]')).toBeFocused()
    await card(page).getByRole("button", { name: "Close the report" }).click()
    await expect(card(page).getByRole("article")).toHaveCount(0)
  })

  test("Save to repository leaves a file with the same name and other words alone", async ({ page }) => {
    await open(page, { phase: "report" })
    const json = (body: unknown) => ({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify(body),
    })
    await page.route(/\/memory\/research\/[^/]+\/export/, (route) =>
      route.fulfill({ ...json(""), contentType: "text/markdown", body: "# A report" }),
    )
    // As the engine does: a file that is not there reads as empty.
    const files = new Map<string, string>()
    await page.route(/\/file\/content/, (route) =>
      route.fulfill(
        json({ type: "text", content: files.get(new URL(route.request().url()).searchParams.get("path") ?? "") ?? "" }),
      ),
    )
    await page.route(/\/file\/write/, (route) => {
      if (route.request().method() === "OPTIONS") return route.fallback()
      const sent = route.request().postDataJSON() as { path: string; content: string }
      files.set(sent.path, sent.content)
      return route.fulfill(json(true))
    })
    const save = async (said: RegExp) => {
      await expect(card(page).getByRole("button", { name: "Export" })).toBeEnabled()
      await card(page).getByRole("button", { name: "Export" }).click()
      await page.getByRole("menuitem", { name: "Save to repository", exact: true }).click()
      await expect(page.getByText(said).last()).toBeVisible()
    }
    await save(/^Saved to \.vector\/research\/.*\.md$/)
    const [first] = files.keys()
    files.set(first!, "# A report\n\nMy own words.")
    const second = first!.replace(/\.md$/, "-2.md")
    await save(/-2\.md$/)
    expect(Object.fromEntries(files)).toEqual({ [first!]: "# A report\n\nMy own words.", [second]: "# A report" })
  })

  test("every row of Export does its job", async ({ page }) => {
    const sent = await open(page, { phase: "report", kept: false })
    const writes: unknown[] = []
    await page.route(/\/memory\/research\/[^/]+\/export/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/markdown",
        headers: { "access-control-allow-origin": "*" },
        body: "# What people ask about Codium",
      }),
    )
    // As the engine answers for a file that is not there.
    await page.route(/\/file\/content/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ type: "text", content: "" }),
      }),
    )
    await page.route(/\/file\/write/, (route) => {
      if (route.request().method() === "OPTIONS") return route.fallback()
      writes.push(route.request().postDataJSON())
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: "true",
      })
    })
    const pick = async (name: string) => {
      await card(page).getByRole("button", { name: "Export" }).click()
      await page.getByRole("menuitem", { name, exact: true }).click()
    }
    for (const [name, ending] of [
      ["Export Markdown", ".md"],
      ["Export JSON", ".json"],
      ["Export Word", ".docx"],
      ["Export PDF", ".pdf"],
    ] as const) {
      const download = page.waitForEvent("download")
      await pick(name)
      expect((await download).suggestedFilename().endsWith(ending)).toBe(true)
      await expect(card(page).getByRole("button", { name: "Export" })).toBeEnabled()
    }
    await pick("Save to repository")
    await expect.poll(() => writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ content: "# What people ask about Codium" })
    await expect(card(page).getByRole("button", { name: "Export" })).toBeEnabled()
    await pick("Keep in brain")
    await expect.poll(() => sent.map((item) => item.path)).toEqual([`POST /memory/research/${RUN_ID}/keep`])
  })

  test("a report already kept does not offer to be kept again", async ({ page }) => {
    await open(page, { phase: "report" })
    await card(page).getByRole("button", { name: "Export" }).click()
    await expect(page.getByRole("menuitem", { name: "Keep this format" })).toBeVisible()
    await expect(page.getByRole("menuitem", { name: "Keep in brain" })).toHaveCount(0)
  })

  test("Keep this format remembers it as a preference", async ({ page }) => {
    const kept: unknown[] = []
    await open(page, { phase: "report", plan: { format: "table" } })
    await page.route(/\/memory(?:\?|$)/, (route) => {
      if (route.request().method() === "OPTIONS") return route.fallback()
      if (route.request().method() === "POST") kept.push(route.request().postDataJSON())
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({ entries: [] }),
      })
    })
    await card(page).getByRole("button", { name: "Export" }).click()
    await page.getByRole("menuitem", { name: "Keep this format" }).click()
    await expect.poll(() => kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ kind: "preference", scope: "personal", text: expect.stringContaining("table") })
  })

  test("a source opens its page in the browser", async ({ page }) => {
    await open(page, { phase: "report" })
    await openSources(page)
    await sources(page)
      .getByRole("button", { name: /^Codium plans/ })
      .click()
    // Outside the desktop app the page opens in a tab. The address is answered here, so no test reaches a real site.
    await page.context().route("https://vectordev.ai/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: `<title>Codium plans</title><link rel="icon" href="data:,">`,
      }),
    )
    const popup = page.waitForEvent("popup")
    await sources(page).getByRole("button", { name: "Open in browser" }).click()
    await expect(await popup).toHaveURL("https://vectordev.ai/page-2")
  })

  test("a run that cannot be read offers another try, and the try works", async ({ page }) => {
    const down = { value: true }
    await open(page, { phase: "running" })
    await page.route(new RegExp(`/memory/research/${RUN_ID}(?:\\?|$)`), (route) =>
      down.value && route.request().method() === "GET"
        ? route.fulfill({
            status: 500,
            contentType: "application/json",
            headers: { "access-control-allow-origin": "*" },
            body: "{}",
          })
        : route.fallback(),
    )
    await page.locator('[data-vxs-tool="panels"]').click()
    await page.locator('[data-vxs-panels-menu] [role="menuitemradio"]', { hasText: "Sources" }).click()
    await expect(sources(page).getByText("Vector could not read this research.")).toBeVisible()
    down.value = false
    await sources(page).getByRole("button", { name: "Try again" }).click()
    await expect(sources(page).getByRole("listitem").first()).toBeVisible()
  })
})
