// The Codium board's other views (U32): Done by Morning's form and jobs, the 80% alert and the used-up card. Fakes
// only (e2e/tools/signature-scenarios/codium.ts): no job is queued, no pull request opens and nothing is bought.
// Run: bunx playwright test e2e/signature/codium.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
import { installScenario, NOW, projects } from "../tools/signature-scenarios/base"
import scenario, {
  JOBS,
  NEW_JOB,
  QUEUED_JOB,
  REPORTED_JOB,
  SUBAGENT_ID,
  USED_UP,
  type CodiumOptions,
  type CodiumWindow,
} from "../tools/signature-scenarios/codium"
import { SIM_ID } from "../tools/signature-scenarios/simulator"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { seedSignature } from "./flag"
import { answerRetention, BOX, BOX_CHAT, openBox, type Retention } from "./retention"

test.use({ timezoneId: "UTC", locale: "en-US" })

type Seed = {
  storage?: Record<string, string>
  on?: boolean
  width?: number
  height?: number
  sidebar?: number
  settings?: Record<string, unknown>
  turns?: ReturnType<typeof codiumTurns>
  retention?: Retention
  /** The open chat began under zero data retention. */
  started?: boolean
}

/** Codium turns in another chat, which the page hears of on its connection to the server as each one ends. */
function codiumTurns() {
  const sent: object[] = []
  let count = 0
  const questions: object[] = []
  const send = (type: string, properties: object) =>
    sent.push({ directory: projects[0]!.directory, payload: { type, properties } })
  return {
    /** What the engine has to say, each once, however often the page connects again. */
    news: () => sent.splice(0),
    /** The page has been told all of it. */
    told: () => expect.poll(() => sent.length).toBe(0),
    send,
    questions,
    /** The agent asks in this chat: its question stands over the message box, or in today's design in its place. */
    ask: () => {
      const options = [{ label: "Docs", description: "" }]
      const asked = {
        id: "que_1",
        sessionID: SIM_ID,
        questions: [{ question: "Which site?", header: "Site", options }],
      }
      questions.push(asked)
      send("question.asked", asked)
    },
    /** Its question is answered, so the message box is back. */
    answer: () => {
      questions.length = 0
      send("question.replied", { sessionID: SIM_ID, requestID: "que_1", answers: [["Docs"]] })
    },
    end: () => {
      const id = `msg_turn_${count}`
      const created = NOW + count++
      send("message.updated", {
        info: { id, sessionID: "ses_other", role: "assistant", providerID: "vector-plan", time: { created } },
      })
      send("session.idle", { sessionID: "ses_other" })
    },
  }
}

async function open(page: Page, options: CodiumOptions = {}, seed: Seed = {}) {
  const inner = scenario(options)
  const events = () => [...(inner.mock.events?.() ?? []), ...(seed.turns?.news() ?? [])]
  const live = seed.turns ? { events, eventRetry: 200, questions: () => seed.turns?.questions ?? [] } : {}
  const retention = seed.retention
  const capabilities = retention ? { capabilities: { zeroDataRetention: true } } : {}
  // The scenario's routes serve these same rows, so the mark goes on the row itself.
  if (seed.started)
    Object.assign(inner.mock.sessions.find((row) => row.id === inner.sessionID)!, {
      metadata: { "vector.zdr": { since: 1 } },
    })
  const setup = { ...inner, mock: { ...inner.mock, ...live, ...capabilities } }
  await page.setViewportSize({ width: seed.width ?? 1520, height: seed.height ?? 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await page.clock.setFixedTime(new Date(NOW))
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: seed.on ?? true,
    settings: seed.settings,
    storage: {
      ...setup.storage,
      ...seed.storage,
      ...(seed.sidebar ? { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: seed.sidebar }) } : {}),
    },
  })
  if (retention) await answerRetention(page, retention)
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const form = (page: Page) => page.locator('[role="dialog"]:has([data-vxs-codium="morning"][data-mode="morning"])')
/** The same form for a job that starts at once. */
const start = (page: Page) => page.locator('[role="dialog"]:has([data-vxs-codium="morning"][data-mode="now"])')
const jobs = (page: Page) => page.locator('[role="dialog"]:has([data-vxs-codium="jobs"])')
const card = (page: Page, title: string) => jobs(page).locator('[data-slot="job"]').filter({ hasText: title })
const limit = (page: Page) => page.getByRole("region", { name: "Codium used up" })
const toast = (page: Page) => page.locator('[data-vxs="toast-region"]')
const link = (page: Page) => page.getByRole("button", { name: "Done by Morning: jobs and reports" })
/** Settings › Usage, which the ring opens. */
const usage = (page: Page) => page.locator("[data-vxs-usage]")
const composer = (page: Page) => page.locator('[data-component="prompt-input"]')
const question = (page: Page) => page.locator('[data-vxs-composer="question"]')
const calls = (page: Page, kind: string) =>
  page.evaluate((kind) => (window as unknown as CodiumWindow).__cloud.calls.filter((call) => call.kind === kind), kind)
const codium = (page: Page) =>
  page.evaluate(() => {
    const { opened, notices } = (window as unknown as CodiumWindow).__codium
    return { opened, notices }
  })
/** A dialog gives its Close button the focus a moment after it opens: a key pressed before that would press Close. */
const settled = (page: Page) => expect(jobs(page).getByRole("button", { name: "Close" })).toBeFocused()
const inside = (dialog: Locator) => dialog.evaluate((el) => el.contains(document.activeElement))

async function openForm(page: Page) {
  await page.locator('[data-action="prompt-host"]').click()
  await page.locator('[data-vxs-chips="host"] [role="menuitem"]').first().click()
  await page.getByRole("dialog").getByRole("button", { name: "Done by Morning", exact: true }).click()
  await expect(form(page)).toBeVisible()
}

