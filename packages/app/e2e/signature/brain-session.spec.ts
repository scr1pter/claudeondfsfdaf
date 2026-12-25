// Memory inside a session (U29B): what a reply used and learned, the ask before a file that shapes Vector's
// instructions, documents and long pasted text in the message box, and the Codium helpers question. The engine and the
// account are made up (signature-scenarios/brain-session.ts); `requests` is what the page asked of the memory routes.
// Run: bunx playwright test e2e/signature/brain-session.spec.ts
import { expect, test, type Page } from "@playwright/test"
import { BRAIN_HELPERS } from "../../src/components/settings-v2/memory-brain-model"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/brain-session"
import { seedSignature } from "./flag"

type Options = NonNullable<Parameters<typeof scenario>[0]>
type Pasting = { __brainSession: { file: (name?: string, type?: string, bytes?: number) => void; paste: () => void } }

const REVIEW = ".vector/agents/review.md"

async function open(page: Page, options: Options = {}, input: { on?: boolean; sidebar?: number; width?: number } = {}) {
  const setup = scenario(options)
  await page.setViewportSize({ width: input.width ?? 1520, height: 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on,
    storage: {
      ...setup.storage,
      ...(input.sidebar
        ? { "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "expanded", width: input.sidebar }) }
        : {}),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return {
    requests: setup.requests,
    /** What was asked of one route, as `METHOD path` with the body. */
    asked: (path: string) => setup.requests.filter((item) => item.path === path),
  }
}

const turn = (page: Page) => page.locator('[data-brain-session="turn"]')
const learnedChip = (page: Page) => page.locator('[data-brain-session="chip"]:has([data-vxs-icon="brain"])')
const learned = (page: Page) => page.getByRole("dialog", { name: "What Vector learned" })
const why = (page: Page) => page.getByRole("dialog", { name: "Why this default" })
const documents = (page: Page) => page.locator('[data-brain-session="documents"]')
const editor = (page: Page) => page.locator('[data-component="prompt-input"]')
const consent = (page: Page) => page.getByRole("dialog", { name: BRAIN_HELPERS.title })
const settings = (page: Page) => page.locator("[data-vxs-brain]")

/** Presses the last button in `where` the moment it is there, from the page, so a slow machine cannot make it late. */
const pressAtOnce = (page: Page, where: string) =>
  page.addInitScript((selector) => {
    new MutationObserver((_, observer) => {
      const button = [...document.querySelectorAll<HTMLElement>(`${selector} button`)].at(-1)
      if (!button) return
      observer.disconnect()
      button.click()
      Object.assign(window, { __pressed: true })
    }).observe(document, { subtree: true, childList: true })
  }, where)

async function openLearned(page: Page) {
  await learnedChip(page).click()
  await expect(learned(page)).toBeVisible()
}

test("a reply says what it used from memory, and opens and closes by mouse and keyboard", async ({ page }) => {
  await open(page)
  const line = turn(page).getByRole("button", { name: /Used from memory/ })
  await expect(line).toHaveAttribute("aria-expanded", "false")
  await expect(line).toContainText("1 lesson, 1 preference · 214 tokens")
  await line.click()
  await expect(line).toHaveAttribute("aria-expanded", "true")
  await expect(turn(page)).toContainText("Vectorscope findings carry an evidence state: checked, missing or stale")
  await expect(turn(page)).toContainText("It is close in meaning to the request.")
  await expect(turn(page)).toContainText("You pinned it, so it goes with every request.")
  await line.press("Enter")
  await expect(line).toHaveAttribute("aria-expanded", "false")
  // The turn's own row is empty then: it is said once.
  await expect(page.locator('[data-component="knowledge-footer"]')).toHaveCount(1)
})

test("a reply that used and learned nothing draws no line and no chip", async ({ page }) => {
  await open(page, { recall: false, learned: false, workflow: false })
  await expect(page.getByText("Fixed: evidence older than the head commit")).toBeVisible()
  await expect(page.locator('[data-component="knowledge-footer"]')).toHaveCount(0)
  await expect(page.locator('[data-brain-session="chip"]')).toHaveCount(0)
})

test("learned: approve one, and the dot leaves with the last that waits", async ({ page }) => {
  const engine = await open(page)
  await expect(learnedChip(page)).toContainText("Learned 2 things")
  await expect(learnedChip(page).getByRole("img", { name: "2 wait for your review" })).toBeVisible()
  await openLearned(page)
  const item = learned(page).getByRole("listitem").first()
  await expect(item).toContainText("From what you typed")
  await item.getByRole("button", { name: "Approve" }).click()
  await expect(item.getByRole("status")).toHaveText("Approved. Vector will use it.")
  expect(engine.asked("/memory/m9s4te")).toEqual([
    { method: "PATCH", path: "/memory/m9s4te", body: { action: "approve" } },
  ])
  await expect(learnedChip(page).getByRole("img", { name: "1 waits for your review" })).toBeVisible()
  // The pressed button is gone; the popover has the focus, so Escape closes it and gives the chip its focus back.
  await page.keyboard.press("Escape")
  await expect(learned(page)).toBeHidden()
  await expect(learnedChip(page)).toBeFocused()
})

test("learned, by keyboard: reject, and what a refusal says", async ({ page }) => {
  const engine = await open(page, { learned: "typed" })
  await expect(learnedChip(page)).toContainText("Saved from what you typed for your review")
  await learnedChip(page).focus()
  await page.keyboard.press("Enter")
  await expect(learned(page)).toBeVisible()
  const reject = learned(page).getByRole("button", { name: "Reject" })
  await reject.focus()
  await page.keyboard.press("Space")
  await expect(learned(page).getByRole("status")).toHaveText("Rejected and forgotten.")
  expect(engine.asked("/memory/m9s4te").at(-1)?.body).toEqual({ action: "reject" })
})

test("learned: a change the engine refuses is said, and can be tried again", async ({ page }) => {
  const engine = await open(page, { learned: "typed", refuse: true })
  await openLearned(page)
  await learned(page).getByRole("button", { name: "Approve" }).click()
  await expect(learned(page).getByRole("alert")).toHaveText("Vector could not approve it. Try again in a moment.")
  await learned(page).getByRole("button", { name: "Reject" }).click()
  await expect(learned(page).getByRole("alert")).toHaveText("Vector could not reject it. Try again in a moment.")
  expect(engine.asked("/memory/m9s4te")).toHaveLength(2)
})

test("learned from a plan card: one thing is said in full, and Undo takes it back", async ({ page }) => {
  const engine = await open(page, { learned: "plan" })
  await expect(learnedChip(page)).toContainText("Learned from your plan card: “Keep the note inside the review card”")
  await expect(learnedChip(page).getByRole("img")).toHaveCount(0)
  await openLearned(page)
  await expect(learned(page)).toContainText("From what you ticked on the plan card")
  await learned(page).getByRole("button", { name: "Undo" }).click()
  await expect(learned(page).getByRole("status")).toContainText("Undone. Vector will not learn it again")
  expect(engine.asked("/memory/m4b6cz")).toEqual([
    { method: "PATCH", path: "/memory/m4b6cz", body: { action: "undo" } },
  ])
  // The chip stays, and no longer says that it was learned.
  await page.keyboard.press("Escape")
  await expect(learnedChip(page)).toHaveText("Undone: “Keep the note inside the review card”")
})

test("learned about the person: says that it holds in every repository", async ({ page }) => {
  await open(page, { learned: "personal" })
  await openLearned(page)
  await expect(learned(page)).toContainText("From what you typed · every repository")
})

test("a drafted skill opens Skills on the Memory page, and is not answered here", async ({ page }) => {
  const engine = await open(page, { learned: "skill" })
  await openLearned(page)
  await expect(learned(page)).toContainText("Drafted a skill for your review: learned-typecheck-app")
  await expect(learned(page).getByRole("button", { name: "Approve" })).toHaveCount(0)
  await learned(page).getByRole("button", { name: "Review" }).click()
  await expect(settings(page)).toHaveAttribute("data-tab", "skills")
  await expect(learned(page)).toBeHidden()
  expect(engine.requests).toEqual([])
})

test("erase what this session taught: asks first, Cancel keeps it", async ({ page }) => {
  const engine = await open(page)
  await openLearned(page)
  const erase = learned(page).getByRole("button", { name: "Erase what Vector learned in this session" })
  await erase.click()
  await expect(learned(page)).toContainText("Vector forgets every entry whose only evidence is the session")
  expect(engine.requests).toEqual([])
  await learned(page).getByRole("button", { name: "Cancel" }).click()
  await expect(erase).toBeVisible()
  expect(engine.requests).toEqual([])
  await erase.click()
  await learned(page).getByRole("button", { name: "Erase", exact: true }).click()
  await expect(learned(page).getByRole("status")).toHaveText("Erased 2 things Vector learned only in this session.")
  await expect(learned(page).getByRole("listitem")).toHaveCount(0)
  expect(engine.asked("/memory/sessions/ses_warn").map((item) => item.method)).toEqual(["DELETE"])
  // The chip leaves with its popover, and the message box takes the focus.
  await page.keyboard.press("Escape")
  await expect(learned(page)).toBeHidden()
  await expect(learnedChip(page)).toHaveCount(0)
  await expect(editor(page)).toBeFocused()
})

test("an answer is given once, however often it is pressed", async ({ page }) => {
  const engine = await open(page, { learned: "typed", slow: true })
  await openLearned(page)
  await learned(page).getByRole("button", { name: "Reject" }).dblclick()
  await expect(learned(page).getByRole("status")).toHaveText("Rejected and forgotten.")
  expect(engine.asked("/memory/m9s4te")).toHaveLength(1)
  // The list was read again without it meanwhile: the chip leaves with its popover, and the message box has the focus.
  await page.waitForTimeout(1_000)
  await page.keyboard.press("Escape")
  await expect(learnedChip(page)).toHaveCount(0)
  await expect(editor(page)).toBeFocused()
})

test("an open popover keeps its rows and the focus while the session goes on", async ({ page }) => {
  // The engine's events are sent again every 200 ms here, as after a lost connection.
  await open(page)
  await openLearned(page)
  const erase = learned(page).getByRole("button", { name: "Erase what Vector learned in this session" })
  const reject = learned(page).getByRole("button", { name: "Reject" })
  await reject.focus()
  const row = await reject.elementHandle()
  await page.waitForTimeout(1_500)
  await expect(reject).toBeFocused()
  expect(await row!.evaluate((element) => element.isConnected)).toBe(true)
  await expect(erase).toBeVisible()
})

test("a change that failed after the popover was closed is still said", async ({ page }) => {
  await open(page, { refuse: true, slow: true })
  await page.route("**/memory/sessions/**", async (route) => {
    await new Promise((done) => setTimeout(done, 800))
    return route.fallback()
  })
  await openLearned(page)
  await learned(page).getByRole("button", { name: "Erase what Vector learned in this session" }).click()
  await learned(page).getByRole("button", { name: "Erase", exact: true }).click()
  await page.keyboard.press("Escape")
  await expect(learned(page)).toBeHidden()
  await expect(page.getByText("Vector could not erase what it learned. Try again in a moment.")).toBeVisible()
})

test("a guest sees no learned chip, and a stopped turn still says what it used", async ({ page }) => {
  const engine = await open(page, { guest: true, stopped: true })
  await expect(page.locator('[data-component="knowledge-footer"]')).toHaveCount(1)
  await expect(page.locator('[data-component="knowledge-footer"]')).toContainText("Used from memory")
  await expect(learnedChip(page)).toHaveCount(0)
  expect(engine.requests).toEqual([])
})

test("the learned default says why, opens Workflow insights and can be stopped", async ({ page }) => {
  const engine = await open(page)
  const chip = turn(page).getByRole("button", { name: /Learned default · Why/ })
  await chip.click()
  await expect(why(page)).toContainText("Default effort, working solo, instead of Thorough’s high effort")
  await expect(why(page)).toContainText("Passed as often in the last 20 runs, for less of your Codium.")
  await why(page).getByRole("button", { name: "Stop using learned defaults" }).click()
  await expect(why(page).getByRole("status")).toContainText("Vector records runs and applies no learned defaults.")
  expect(engine.asked("/memory/settings")).toEqual([
    { method: "PATCH", path: "/memory/settings", body: { workflow: "observe" } },
  ])
  await expect(why(page).getByRole("button", { name: "Stop using learned defaults" })).toHaveCount(0)
  await why(page).getByRole("button", { name: "Open Workflow insights" }).press("Enter")
  await expect(settings(page)).toHaveAttribute("data-tab", "insights")
})

test("the learned default stays on when the engine refuses the change", async ({ page }) => {
  await open(page, { refuse: true })
  await turn(page)
    .getByRole("button", { name: /Learned default/ })
    .click()
  await why(page).getByRole("button", { name: "Stop using learned defaults" }).click()
  await expect(why(page).getByRole("status")).toHaveText("Vector could not change the setting. Try again in a moment.")
  await expect(why(page).getByRole("button", { name: "Stop using learned defaults" })).toBeVisible()
})

test("a file that shapes Vector's instructions: asked every time, with no Always", async ({ page }) => {
  await open(page, { files: [REVIEW] })
  const answers: unknown[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /permission/.test(request.url())) answers.push(request.postDataJSON())
  })
  const ask = page.locator('[data-brain-session="ask"]')
  await expect(ask).toContainText(`Vector wants to edit a file that shapes its own instructions: ${REVIEW}`)
  await expect(ask).toContainText("Vector asks every time for these files.")
  await expect(ask.getByRole("button")).toHaveText(["Deny", "Allow once"])
  await page.waitForTimeout(1_000)
  await ask.getByRole("button", { name: "Allow once" }).click()
  await expect.poll(() => answers.length).toBe(1)
  expect(JSON.stringify(answers[0])).toContain('"once"')
})

test("such an ask takes no answer in its first moment", async ({ page }) => {
  await pressAtOnce(page, '[data-brain-session="ask"]')
  await open(page, { files: [REVIEW] })
  const answers: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /permission/.test(request.url())) answers.push(request.url())
  })
  const ask = page.locator('[data-brain-session="ask"]')
  await expect(ask).toBeVisible()
  await page.waitForTimeout(1_000)
  await expect(ask).toBeVisible()
  expect(answers).toEqual([])
  expect(await page.evaluate(() => "__pressed" in window)).toBe(true)
})