test("the form opens in place of today's tab, with the message so far, and queues one job", async ({ page }) => {
  await open(page)
  await composer(page).fill("Upgrade the site’s framework")
  await openForm(page)
  await expect(page.getByRole("dialog")).toHaveCount(1)
  const what = form(page).getByLabel("What should Vector do?")
  await expect(what).toBeFocused()
  await expect(what).toHaveValue("Upgrade the site’s framework")
  const queue = form(page).getByRole("button", { name: "Queue it" })
  await expect(form(page).getByRole("status")).toHaveText(
    "The computer’s time for this job uses at most 2–5% of your month. Its Codium requests count too.",
  )
  await form(page)
    .getByLabel(/Success criteria/)
    .fill("The site builds\nEvery page test passes")
  await form(page).getByRole("button", { name: "Large (counts double)" }).click()
  await expect(form(page).getByRole("status")).toContainText("at most 5–10%")
  await form(page).getByRole("button", { name: "Longest job: 1 hour" }).click()
  await page.getByRole("menuitemradio", { name: "2 hours" }).click()
  await expect(form(page).getByRole("button", { name: "Longest job: 2 hours" })).toBeVisible()
  await expect(form(page).getByRole("status")).toContainText("at most 10–20%")
  await form(page).getByLabel("Aims to deliver by").fill("06:00")
  // A held key presses once.
  await queue.focus()
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(form(page)).toHaveCount(0)
  await expect(toast(page)).toContainText("6:00 AM")
  const sent = await calls(page, "queue")
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    prompt: "Upgrade the site’s framework",
    criteria: ["The site builds", "Every page test passes"],
    size: "large",
    jobMinutes: 120,
    deliverBy: Date.parse("2026-12-10T06:00:00.000Z"),
  })
  // The keyboard goes back to the page, and the job is in the list with its report connected here.
  await expect(composer(page)).toBeFocused()
  await link(page).click()
  await expect(jobs(page).locator('[data-slot="job"]')).toHaveCount(3)
  await expect(
    card(page, "Upgrade the site’s framework")
      .first()
      .getByRole("button", { name: /Return report/ }),
  ).toHaveCount(0)
  expect(await page.evaluate((id) => (window as unknown as CodiumWindow).__codium.jobs[0]!.id === id, NEW_JOB)).toBe(
    true,
  )
})

test("/cloud opens the job's form in the new look, with the words typed after it, and Start starts it", async ({
  page,
}) => {
  await open(page)
  await composer(page).click()
  await page.keyboard.type("/cloud Upgrade the site’s framework")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toHaveCount(1)
  await expect(start(page).getByRole("heading", { name: "Run on my cloud computer" })).toBeVisible()
  await expect(page.locator('[data-component="hosted-start"]')).toHaveCount(0)
  const what = start(page).getByLabel("What should Vector do?")
  await expect(what).toBeFocused()
  await expect(what).toHaveValue("Upgrade the site’s framework")
  await expect(start(page).getByRole("button", { name: "Start now" })).toHaveAttribute("aria-pressed", "true")
  // What only the morning needs.
  await expect(start(page).getByLabel(/Success criteria|Aims to deliver/)).toHaveCount(0)
  await start(page).getByRole("button", { name: "Large (counts double)" }).click()
  await start(page).getByRole("button", { name: "Start", exact: true }).click()
  await expect(start(page)).toHaveCount(0)
  await expect(composer(page)).toHaveText("")
  expect(await calls(page, "start")).toMatchObject([{ prompt: "Upgrade the site’s framework", size: "large" }])
})

test("a job from /cloud empties the message box once it is queued, not when the form is closed", async ({ page }) => {
  await open(page)
  const typed = "/cloud Upgrade the site’s framework"
  const fromTheBox = async () => {
    await page.keyboard.press("Enter")
    await page.getByRole("dialog").getByRole("button", { name: "Done by Morning", exact: true }).click()
    await expect(form(page).getByLabel("What should Vector do?")).toHaveValue("Upgrade the site’s framework")
  }
  await composer(page).click()
  await page.keyboard.type(typed)
  await fromTheBox()
  await page.keyboard.press("Escape")
  await expect(form(page)).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
  await expect(composer(page)).toHaveText(typed)
  await fromTheBox()
  await form(page)
    .getByLabel(/Success criteria/)
    .fill("The site builds")
  await form(page).getByRole("button", { name: "Queue it" }).click()
  await expect(form(page)).toHaveCount(0)
  await expect(composer(page)).toHaveText("")
  expect(await calls(page, "queue")).toHaveLength(1)
})

test("what was written for a job is there again after Escape and a press outside, until it is queued", async ({
  page,
}) => {
  await open(page)
  const what = form(page).getByLabel("What should Vector do?")
  const criteria = form(page).getByLabel(/Success criteria/)
  await openForm(page)
  await what.fill("Fix the site")
  await criteria.fill("The site builds")
  await page.keyboard.press("Escape")
  await expect(form(page)).toHaveCount(0)
  await openForm(page)
  await expect(what).toHaveValue("Fix the site")
  await expect(criteria).toHaveValue("The site builds")
  await what.fill("Fix the whole site")
  await page.mouse.click(5, 450)
  await expect(form(page)).toHaveCount(0)
  await openForm(page)
  await expect(what).toHaveValue("Fix the whole site")
  await form(page).getByRole("button", { name: "Queue it" }).click()
  await expect(form(page)).toHaveCount(0)
  expect(await calls(page, "queue")).toHaveLength(1)
  await openForm(page)
  await expect(what).toHaveValue("")
  await expect(criteria).toHaveValue("")
})

test("a job the form or the service refuses says why and keeps every word", async ({ page }) => {
  await open(page, { refuse: { queue: { status: 409, message: "The queue is full tonight. Try again tomorrow." } } })
  await openForm(page)
  const queue = form(page).getByRole("button", { name: "Queue it" })
  await expect(queue).toBeDisabled()
  await form(page).getByLabel("What should Vector do?").fill("Fix the site")
  await queue.click()
  await expect(form(page).getByRole("alert")).toContainText("Write one to ten")
  expect(await calls(page, "queue")).toHaveLength(0)
  await form(page)
    .getByLabel(/Success criteria/)
    .fill("It builds")
  await queue.click()
  await expect(form(page).getByRole("alert")).toHaveText("The queue is full tonight. Try again tomorrow.")
  await expect(queue).toBeFocused()
  await expect(form(page).getByLabel("What should Vector do?")).toHaveValue("Fix the site")
  expect(await calls(page, "queue")).toHaveLength(1)
})

/** Has the service take its time over a queued job, so that the form can be closed first. */
const slowQueue = (page: Page) =>
  page.evaluate(() => {
    Object.assign(window, { __queueing: 0 })
    const hosted = (window as unknown as { __hostedPlatform: { hosted: { request(input: object): Promise<object> } } })
      .__hostedPlatform.hosted
    const request = hosted.request
    hosted.request = async (input) => {
      if ("kind" in input && input.kind === "queue") {
        Object.assign(window, { __queueing: Reflect.get(window, "__queueing") + 1 })
        await new Promise((done) => setTimeout(done, 700))
      }
      return request(input)
    }
  })

for (const answer of [
  {
    name: "a job refused after the form was closed is said all the same",
    refusal: { status: 409, message: "The queue is full tonight. Try again tomorrow." },
    says: ["The job was not queued", "The queue is full tonight. Try again tomorrow."],
  },
  {
    // The service may hold the job: queueing it again could spend twice.
    name: "a job whose answer was lost is never called not queued",
    refusal: { message: "Vector could not reach vectordev.ai." },
    says: [
      "Vector could not tell whether the job was queued",
      "Look under Queued jobs and reports before you queue it again.",
    ],
  },
])
  test(answer.name, async ({ page }) => {
    await open(page, { refuse: { queue: answer.refusal } })
    await slowQueue(page)
    await openForm(page)
    await form(page).getByLabel("What should Vector do?").fill("Fix the site")
    await form(page)
      .getByLabel(/Success criteria/)
      .fill("It builds")
    const queue = form(page).getByRole("button", { name: "Queue it" })
    // In the open form first: beside the words, and no toast.
    await queue.click()
    await expect(form(page).getByRole("alert")).toContainText(answer.says[1]!)
    expect((await toast(page).allInnerTexts()).join()).not.toContain("queued")
    await queue.click()
    // Closed only once it has left: before that nothing would be sent at all.
    await page.waitForFunction(() => Reflect.get(window, "__queueing") === 2)
    await page.keyboard.press("Escape")
    await expect(form(page)).toHaveCount(0)
    for (const words of answer.says) await expect(toast(page)).toContainText(words)
  })

test("while the form or the jobs are open, the app behind them stays as it is", async ({ page }) => {
  await page.addInitScript(() => {
    const told: boolean[] = []
    Object.assign(window, {
      __told: told,
      api: {
        runBrowserAgent: async (input: { command: string; visible: boolean }) => {
          if (input.command === "setVisible") told.push(input.visible)
        },
      },
    })
  })
  // Whether the browser's page, which the desktop draws over everything, is told to stay out of the way.
  const visible = () => page.evaluate(() => (window as unknown as { __told: boolean[] }).__told.at(-1))
  await open(page)
  const url = page.url()
  const untouched = async () => {
    await expect.poll(visible).toBe(false)
    // The next chat, Settings and the palette: the page's own shortcuts (the scenario is a Mac).
    for (const key of ["Alt+ArrowDown", "Meta+Comma", "Meta+k"]) await page.keyboard.press(key)
    await page.waitForTimeout(300)
    expect(page.url()).toBe(url)
    await expect(page.getByRole("dialog")).toHaveCount(1)
  }
  await link(page).click()
  await expect(jobs(page)).toBeVisible()
  await untouched()
  await page.keyboard.press("Escape")
  await expect(jobs(page)).toHaveCount(0)
  await expect.poll(visible).toBe(true)
  await openForm(page)
  await untouched()
  // Once it is gone they work again.
  await page.keyboard.press("Escape")
  await expect(form(page)).toHaveCount(0)
  await page.keyboard.press("Alt+ArrowDown")
  await expect(page).not.toHaveURL(url)
  await page.keyboard.press("Meta+Comma")
  await expect(page).toHaveURL(/\/place\/settings/)
})

test("a key held down opens the jobs or the form once, and types nothing", async ({ page }) => {
  await open(page)
  const hold = async () => {
    await page.keyboard.down("Enter")
    for (const _ of Array.from({ length: 12 })) {
      await page.waitForTimeout(50)
      await page.keyboard.down("Enter")
    }
    await page.keyboard.up("Enter")
  }
  await link(page).focus()
  await hold()
  await expect(jobs(page)).toBeVisible()
  expect(await calls(page, "jobs")).toHaveLength(1)
  // Closing is a press of its own, and the link does not open them again under the same press.
  await jobs(page).getByRole("button", { name: "Close" }).focus()
  await hold()
  await expect(jobs(page)).toHaveCount(0)
  await expect(link(page)).toBeFocused()

  await composer(page).fill("Upgrade the site")
  await page.locator('[data-action="prompt-host"]').click()
  await page.locator('[data-vxs-chips="host"] [role="menuitem"]').first().click()
  await page.getByRole("dialog").getByRole("button", { name: "Done by Morning", exact: true }).focus()
  await hold()
  const what = form(page).getByLabel("What should Vector do?")
  await expect(what).toHaveValue("Upgrade the site")
  await expect(what).toBeFocused()
  await page.keyboard.press("End")
  await page.keyboard.type(" today")
  await expect(what).toHaveValue("Upgrade the site today")
})

test("Escape held down closes the form and leaves the work in the chat alone", async ({ page }) => {
  await open(page, { status: "busy" })
  const stopped: string[] = []
  page.on("request", (request) => {
    if (/\/abort(\?|$)/.test(request.url())) stopped.push(request.url())
  })
  await openForm(page)
  await page.keyboard.down("Escape")
  for (const _ of Array.from({ length: 14 })) {
    await page.waitForTimeout(60)
    await page.keyboard.down("Escape")
  }
  await page.keyboard.up("Escape")
  await expect(form(page)).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
  expect(stopped).toEqual([])
  // A press of its own still stops it, as ever.
  await page.keyboard.press("Escape")
  await expect.poll(() => stopped.length).toBeGreaterThan(0)
})

test("zero data retention switched on while the form is open keeps the job here", async ({ page }) => {
  const turns = codiumTurns()
  const retention = { enabled: false, web: false }
  await open(page, {}, { turns, retention: () => retention })
  await openForm(page)
  await form(page).getByLabel("What should Vector do?").fill("Fix the site")
  await form(page)
    .getByLabel(/Success criteria/)
    .fill("It builds")
  const asked = page.waitForResponse(
    async (response) => /\/zdr(\?|$)/.test(response.url()) && (await response.json()).enabled,
  )
  retention.enabled = true
  turns.send("server.instance.disposed", { directory: projects[0]!.directory })
  await asked
  await form(page).getByRole("button", { name: "Queue it" }).click()
  await expect(toast(page)).toContainText("nothing goes to your cloud computer")
  await expect(form(page).getByLabel("What should Vector do?")).toHaveValue("Fix the site")
  expect(await calls(page, "queue")).toHaveLength(0)
  // Its button leads to the setting, a page in the form's place. The form goes with it.
  await toast(page).getByRole("button", { name: "Settings" }).click()
  await expect(page).toHaveURL(/\/place\/settings\/zdr$/)
  await expect(page.locator('[data-vxs-zdr="page"]')).toBeVisible()
  await expect(form(page)).toHaveCount(0)
})