test("several such files are named, and Deny answers by keyboard", async ({ page }) => {
  await open(page, { files: [REVIEW, "AGENTS.md"] })
  const answers: unknown[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /permission/.test(request.url())) answers.push(request.postDataJSON())
  })
  const ask = page.locator('[data-brain-session="ask"]')
  await expect(ask).toContainText(`Vector wants to edit files that shape its own instructions: ${REVIEW} AGENTS.md`)
  await page.waitForTimeout(1_000)
  await ask.getByRole("button", { name: "Deny" }).focus()
  await page.keyboard.press("Enter")
  await expect.poll(() => answers.length).toBe(1)
  expect(JSON.stringify(answers[0])).toContain('"reject"')
})

test("a document: Remember is a switch, and Remove takes the document off", async ({ page }) => {
  await open(page)
  await editor(page).click()
  await page.evaluate(() => (window as unknown as Pasting).__brainSession.file())
  await expect(documents(page)).toContainText("Codium tiers v3.pdf")
  await expect(documents(page)).toContainText("2.0 KB")
  const remember = documents(page).locator('[data-action="prompt-remember"]')
  await expect(remember).toHaveAttribute("aria-pressed", "false")
  await remember.click()
  await expect(remember).toHaveText("Remembered")
  await expect(remember).toHaveAttribute("aria-pressed", "true")
  await expect(remember).toBeFocused()
  await page.keyboard.press("Space")
  await expect(remember).toHaveText("Remember")
  await documents(page)
    .getByRole("button", { name: /Remove.*Codium tiers v3\.pdf/ })
    .click()
  await expect(documents(page)).toHaveCount(0)
  await expect(editor(page)).toBeFocused()
})