for (const late of [
  { name: "while the engine is asked where the report goes", asks: false },
  { name: "with a question over the message box", asks: true },
])
  test(`zero data retention switched on ${late.name} keeps the job here`, async ({ page }) => {
    const turns = codiumTurns()
    const retention = { enabled: false, web: false }
    await open(page, {}, { turns, retention: () => retention })
    await openForm(page)
    await form(page).getByLabel("What should Vector do?").fill("Fix the site")
    await form(page)
      .getByLabel(/Success criteria/)
      .fill("It builds")
    const held: (() => void)[] = []
    if (late.asks) {
      turns.ask()
      await expect(question(page)).toBeVisible()
      await expect(composer(page)).toBeVisible()
    }
    if (!late.asks) {
      await page.route(/\/hosted-jobs(?:\?|$)/, async (route) => {
        await new Promise<void>((done) => held.push(done))
        await route.fallback()
      })
      await form(page).getByRole("button", { name: "Queue it" }).click()
      await expect.poll(() => held.length).toBeGreaterThan(0)
    }
    const asked = page.waitForResponse(
      async (response) => /\/zdr(\?|$)/.test(response.url()) && (await response.json()).enabled,
    )
    retention.enabled = true
    turns.send("server.instance.disposed", { directory: projects[0]!.directory })
    await asked
    await page.waitForTimeout(300)
    held.forEach((done) => done())
    if (late.asks) await form(page).getByRole("button", { name: "Queue it" }).click()
    await expect(toast(page)).toContainText("nothing goes to your cloud computer")
    await expect(form(page).getByRole("button", { name: "Queue it" })).toBeEnabled()
    expect(await calls(page, "queue")).toHaveLength(0)
  })

for (const asks of [false, true])
  test(`a zero data retention that cannot be read keeps the job here${asks ? ", also with a question over the message box" : ""}`, async ({
    page,
  }) => {
    const turns = codiumTurns()
    const engine = { fails: false }
    await open(page, {}, { turns, retention: () => (engine.fails ? undefined : { enabled: false, web: false }) })
    await openForm(page)
    await form(page).getByLabel("What should Vector do?").fill("Fix the site")
    await form(page)
      .getByLabel(/Success criteria/)
      .fill("It builds")
    if (asks) {
      turns.ask()
      await expect(question(page)).toBeVisible()
      await expect(composer(page)).toBeVisible()
    }
    const failed = page.waitForEvent("requestfailed", (request) => /\/zdr(?:\?|$)/.test(request.url()))
    engine.fails = true
    turns.send("server.instance.disposed", { directory: projects[0]!.directory })
    await failed
    await form(page).getByRole("button", { name: "Queue it" }).click()
    await expect(toast(page)).toContainText("could not read zero data retention")
    await expect(form(page).getByRole("button", { name: "Queue it" })).toBeEnabled()
    expect(await calls(page, "queue")).toHaveLength(0)
    engine.fails = false
    await toast(page).getByRole("button", { name: "Try again" }).click()
    await expect(form(page)).toHaveCount(0)
    expect(await calls(page, "queue")).toHaveLength(1)
  })

for (const on of [true, false])
  test(`zero data retention switched on ${on ? "with a question over" : "after a question in the place of"} the message box keeps a job for now here${on ? "" : ", with the redesign off"}`, async ({
    page,
  }) => {
    const turns = codiumTurns()
    const retention = { enabled: false, web: false }
    await open(page, {}, { on, turns, retention: () => retention })
    if (on) {
      await page.locator('[data-action="prompt-host"]').click()
      await page.locator('[data-vxs-chips="host"] [role="menuitem"]').first().click()
    }
    if (!on) await page.locator('[data-action="prompt-hosted"]').first().click()
    await page.getByRole("dialog").getByRole("textbox").first().fill("Fix the site")
    turns.ask()
    if (on) await expect(question(page)).toBeVisible()
    if (on) await expect(composer(page)).toBeVisible()
    // Today's question takes the message box's place, and nothing can start then: the box reads the plan.
    if (!on) await expect(composer(page)).toHaveCount(0)
    if (!on) turns.answer()
    if (!on) await expect(composer(page)).toBeVisible()
    const start = page.getByRole("dialog").getByRole("button", { name: "Start", exact: true })
    await expect(start).toBeEnabled()
    const asked = page.waitForResponse(
      async (response) => /\/zdr(\?|$)/.test(response.url()) && (await response.json()).enabled,
    )
    retention.enabled = true
    turns.send("server.instance.disposed", { directory: projects[0]!.directory })
    await asked
    await start.click()
    await expect(page.getByText("nothing goes to your cloud computer")).toBeVisible()
    await expect(start).toBeEnabled()
    expect(await calls(page, "start")).toHaveLength(0)
  })

for (const on of [true, false])
  for (const kept of ["its own server", "the selected server"])
    test(`a job goes by its chat's own server: zero data retention on ${kept}${on ? "" : ", with the redesign off"}`, async ({
      page,
    }) => {
      const own = kept === "its own server"
      const retention = { enabled: false, web: false }
      const events: object[] = []
      await openBox(page, scenario({}), {
        on,
        events,
        box: () => retention,
        here: () => ({ enabled: !own, web: false }),
      })
      if (on) {
        await page.locator('[data-action="prompt-host"]').click()
        await page.locator('[data-vxs-chips="host"] [role="menuitem"]').first().click()
      }
      if (!on) await page.locator('[data-action="prompt-hosted"]').first().click()
      await page.getByRole("dialog").getByRole("textbox").first().fill("Fix the site")
      if (own) {
        const asked = page.waitForResponse(
          async (response) => response.url().startsWith(`${BOX}/zdr`) && (await response.json()).enabled,
        )
        retention.enabled = true
        events.push({ directory: BOX_CHAT.directory, payload: { type: "server.instance.disposed", properties: {} } })
        await asked
      }
      await page.getByRole("dialog").getByRole("button", { name: "Start", exact: true }).click()
      if (!own) return expect.poll(() => calls(page, "start")).toHaveLength(1)
      await expect(page.getByText("nothing goes to your cloud computer")).toBeVisible()
      expect(await calls(page, "start")).toHaveLength(0)
    })

test("the form closed while zero data retention is asked queues nothing, and says so", async ({ page }) => {
  const turns = codiumTurns()
  const off = { enabled: false, web: false }
  const engine: { answer?: Promise<Partial<ZdrStatus>> } = {}
  await open(page, {}, { turns, retention: () => engine.answer ?? off })
  await openForm(page)
  await form(page).getByLabel("What should Vector do?").fill("Fix the site")
  await form(page)
    .getByLabel(/Success criteria/)
    .fill("It builds")
  const held = Promise.withResolvers<Partial<ZdrStatus>>()
  engine.answer = held.promise
  const asked = page.waitForRequest(/\/zdr(?:\?|$)/)
  turns.send("server.instance.disposed", { directory: projects[0]!.directory })
  await asked
  await form(page).getByRole("button", { name: "Queue it" }).click()
  await expect(toast(page)).toContainText("Checking zero data retention…")
  await page.keyboard.press("Escape")
  await expect(form(page)).toHaveCount(0)
  held.resolve(off)
  await expect(toast(page)).toContainText("The job was not queued")
  await expect(toast(page)).not.toContainText("Checking zero data retention…")
  expect(await calls(page, "queue")).toHaveLength(0)
})

for (const lost of [false, true])
  test(`the form closed while the engine is asked where the report goes queues nothing${lost ? " more after an answer that was lost" : ""}, and says so`, async ({
    page,
  }) => {
    await open(page, lost ? { refuse: { queue: { message: "Vector could not reach vectordev.ai." } } } : {})
    await openForm(page)
    await form(page).getByLabel("What should Vector do?").fill("Fix the site")
    await form(page)
      .getByLabel(/Success criteria/)
      .fill("It builds")
    const queue = form(page).getByRole("button", { name: "Queue it" })
    if (lost) {
      await queue.click()
      await expect(form(page).getByRole("alert")).toContainText("Look under Queued jobs and reports")
    }
    const held: (() => void)[] = []
    await page.route(/\/hosted-jobs(?:\?|$)/, async (route) => {
      await new Promise<void>((done) => held.push(done))
      await route.fallback()
    })
    await queue.click()
    await expect.poll(() => held.length).toBeGreaterThan(0)
    await page.keyboard.press("Escape")
    await expect(form(page)).toHaveCount(0)
    held.forEach((done) => done())
    await expect(toast(page)).toContainText(
      lost ? "Vector could not tell whether the job was queued" : "The job was not queued",
    )
    expect(await calls(page, "queue")).toHaveLength(lost ? 1 : 0)
  })

test("Try again on an old message says nothing about a job that is queued since", async ({ page }) => {
  const turns = codiumTurns()
  const off = { enabled: false, web: false }
  const engine = { fails: false }
  await open(page, {}, { turns, retention: () => (engine.fails ? undefined : off) })
  await openForm(page)
  await form(page).getByLabel("What should Vector do?").fill("Fix the site")
  await form(page)
    .getByLabel(/Success criteria/)
    .fill("It builds")
  const failed = page.waitForEvent("requestfailed", (request) => /\/zdr(?:\?|$)/.test(request.url()))
  engine.fails = true
  turns.send("server.instance.disposed", { directory: projects[0]!.directory })
  await failed
  await form(page).getByRole("button", { name: "Queue it" }).click()
  const again = toast(page).getByRole("button", { name: "Try again" })
  await expect(again).toBeVisible()
  await again.hover()
  engine.fails = false
  await form(page).getByRole("button", { name: "Queue it" }).press("Enter")
  await expect(form(page)).toHaveCount(0)
  expect(await calls(page, "queue")).toHaveLength(1)
  await again.click()
  await expect(toast(page)).toContainText("Queued for the morning")
  await page.waitForTimeout(500)
  // Read once: a check that waits would pass as soon as the toast has gone.
  expect(await toast(page).innerText()).not.toContain("not queued")
  expect(await calls(page, "queue")).toHaveLength(1)
})

test("a question over the message box leaves the form able to queue its job", async ({ page }) => {
  const turns = codiumTurns()
  await open(page, {}, { turns })
  await openForm(page)
  await form(page).getByLabel("What should Vector do?").fill("Fix the site")
  await form(page)
    .getByLabel(/Success criteria/)
    .fill("It builds")
  turns.ask()
  await expect(question(page)).toBeVisible()
  await expect(composer(page)).toBeVisible()
  await form(page).getByRole("button", { name: "Queue it" }).click()
  await expect(form(page)).toHaveCount(0)
  await expect(question(page)).toBeVisible()
  await expect(composer(page)).toBeVisible()
  expect(await calls(page, "queue")).toHaveLength(1)
})

test("the form and the jobs close when the page goes elsewhere", async ({ page }) => {
  await open(page)
  const first = page.url()
  await page.keyboard.press("Alt+ArrowDown")
  await expect(page).not.toHaveURL(first)
  for (const [dialog, show] of [
    [form, openForm],
    [jobs, (page: Page) => link(page).click()],
  ] as const) {
    await show(page)
    await expect(dialog(page)).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(first)
    await expect(dialog(page)).toHaveCount(0)
    await page.goForward()
    await expect(page).not.toHaveURL(first)
  }
})

test("a job that would take more than the month cannot be queued", async ({ page }) => {
  await open(page, { share: "more than your month" })
  await openForm(page)
  await form(page).getByLabel("What should Vector do?").fill("Fix the site")
  await expect(form(page).getByRole("status")).toContainText("more than")
  await expect(form(page).getByRole("button", { name: "Queue it" })).toBeDisabled()
})