test("a counted document says its pages, and a large one is offered memory in its place", async ({ page }) => {
  await open(page, { draft: true })
  await expect(documents(page)).toContainText("14 pages")
  await editor(page).click()
  await page.evaluate(() => (window as unknown as Pasting).__brainSession.file("Big.pdf", "application/pdf", 1_200_000))
  await expect(documents(page)).toContainText("Big.pdf is 1.1 MB. Remember it instead")
  await documents(page).getByRole("button", { name: "Remember instead: Big.pdf" }).click()
  await expect(documents(page).getByRole("button", { name: "Remembered instead of sent: Big.pdf" })).toBeVisible()
  await expect(documents(page).getByRole("button", { name: /Send anyway/ })).toHaveCount(0)
})

test("an office file goes through memory, since a model cannot read it", async ({ page }) => {
  await open(page)
  await editor(page).click()
  await page.evaluate(() =>
    (window as unknown as Pasting).__brainSession.file(
      "Plan.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      9_000,
    ),
  )
  await expect(documents(page)).toContainText("Models can’t read Plan.docx as it is")
  await expect(documents(page)).toContainText("Remembered instead of sent")
  await expect(documents(page).locator('button[data-action="prompt-remember"]')).toHaveCount(0)
})

test("long pasted text can be remembered, and stays in the message", async ({ page }) => {
  const engine = await open(page)
  await editor(page).click()
  await page.evaluate(() => (window as unknown as Pasting).__brainSession.paste())
  await expect(documents(page)).toContainText("Plan card notes")
  await expect(documents(page)).toContainText("Pasted · 38 lines")
  await documents(page).getByRole("button", { name: "Remember this text" }).press("Enter")
  // The chip stays and says so, with nothing left to press but its cross.
  await expect(documents(page).getByRole("status")).toHaveText("Remembered")
  await expect(documents(page).getByRole("button", { name: "Remember this text" })).toHaveCount(0)
  const [saved] = engine.asked("/memory/documents/text")
  expect(saved?.body).toMatchObject({ name: "Plan card notes", sessionID: "ses_warn" })
  await expect(editor(page)).toContainText("Note 37 says")
  await expect(editor(page)).toBeFocused()
  await documents(page).getByRole("button", { name: "Dismiss" }).click()
  await expect(documents(page)).toHaveCount(0)
  await expect(editor(page)).toContainText("Note 37 says")
})