test("the form by keyboard: Tab stays inside, Escape closes the menu and then the form", async ({ page }) => {
  await open(page)
  await openForm(page)
  await form(page).getByLabel("What should Vector do?").fill("Fix the site")
  const seen = new Set<string>()
  for (let step = 0; step < 16; step++) {
    await page.keyboard.press("Tab")
    expect(await inside(form(page))).toBe(true)
    seen.add(await page.evaluate(() => document.activeElement!.textContent || document.activeElement!.id))
  }
  for (const name of ["Queued jobs and reports", "Cancel", "Queue it"]) expect([...seen]).toContain(name)
  const longest = form(page).getByRole("button", { name: /^Longest job/ })
  await longest.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitemradio", { name: "1 hour" })).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("Escape")
  await expect(page.getByRole("menuitemradio")).toHaveCount(0)
  await expect(longest).toBeFocused()
  await longest.press("Enter")
  await expect(page.getByRole("menuitemradio", { name: "15 minutes" })).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(form(page).getByRole("button", { name: "Longest job: 30 minutes" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(form(page)).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
  expect(await calls(page, "queue")).toHaveLength(0)
})

test("the form's link shows the jobs, and closing them gives the keyboard back to the page", async ({ page }) => {
  await open(page)
  await openForm(page)
  await form(page).getByRole("button", { name: "Queued jobs and reports" }).click()
  await expect(jobs(page)).toBeVisible()
  await expect(form(page)).toHaveCount(0)
  await jobs(page).getByRole("button", { name: "Close" }).click()
  await expect(jobs(page)).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
})

test("the jobs: what each is doing, what the report found, and the way back to the link", async ({ page }) => {
  await open(page)
  await link(page).focus()
  await page.keyboard.press("Enter")
  const queued = card(page, "Upgrade the site’s framework on vectordev.ai")
  await expect(queued.locator('[data-slot="line"]')).toHaveText("Queued · aims to deliver by 6:00")
  const report = card(page, "Update the docs site’s dependencies")
  await expect(report.locator('[data-slot="line"]')).toHaveText("Report ready · today 5:52")
  await expect(report.locator('[data-slot="line"]')).toHaveAttribute("title", "aims to deliver by 6:00")
  await expect(report).toContainText("Vector reports 2 of 3 criteria met.")
  await expect(report.getByRole("list", { name: "Success criteria" }).getByRole("listitem")).toHaveText([
    "Met: The site builds",
    "Met: Every page test passes",
    "Not met: The home page looks the same",
  ])
  for (let step = 0; step < 8; step++) {
    await page.keyboard.press("Tab")
    expect(await inside(jobs(page))).toBe(true)
  }
  await page.keyboard.press("Escape")
  await expect(jobs(page)).toHaveCount(0)
  await expect(link(page)).toBeFocused()
})

test("cancel, once, and the keyboard stays in the list", async ({ page }) => {
  await open(page)
  await link(page).click()
  const queued = card(page, "Upgrade the site’s framework on vectordev.ai")
  await settled(page)
  await queued.getByRole("button", { name: "Cancel" }).focus()
  await page.keyboard.down("Enter")
  await page.keyboard.down("Enter")
  await page.keyboard.up("Enter")
  await expect(queued.locator('[data-slot="line"]')).toContainText("Cancelled")
  await expect(queued.getByRole("button", { name: "Cancel" })).toHaveCount(0)
  expect((await calls(page, "cancel-job")).map((call) => call.id)).toEqual([QUEUED_JOB])
  await expect.poll(() => inside(jobs(page))).toBe(true)
  await page.keyboard.press("Escape")
  await expect(link(page)).toBeFocused()
})

for (const on of [true, false])
  test(`one job's action holds up no other job, and its refusal stays${on ? "" : ", with the redesign off"}`, async ({
    page,
  }) => {
    await open(
      page,
      { refuse: { "approve-job": { status: 409, message: "Vector is busy with this job. Try again shortly." } } },
      { on },
    )
    await link(page).click()
    const list = page.getByRole("dialog")
    const slow = (kinds: string[]) =>
      page.evaluate((kinds) => void ((window as unknown as CodiumWindow).__cloud.waits = kinds), kinds)
    const approve = list.getByRole("button", { name: "Approve: open the pull request" })
    await slow(["approve-job", "cancel-job"])
    await approve.click()
    await list.getByRole("button", { name: "Cancel", exact: true }).click()
    await expect.poll(async () => (await calls(page, "cancel-job")).map((call) => call.id)).toEqual([QUEUED_JOB])
    // Its own buttons still wait.
    await approve.click({ force: true })
    expect(await calls(page, "approve-job")).toHaveLength(1)
    await slow(["cancel-job"])
    await expect(list).toContainText("Vector is busy with this job. Try again shortly.")
    await slow([])
    await expect(list).toContainText("Cancelled")
    await expect(list).toContainText("Vector is busy with this job. Try again shortly.")
  })

test("a report returns to this conversation, and its pull request opens on approval", async ({ page }) => {
  await open(page)
  await link(page).click()
  const report = card(page, "Update the docs site’s dependencies")
  await settled(page)
  await report.getByRole("button", { name: "Return report here" }).focus()
  await page.keyboard.press("Enter")
  const returned = report.getByRole("button", { name: "Report connected here" })
  await expect(returned).toHaveAttribute("aria-disabled", "true")
  await expect(returned).toBeFocused()
  await report.getByRole("button", { name: "Approve: open the pull request" }).click()
  await expect(report.getByRole("button", { name: "Open the pull request", exact: true })).toBeFocused()
  expect((await calls(page, "approve-job")).map((call) => call.id)).toEqual([REPORTED_JOB])
  expect((await codium(page)).opened.map((item) => item.url)).toEqual([
    "https://github.com/vector-samples/docs-site/pull/12",
  ])
})

test("the recording's minutes open one at a time", async ({ page }) => {
  await open(page)
  await link(page).click()
  const report = card(page, "Update the docs site’s dependencies")
  const recording = report.getByRole("button", { name: "Recording" })
  await expect(recording).toHaveAttribute("aria-expanded", "false")
  await recording.click()
  await expect(recording).toHaveAttribute("aria-expanded", "true")
  await expect(report.getByRole("button", { name: /^Minute/ })).toHaveText([
    "Minute 1",
    "Minute 2",
    "Minute 3",
    "Minute 4",
  ])
  await report.getByRole("button", { name: "Minute 2" }).click()
  expect((await codium(page)).opened).toMatchObject([
    { kind: "recording", url: expect.stringContaining("/recordings/2") },
  ])
  await recording.click()
  await expect(report.getByRole("button", { name: /^Minute/ })).toHaveCount(0)
})

test("a refusal shows on the job it is about, and an empty or paused queue says so", async ({ page }) => {
  await open(page, {
    refuse: { "approve-job": { status: 409, message: "Vector is busy with this job. Try again shortly." } },
  })
  await link(page).click()
  await card(page, "Update the docs site’s dependencies")
    .getByRole("button", { name: /^Approve/ })
    .click()
  await expect(card(page, "Update the docs site’s dependencies").getByRole("alert")).toHaveText(
    "Vector is busy with this job. Try again shortly.",
  )
  await expect(card(page, "Upgrade the site’s framework on vectordev.ai").getByRole("alert")).toHaveCount(0)
  expect((await codium(page)).opened).toEqual([])
})

test("no jobs yet", async ({ page }) => {
  await open(page, { jobs: [] })
  await link(page).click()
  await expect(jobs(page).getByRole("status")).toHaveText("No jobs yet.")
})

test("a waiting job that is not connected can still be, and a report past its recording has none", async ({ page }) => {
  const [queued, reported] = JOBS
  await open(page, { connected: [], jobs: [queued!, { ...reported!, recording: { segments: 4, until: NOW - 1000 } }] })
  await link(page).click()
  await card(page, "Upgrade the site’s framework").getByRole("button", { name: "Return report here" }).click()
  await expect(card(page, "Upgrade the site’s framework").getByRole("button", { name: /report/i })).toHaveCount(0)
  await expect(card(page, "Update the docs").getByRole("button", { name: "Recording" })).toHaveCount(0)
})

test("Done by Morning in Connections opens the jobs in the new look", async ({ page }) => {
  await open(page)
  await page.goto(new URL("/place/connections", page.url()).href)
  await page.locator('[data-tool="cloud"] button[data-cell="tool"]').click()
  await page.getByRole("button", { name: "Done by Morning", exact: true }).click()
  await expect(jobs(page).locator('[data-slot="job"]')).toHaveCount(2)
  await expect(page.locator('[data-component="hosted-jobs"]')).toHaveCount(0)
})

test("the 80% alert says it once in the app beside the computer's notification", async ({ page }) => {
  await open(page, { chat: true, plan: { left: 0.2 } }, { settings: { codium: { alert80: true } } })
  await page.locator('[data-action="prompt-codium-left"]').click()
  await expect(toast(page)).toContainText("You’ve used 80% of this month’s Codium usage")
  await expect(toast(page)).toContainText("Check your plan in Settings › Usage.")
  expect((await codium(page)).notices.map((item) => item.title)).toEqual(["Vector Codium usage"])
  await page.goBack()
  // The message box under the toasts stays usable while one shows.
  await composer(page).click()
  await expect(composer(page)).toBeFocused()
  await toast(page).getByRole("button", { name: "Dismiss" }).click()
  await expect(page.locator('[data-vxs-codium="mark"]')).toHaveCount(0)
  await page.locator('[data-action="prompt-codium-left"]').click()
  await expect(usage(page)).toContainText("20%")
  await expect(page.locator('[data-vxs-codium="mark"]')).toHaveCount(0)
  expect((await codium(page)).notices).toHaveLength(1)
})

test("the 80% alert comes after a Codium turn, with Settings closed", async ({ page }) => {
  const turns = codiumTurns()
  await page.clock.install()
  await open(page, { chat: true, plan: { left: 0.1 } }, { settings: { codium: { alert80: true } }, turns })
  turns.end()
  // A clock that jumps while the page connects would cost it the news.
  await turns.told()
  await page.waitForTimeout(500)
  // The app waits 15 seconds for the meter; the page hears of the turn some time before.
  await expect(async () => {
    await page.clock.fastForward(16_000)
    await expect(toast(page)).toContainText("You’ve used 80% of this month’s Codium usage", { timeout: 500 })
  }).toPass()
  expect((await codium(page)).notices).toHaveLength(1)
})

test("no alert before 80%, nor with its switch off", async ({ page }) => {
  await open(page, { chat: true, plan: { left: 0.21 } }, { settings: { codium: { alert80: true } } })
  // Its words come under the typing bar from 20 % on: until then Settings and the ring's card say what is left.
  await expect(page.locator('[data-action="prompt-codium-left"]')).toHaveCount(0)
  await page.goto(new URL("/place/settings/usage", page.url()).href)
  await expect(usage(page)).toContainText("21%")
  await expect(page.locator('[data-vxs-codium="mark"]')).toHaveCount(0)
  expect((await codium(page)).notices).toEqual([])
})

test("a used-up month: the plan, the day it renews, and another model", async ({ page }) => {
  await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP })
  await expect(limit(page)).toContainText("You’ve used this month’s Codium")
  await expect(limit(page)).toContainText(
    "Codium Max renews Dec 1. Change plan to keep going now, or pick a model on your own key or a free model.",
  )
})

const others = (page: Page) => page.getByRole("menu", { name: "Models outside your plan" })
const picker = (page: Page) => page.locator('[data-vxs-picker="popover"]')

test("Choose another model offers two models outside the plan, over the message box", async ({ page }) => {
  await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP })
  const choose = limit(page).getByRole("button", { name: "Choose another model" })
  await expect(choose).toHaveAttribute("aria-expanded", "false")
  await choose.focus()
  await page.keyboard.press("Enter")
  await expect(choose).toHaveAttribute("aria-expanded", "true")
  await expect(others(page).getByRole("menuitemradio")).toHaveText([
    "coder-mediumgpu-box",
    "Claude Sonnet 5.5Your API key",
  ])
  await expect(others(page).getByRole("menuitemradio", { checked: true })).toHaveCount(0)
  // Where the board has it: at the right end of the row under the message box, 6 px over it.
  const row = (await page.locator('[data-component="vxs-chip-row"]').boundingBox())!
  const menu = (await others(page).boundingBox())!
  expect(Math.abs(menu.x + menu.width - (row.x + row.width))).toBeLessThan(1)
  expect(Math.abs(row.y - (menu.y + menu.height) - 6)).toBeLessThan(1)
  await page.keyboard.press("Escape")
  await expect(others(page)).toHaveCount(0)
  await expect(choose).toBeFocused()

  await choose.click()
  await others(page).getByRole("menuitemradio", { name: "Claude Sonnet 5.5" }).click()
  await expect(others(page)).toHaveCount(0)
  await expect(page.locator('[data-action="prompt-model"]')).toContainText("Claude Sonnet 5.5")
  await expect(picker(page)).toHaveCount(0)
  await choose.click()
  await expect(others(page).getByRole("menuitemradio", { checked: true })).toHaveText("Claude Sonnet 5.5Your API key")
})

test("Choose another model offers a chat that began under zero data retention only what it may use, once that is off", async ({
  page,
}) => {
  await open(
    page,
    {
      chat: true,
      plan: { left: 0 },
      refused: USED_UP,
    },
    {
      started: true,
      retention: () => ({
        enabled: false,
        models: [
          {
            providerID: "anthropic",
            modelID: "claude-sonnet-5-5",
            name: "Claude Sonnet 5.5",
            status: "needs-agreement",
            refusal: "unattested-provider",
          },
        ],
      }),
    },
  )
  await limit(page).getByRole("button", { name: "Choose another model" }).click()
  const offered = others(page).getByRole("menuitemradio")
  await expect(offered.filter({ hasText: "coder-medium" })).toHaveCount(1)
  await expect(offered.filter({ hasText: "Claude Sonnet 5.5" })).toHaveCount(0)
  // Why it is not there stands in the full list.
  await others(page).getByRole("menuitem", { name: "All models…" }).click()
  await picker(page).getByRole("button", { name: "Not zero data retention (1)" }).click()
  await expect(picker(page).locator('[data-slot="row"][data-off]')).toContainText("Needs your agreement")
})

test("All models… opens the full model picker", async ({ page }) => {
  await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP })
  await limit(page).getByRole("button", { name: "Choose another model" }).click()
  const all = others(page).getByRole("menuitem", { name: "All models…" })
  await expect(all).toHaveAttribute("title", "Opens the model picker")
  await all.click()
  await expect(picker(page)).toBeVisible()
  await expect(others(page)).toHaveCount(0)
  await expect(picker(page).getByRole("textbox", { name: "Search models" })).toBeFocused()
  await page.keyboard.type("sonnet")
  await expect(picker(page).getByRole("textbox", { name: "Search models" })).toHaveValue("sonnet")
})

test("of the free models one that does not train on prompts is offered, and none while today's limit is used", async ({
  page,
}) => {
  await page.clock.install()
  const freeLimit = NOW + 60_000
  await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP, outside: "free", freeLimit })
  const choose = limit(page).getByRole("button", { name: "Choose another model" })
  // Nothing is left to offer, so the button leads to the picker.
  await expect(choose).toHaveAttribute("aria-haspopup", "dialog")
  await page.clock.setFixedTime(freeLimit + 1000)
  await page.clock.fastForward(31_000)
  await expect(choose).toHaveAttribute("aria-haspopup", "true")
  await choose.click()
  await expect(others(page).getByRole("menuitemradio")).toHaveText(["Harbor CodeFree"])
})