test("dismissing the pasted text's offer keeps the text and saves nothing", async ({ page }) => {
  const engine = await open(page)
  await editor(page).click()
  await page.evaluate(() => (window as unknown as Pasting).__brainSession.paste())
  await documents(page).getByRole("button", { name: "Dismiss" }).click()
  await expect(documents(page)).toHaveCount(0)
  await expect(editor(page)).toContainText("Note 37 says")
  expect(engine.requests).toEqual([])
})

test("the Codium helpers question: its words, and closing it turns nothing on", async ({ page }) => {
  const engine = await open(page, { consent: true })
  await expect(consent(page)).toBeVisible()
  // Every letter of the consent; only the straight apostrophe is drawn as a typographic one.
  await expect(consent(page)).toContainText(BRAIN_HELPERS.consent.replaceAll("'", "’"))
  await expect(consent(page)).toContainText(BRAIN_HELPERS.control)
  await expect(consent(page)).toContainText(
    "You can change this in Settings → Memory. Dismissing this question without making a choice does not enable helpers.",
  )
  // It opened by itself: a key meant for something else presses nothing.
  await expect(consent(page)).toBeFocused()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Space")
  await expect(consent(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(consent(page)).toBeHidden()
  expect(engine.requests).toEqual([])
  // Asked once, also after the app starts again.
  await page.reload()
  await expect(turn(page)).toBeVisible()
  await page.waitForTimeout(1_000)
  await expect(consent(page)).toBeHidden()
})

test("the Codium helpers question: one that was neither answered nor closed is asked again", async ({ page }) => {
  await open(page, { consent: true })
  await expect(consent(page)).toBeVisible()
  await page.reload()
  await expect(consent(page)).toBeVisible()
  await consent(page).getByRole("button", { name: "Close" }).click()
  await expect(consent(page)).toBeHidden()
  await page.reload()
  await expect(turn(page)).toBeVisible()
  await page.waitForTimeout(1_000)
  await expect(consent(page)).toBeHidden()
})

for (const [button, choice] of [
  ["Keep Codium helpers off", "off"],
  ["Use Codium for Brain helpers", "on"],
] as const)
  test(`the Codium helpers question: ${button}`, async ({ page }) => {
    const engine = await open(page, { consent: true })
    const answer = consent(page).getByRole("button", { name: button })
    await expect(answer).toBeEnabled()
    // The window behind it is dimmed and not blurred.
    await expect(page.locator('[data-component="dialog-overlay"]')).toHaveCSS("backdrop-filter", "none")
    await page.waitForTimeout(800)
    // Close, then the two answers, in the order Tab goes.
    await page.keyboard.press("Tab")
    await expect(consent(page).getByRole("button", { name: "Close" })).toBeFocused()
    await page.keyboard.press("Tab")
    if (choice === "on") await page.keyboard.press("Tab")
    await expect(answer).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(consent(page)).toBeHidden()
    expect(engine.requests).toEqual([{ method: "PATCH", path: "/memory/settings", body: { codiumHelpers: choice } }])
  })

test("the Codium helpers question: a click that was already on its way answers nothing", async ({ page }) => {
  await pressAtOnce(page, '[data-brain-session="consent"]')
  const engine = await open(page, { consent: true })
  await expect(consent(page)).toBeVisible()
  await page.waitForTimeout(1_000)
  await expect(consent(page)).toBeVisible()
  expect(engine.requests).toEqual([])
  expect(await page.evaluate(() => "__pressed" in window)).toBe(true)
})

test("the Codium helpers question: an answer that was not saved is said", async ({ page }) => {
  await open(page, { consent: true, unsaved: true })
  await expect(consent(page)).toBeVisible()
  await page.waitForTimeout(800)
  await consent(page).getByRole("button", { name: "Keep Codium helpers off" }).click()
  await expect(consent(page).getByRole("alert")).toContainText("Vector could not confirm that your choice was saved.")
  await expect(consent(page).getByRole("button", { name: "Keep Codium helpers off" })).toBeEnabled()
})

for (const sidebar of [228, 383, 460])
  test(`nothing is cut off beside a sidebar of ${sidebar}`, async ({ page }) => {
    await open(page, { files: [REVIEW], draft: true }, { sidebar, width: 1100 })
    await turn(page)
      .getByRole("button", { name: /Used from memory/ })
      .click()
    await expect(turn(page).locator('[data-slot="knowledge-footer-item"]')).toHaveCount(2)
    const over = await page.evaluate(() =>
      ["turn", "ask", "documents"].flatMap((name) => {
        const element = document.querySelector<HTMLElement>(`[data-brain-session="${name}"]`)
        return !element || element.scrollWidth > element.clientWidth + 1 ? [name] : []
      }),
    )
    expect(over).toEqual([])
    await openLearned(page)
    const box = await learned(page).boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(1100)
    expect(box!.y).toBeGreaterThanOrEqual(0)
  })

test("larger targets: the document's row grows with its buttons", async ({ page }) => {
  await open(page, { draft: true })
  await page.evaluate(() => (document.documentElement.dataset.vectorLargerTargets = "true"))
  const chip = documents(page).locator('[data-slot="document"]')
  const box = (await chip.boundingBox())!
  for (const button of await chip.getByRole("button").all()) {
    const own = (await button.boundingBox())!
    expect(own.height).toBeGreaterThanOrEqual(42)
    expect(own.y).toBeGreaterThanOrEqual(box.y)
    expect(own.y + own.height).toBeLessThanOrEqual(box.y + box.height)
  }
})

test("with the switch off the session draws today's chips and today's question", async ({ page }) => {
  await open(page, { consent: true, draft: true }, { on: false })
  await expect(page.locator('[data-component="dialog-v2"]')).toContainText(BRAIN_HELPERS.consent)
  await expect(page.locator("[data-brain-session]")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(page.locator('[data-component="learned-chip"]')).toContainText("Learned 2 things")
  await expect(page.locator('[data-component="workflow-chip"]')).toContainText("Learned default")
  await expect(page.locator('[data-component="prompt-remember"]')).toContainText("Codium tiers v3.pdf")
  await expect(page.locator('[data-component="knowledge-footer"]')).toHaveCount(1)
})

test("with the switch off today's ask takes the message box's place, and what was learned is still shown", async ({
  page,
}) => {
  await open(page, { files: [REVIEW] }, { on: false })
  await expect(page.locator('[data-kind="permission"]')).toBeVisible()
  await expect(page.locator("[data-brain-session]")).toHaveCount(0)
  // The message box started to listen for it, and left the screen for the ask.
  await expect(page.locator('[data-component="learned-chip"]')).toContainText("Learned 2 things")
})