test("a free model that may train on prompts says so once the person used it", async ({ page }) => {
  const recent = [{ providerID: "vector", modelID: "sample/north-coder:free" }]
  await open(
    page,
    { chat: true, plan: { left: 0 }, refused: USED_UP, outside: "free" },
    { storage: { "vector.global.dat:model": JSON.stringify({ user: [], recent, variant: {} }) } },
  )
  await limit(page).getByRole("button", { name: "Choose another model" }).click()
  await expect(others(page).getByRole("menuitemradio")).toHaveText([
    "North CoderMay train on your prompts",
    "Harbor CodeFree",
  ])
})

test("a subagent's page has no model to choose: the card keeps Change plan alone", async ({ page }) => {
  await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP })
  await expect(limit(page).getByRole("button")).toHaveText(["Change plan", "Choose another model"])
  await page.goto(page.url().replace(/[^/]+$/, SUBAGENT_ID))
  await expect(composer(page)).toHaveCount(0)
  await expect(limit(page).getByRole("button")).toHaveText(["Change plan"])
  await expect(limit(page)).toContainText("Codium Max renews Dec 1. Change plan to keep going now.")
})

test("without a model outside the plan, Choose another model is the full picker, where one can be connected", async ({
  page,
}) => {
  await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP, outside: "none" })
  await limit(page).getByRole("button", { name: "Choose another model" }).click()
  await expect(picker(page)).toBeVisible()
  await expect(others(page)).toHaveCount(0)
})

test("Change plan opens Settings, Account, with the monthly plans open", async ({ page }) => {
  await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP })
  const change = limit(page).getByRole("button", { name: "Change plan" })
  await expect(change).toHaveAttribute("title", "Opens Settings › Account with Monthly plans open")
  await change.focus()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/\/place\/settings\/account$/)
  await expect(page.getByRole("group", { name: "Monthly plans" })).toBeVisible()
})

test("the card goes once a Codium turn has run, whatever the last answer said", async ({ page }) => {
  const turns = codiumTurns()
  await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP }, { turns })
  await expect(limit(page)).toBeVisible()
  // Bought on the website, so nothing tells the app of it.
  await page.evaluate(() => (window as unknown as CodiumWindow).__codium.plan({ left: 1 }))
  turns.end()
  await expect(limit(page)).toHaveCount(0)
  await expect(page.locator("[data-codium-error]")).toBeVisible()
})

test("the card goes as the renewal passes", async ({ page }) => {
  await page.clock.install()
  await open(page, { chat: true, plan: { left: 0, renewsAt: NOW + 60_000 }, refused: USED_UP })
  await expect(limit(page)).toContainText("renews Dec 9")
  await page.clock.setFixedTime(new Date(NOW + 61_000))
  await page.clock.fastForward(31_000)
  await expect(limit(page)).toHaveCount(0)
  await expect(page.locator("[data-codium-error]")).toBeVisible()
})

test("news of the same account leaves the card and its keyboard alone", async ({ page }) => {
  await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP })
  const change = limit(page).getByRole("button", { name: "Change plan" })
  await change.focus()
  await page.evaluate(() => (window as unknown as CodiumWindow).__codium.account({ left: 0 }))
  await page.waitForTimeout(500)
  await expect(change).toBeFocused()
})

test("someone else's sign-in takes the card before their own month is read", async ({ page }) => {
  await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP })
  await expect(limit(page)).toBeVisible()
  await page.evaluate(() => {
    const page = window as unknown as CodiumWindow & { __hostedPlatform: { vectorAccount: { codium: unknown } } }
    page.__hostedPlatform.vectorAccount.codium = () => new Promise(() => {})
    page.__codium.account({ left: 0 }, "other")
  })
  await expect(limit(page)).toHaveCount(0)
})

test("a planned move to a smaller plan is named, not a renewal", async ({ page }) => {
  await open(page, {
    chat: true,
    plan: { left: 0, scheduled: { id: "vector-50", name: "Pro", at: Date.parse("2027-12-01T12:00:00.000Z") } },
    refused: USED_UP,
  })
  await expect(limit(page)).toContainText("Codium Max switches to Pro on Dec 1. Change plan to keep going now")
})

test("without a plan the turn keeps today's card", async ({ page }) => {
  await open(page, { chat: true, plan: null, refused: USED_UP })
  await expect(page.locator("[data-codium-error]")).toBeVisible()
  await expect(limit(page)).toHaveCount(0)
})

for (const sidebar of [228, 383, 460]) {
  test(`everything fits beside a ${sidebar} px sidebar in a small window`, async ({ page }) => {
    await open(page, { chat: true, plan: { left: 0 }, refused: USED_UP }, { sidebar, width: 1000, height: 640 })
    await expect(limit(page)).toBeVisible()
    expect(await limit(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    const box = (await limit(page).boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(sidebar)
    expect(box.x + box.width).toBeLessThanOrEqual(1000)
  })

  test(`the form and the jobs fit a small window beside a ${sidebar} px sidebar`, async ({ page }) => {
    await open(page, {}, { sidebar, width: 1000, height: 560 })
    await openForm(page)
    const fits = async (dialog: Locator) => {
      const box = (await dialog.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.y).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(1000)
      expect(box.y + box.height).toBeLessThanOrEqual(560)
      expect(await dialog.locator('[data-vxs="dialog-body"]').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
        true,
      )
    }
    await fits(form(page))
    // The foot stays in sight, and what is above it scrolls.
    await expect(form(page).getByRole("button", { name: "Queue it" })).toBeInViewport({ ratio: 1 })
    await form(page).getByRole("button", { name: "Queued jobs and reports" }).click()
    await expect(jobs(page).locator('[data-slot="job"]')).toHaveCount(2)
    await fits(jobs(page))
  })
}

test("with the redesign off nothing here changes", async ({ page }) => {
  const turns = codiumTurns()
  await page.clock.install()
  await open(page, { plan: { left: 0.2 } }, { on: false, settings: { codium: { alert80: true } }, turns })
  // The alert is the computer's notification alone.
  turns.end()
  await turns.told()
  await page.waitForTimeout(500)
  await expect(async () => {
    await page.clock.fastForward(16_000)
    expect((await codium(page)).notices).toHaveLength(1)
  }).toPass()
  await expect(page.locator("[data-vxs-codium]")).toHaveCount(0)
  await page.getByText("Done by Morning: jobs and reports").click()
  await expect(page.locator('[data-component="hosted-jobs"]')).toBeVisible()
  await page.keyboard.press("Escape")
  await page.locator('[data-action="prompt-hosted"]').click()
  await page.getByRole("tab", { name: "Done by Morning" }).click()
  await expect(page.locator('[data-component="hosted-start"]').getByRole("button", { name: "Queue it" })).toBeVisible()
  await expect(page.locator("[data-vxs-codium]")).toHaveCount(0)
})
