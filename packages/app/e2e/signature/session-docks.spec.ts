// The docks above the message box in the Signature shell (U34C): the question, the ask before a tool, the todos, the
// rolled back messages, the stopped subagents, and the two suggestions over the box.
//
// Most of it is about an answer that nobody meant to give. What was on its way to something else (an Enter that sends a
// message, a second click, a held key, an Escape) lands on whatever has just appeared, so an ask takes no answer for
// its first moment, and one that takes another's place starts to wait again. `pressAtOnce` is that early press: it runs
// in the page the moment the ask is there, so a slow machine cannot make it late.
// Run: bunx playwright test e2e/signature/session-docks.spec.ts
import { expect, test, type Locator, type Page } from "@playwright/test"
import { Hands } from "@vectordevai/schema/hands"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
import { installScenario, WARN_ID, type Scenario } from "../tools/signature-scenarios/base"
import docks, { QUESTION_ID, questions, TRIED } from "../tools/signature-scenarios/session-docks"
import { installDoorFixtures } from "./doors-fixture"
import { openEditor, withReadme } from "./editor"
import { seedSignature } from "./flag"

type Options = NonNullable<Parameters<typeof docks>[0]>
type Ask = NonNullable<Options["ask"]>

const busy = { header: true, composer: true, status: "busy" } satisfies Options
const fetchAsk: Ask = {
  permission: "webfetch",
  patterns: ["https://example.com/docs"],
  always: ["https://example.com/*"],
  metadata: {},
}
const commandAsk: Ask = {
  permission: "bash",
  patterns: ["pnpm --filter @vector/core test model-evidence"],
  always: ["pnpm *"],
  metadata: {},
}

const handsAsk: Ask = {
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
/** Three tasks that need not wait for each other: the suggestion to delegate them comes up over the message box. */
const SPLIT = "Run typecheck in parallel; run the app tests; run the packaging dry-run"

/** The app on a session, with what it was asked to do and a way to tell it that something happened. */
async function open(
  page: Page,
  options: Options,
  input: {
    on?: boolean
    width?: number
    height?: number
    sidebar?: number
    zdr?: ZdrStatus
    questions?: unknown[]
    /** A file the code editor can open. */
    readme?: boolean
  } = {},
) {
  const setup: Scenario = input.readme ? withReadme(docks(options)) : docks(options)
  if (input.questions) setup.mock.questions = [{ id: QUESTION_ID, sessionID: WARN_ID, questions: input.questions }]
  if (input.zdr) setup.mock.capabilities = { ...setup.mock.capabilities, zeroDataRetention: true }
  const directory = setup.mock.directory
  const pending: unknown[] = []
  const posts: { path: string; body: unknown }[] = []
  const state = {
    permissions: (setup.mock.permissions as { id: string; sessionID: string }[]).filter(
      (item) => item.sessionID === WARN_ID,
    ),
    questions: (setup.mock.questions ?? []) as { id: string }[],
  }
  setup.mock.permissions = () => state.permissions
  setup.mock.questions = () => state.questions
  const status = { ...(setup.mock.sessionStatus as Record<string, unknown>) }
  setup.mock.sessionStatus = () => status
  setup.mock.events = () => pending.splice(0)
  setup.mock.eventRetry = 50
  page.on("request", (request) => {
    if (request.method() !== "POST") return
    const path = new URL(request.url()).pathname
    if (!/\/(permissions?|question|prompt_async|resume|revert|unrevert|abort)(\/|$)/.test(path)) return
    posts.push({ path, body: request.postDataJSON() })
  })
  await page.setViewportSize({ width: input.width ?? 1520, height: input.height ?? 900 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  if (input.zdr)
    await page.route(/\/zdr(?:\?|$)/, (route) =>
      route.fulfill({ json: input.zdr, headers: { "access-control-allow-origin": "*" } }),
    )
  await seedSignature(page, {
    on: input.on,
    storage: {
      ...setup.storage,
      ...(input.sidebar
        ? { "vector.signature.sidebar.v1": JSON.stringify({ mode: "expanded", width: input.sidebar }) }
        : {}),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const push = (type: string, properties: Record<string, unknown>) =>
    pending.push({ directory, payload: { type, properties } })
  return {
    push,
    posts,
    answers: () => posts.filter((item) => /permission|question/.test(item.path)),
    ask: (id: string, ask: Ask) => {
      const request = { id, sessionID: WARN_ID, ...ask }
      state.permissions = [...state.permissions, request]
      push("permission.asked", request)
    },
    answered: (id: string) => {
      state.permissions = state.permissions.filter((item) => item.id !== id)
      push("permission.replied", { sessionID: WARN_ID, requestID: id })
    },
    question: (id: string) => {
      const request = { id, sessionID: WARN_ID, questions }
      state.questions = [...state.questions, request]
      push("question.asked", request)
    },
    replied: (id: string) => {
      state.questions = state.questions.filter((item) => item.id !== id)
      push("question.replied", { sessionID: WARN_ID, requestID: id })
    },
    /** The turn ends. */
    idle: () => {
      status[WARN_ID] = { type: "idle" }
      push("session.status", { sessionID: WARN_ID, status: { type: "idle" } })
    },
    // Todos that were there before the app knew that the turn still runs are an old turn's, which it puts away: they
    // come once the work line is up, as the agent sends them.
    todos: async () => {
      await expect(page.locator('[data-vxs-composer="work"]')).toBeVisible()
      push("todo.updated", { sessionID: WARN_ID, todos: setup.mock.todos?.(WARN_ID) })
    },
    editor: page.locator('[data-component="session-composer-region"] [data-component="prompt-input"]'),
  }
}

/**
 * Presses every way to answer an ask as soon as the next one is on screen, and once more 300 ms later (the timer runs
 * in the page beside the ask's own, so it is never late). Says afterwards how many buttons it pressed.
 */
async function pressAtOnce(page: Page, text: string) {
  await page.evaluate((text) => {
    const target = window as unknown as { pressed?: number }
    target.pressed = 0
    const find = () => {
      const dock = Array.from(document.querySelectorAll<HTMLElement>("[data-vxs-ask]")).find((item) =>
        item.textContent?.includes(text),
      )
      if (!dock) return
      observer.disconnect()
      press(dock)
      setTimeout(() => press(dock), 300)
    }
    const press = (dock: HTMLElement) => {
      const buttons = Array.from(
        dock.querySelectorAll<HTMLElement>(
          '[data-slot="question-footer"] button, [data-slot="actions"] button, [data-slot="permission-footer-actions"] button',
        ),
      )
      for (const button of buttons) {
        button.focus()
        for (const init of [
          { key: "Escape" },
          { key: "Enter" },
          { key: " " },
          { key: "Enter", metaKey: true },
          { key: "Enter", ctrlKey: true },
        ])
          button.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }))
        button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
        button.click()
      }
      target.pressed! += buttons.length
    }
    const observer = new MutationObserver(find)
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    find()
  }, text)
  return () => page.evaluate(() => (window as unknown as { pressed?: number }).pressed)
}

const armed = (page: Page, text: string) =>
  expect(page.locator("[data-vxs-ask][data-armed]").filter({ hasText: text })).toHaveCount(1)

test("a question: its pages, an answer of one's own, and one reply with all of it", async ({ page }) => {
  const app = await open(page, { ...busy, question: true })
  const dock = page.getByRole("region", { name: "Question from Vector" })
  await expect(dock).toContainText("1 of 2 questions")
  await expect(dock.getByText("Select one answer")).toBeVisible()
  // What the agent put in backticks is code, without the backticks.
  await expect(dock.getByRole("radio").first()).toHaveText("scope-evidence (current)")
  await expect(dock.getByRole("radio").first()).toBeFocused()
  await expect(dock.getByRole("button", { name: "Back" })).toHaveCount(0)
  await armed(page, "1 of 2")

  await page.keyboard.press("ArrowDown")
  await expect(dock.getByRole("radio").nth(1)).toBeFocused()
  await page.keyboard.press("Space")
  await expect(dock.getByRole("radio").nth(1)).toHaveAttribute("aria-checked", "true")
  await dock.getByRole("button", { name: "Next" }).click()

  await expect(dock).toContainText("2 of 2 questions")
  await expect(dock.getByText("Select all answers that apply")).toBeVisible()
  await dock.getByRole("checkbox", { name: "Typecheck" }).click()
  await dock.getByRole("checkbox", { name: "Windows packaging dry-run" }).click()
  await dock.getByRole("checkbox", { name: "Type your own answer" }).click()
  const field = dock.getByRole("textbox", { name: "Your own answer" })
  await expect(field).toBeFocused()
  await page.keyboard.type("The e2e smoke run")

  // A second Enter opens what was typed again: it does not take the answer away.
  const own = dock.getByRole("checkbox", { name: "Type your own answer" })
  await page.keyboard.press("Enter")
  await expect(own).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(field).toBeFocused()
  await expect(own).toHaveAttribute("aria-checked", "true")
  // Its box does.
  await own.locator('[data-slot="mark"]').click()
  await expect(own).toHaveAttribute("aria-checked", "false")
  await own.click()
  await expect(field).toHaveValue("The e2e smoke run")

  // Back and forth keeps every answer.
  await armed(page, "2 of 2")
  await dock.getByRole("button", { name: "Back" }).click()
  await expect(dock.getByRole("radio").nth(1)).toHaveAttribute("aria-checked", "true")
  await dock.getByRole("button", { name: "Questions 2" }).click()
  await expect(field).toHaveValue("The e2e smoke run")
  await expect(dock.getByRole("checkbox", { name: "Typecheck" })).toHaveAttribute("aria-checked", "true")
  await expect(dock.getByRole("checkbox", { name: "App tests" })).toHaveAttribute("aria-checked", "false")

  await armed(page, "2 of 2")
  await dock.getByRole("button", { name: "Submit" }).click()
  await expect.poll(app.answers).toEqual([
    {
      path: `/question/${QUESTION_ID}/reply`,
      body: { answers: [["A new branch from main"], ["Typecheck", "Windows packaging dry-run", "The e2e smoke run"]] },
    },
  ])
  app.replied(QUESTION_ID)
  await expect(dock).toHaveCount(0)
})

test("a question minimizes to its text, and Escape dismisses it", async ({ page }) => {
  const app = await open(page, { ...busy, question: true })
  const dock = page.getByRole("region", { name: "Question from Vector" })
  await dock.getByRole("button", { name: "Minimize question" }).click()
  await expect(dock.getByRole("radio")).toHaveCount(0)
  await expect(dock.getByText("Which branch should the fix go on?")).toBeVisible()
  await dock.getByRole("button", { name: "Restore question" }).click()
  await expect(dock.getByRole("radio")).toHaveCount(3)
  await armed(page, "1 of 2")
  expect(app.answers()).toEqual([])
  await dock.getByRole("radio").first().focus()
  await page.keyboard.press("Escape")
  await expect.poll(app.answers).toEqual([{ path: `/question/${QUESTION_ID}/reject`, body: null }])
  app.replied(QUESTION_ID)
  await expect(dock).toHaveCount(0)
  // The message box takes the focus back.
  await expect(app.editor).toBeFocused()
})

for (const on of [true, false])
  test(`Minimize question by keyboard keeps the keyboard on Restore question${on ? "" : ", with the switch off"}`, async ({
    page,
  }) => {
    await open(page, { ...busy, question: true }, { on })
    await page.getByRole("button", { name: "Minimize question" }).focus()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("button", { name: "Restore question" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("button", { name: "Minimize question" })).toBeVisible()
    await expect(page.getByRole("radio").first()).toBeFocused()
  })

test("Dismiss by keyboard leaves the message box the focus, and a second Enter sends nothing", async ({ page }) => {
  const app = await open(page, { ...busy, question: true })
  const dock = page.getByRole("region", { name: "Question from Vector" })
  await app.editor.click()
  await page.keyboard.type("not yet")
  await armed(page, "1 of 2")
  await dock.getByRole("button", { name: "Dismiss", exact: true }).focus()
  await page.keyboard.press("Enter")
  await expect.poll(app.answers).toEqual([{ path: `/question/${QUESTION_ID}/reject`, body: null }])
  app.replied(QUESTION_ID)
  await expect(app.editor).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(dock).toHaveCount(0)
  await expect(app.editor).toHaveText("not yet")
  expect(app.answers()).toHaveLength(1)
})

test("the shortcut goes on to the next question and then sends", async ({ page }) => {
  const app = await open(page, { ...busy, question: true })
  const dock = page.getByRole("region", { name: "Question from Vector" })
  await armed(page, "1 of 2")
  await dock.getByRole("radio").first().click()
  await page.keyboard.press("ControlOrMeta+Enter")
  await expect(dock).toContainText("2 of 2 questions")
  expect(app.answers()).toEqual([])
  await dock.getByRole("checkbox", { name: "App tests" }).click()
  await dock.getByRole("checkbox", { name: "Type your own answer" }).click()
  await page.keyboard.type("And the smoke run")
  await armed(page, "2 of 2")
  // The first time it does not get through: the field has the focus again.
  const works = await refuse(page, `/question/${QUESTION_ID}/reply`)
  await page.keyboard.press("ControlOrMeta+Enter")
  const field = dock.getByRole("textbox", { name: "Your own answer" })
  await expect(field).toBeEnabled()
  await expect(field).toBeFocused()
  await works()
  app.posts.length = 0
  await armed(page, "2 of 2")
  await page.keyboard.press("ControlOrMeta+Enter")
  await expect.poll(app.answers).toEqual([
    {
      path: `/question/${QUESTION_ID}/reply`,
      body: { answers: [["`scope-evidence` (current)"], ["App tests", "And the smoke run"]] },
    },
  ])
  // Sent from a field, which is off while it is sent: the message box still has the focus afterwards.
  app.replied(QUESTION_ID)
  await expect(dock).toHaveCount(0)
  await expect(app.editor).toBeFocused()
})

test("a question that has just come up takes no answer, and someone who is typing keeps the message box", async ({
  page,
}) => {
  const app = await open(page, { ...busy })
  await app.editor.click()
  await page.keyboard.type("Half a thought")
  app.question("que_live")
  const dock = page.getByRole("region", { name: "Question from Vector" })
  await expect(dock).toBeVisible()
  await expect(app.editor).toBeFocused()
  await page.keyboard.type(" and the rest")
  await expect(app.editor).toHaveText("Half a thought and the rest")
  // The Enter was for the message: it waits under the question instead of answering it.
  await page.keyboard.press("Enter")
  await expect(page.getByRole("region", { name: "Follow-up queue" })).toContainText("Half a thought and the rest")
  await expect(dock).toContainText("1 of 2 questions")
  expect(app.posts).toEqual([])

  app.replied("que_live")
  await expect(dock).toHaveCount(0)
  const pressed = await pressAtOnce(page, "1 of 2 questions")
  app.question("que_second")
  await expect(dock).toBeVisible()
  await expect.poll(pressed).toBe(4)
  await armed(page, "1 of 2")
  await expect(dock).toContainText("1 of 2 questions")
  expect(app.answers()).toEqual([])
})

test("a message sent under a question waits in sight until every ask is answered and the turn ends", async ({
  page,
}) => {
  const app = await open(page, { ...busy, question: true })
  const question = page.getByRole("region", { name: "Question from Vector" })
  const queue = page.getByRole("region", { name: "Follow-up queue" })
  const sent = () => app.posts.filter((item) => item.path.endsWith("/prompt_async"))
  await app.editor.click()
  await page.keyboard.type("Then update the changelog")
  await page.keyboard.press("Enter")
  await expect(queue).toContainText("Then update the changelog")
  await expect(app.editor).toHaveText("")

  // Vector closed and opened again: the message is still there, and still waits.
  await page.reload()
  await expect(question).toBeVisible()
  await expect(queue).toContainText("Then update the changelog")

  // The question is answered, but a permission ask came in behind it, and then the turn still runs.
  app.ask("per_live", fetchAsk)
  await expect(page.getByRole("region", { name: "Permission required" })).toBeVisible()
  app.replied(QUESTION_ID)
  await expect(question).toHaveCount(0)
  app.idle()
  await expect(page.locator('[data-vxs-composer="work"]')).toHaveCount(0)
  await expect(queue).toContainText("Then update the changelog")
  expect(sent()).toEqual([])
  expect(app.answers()).toEqual([])

  // The last answer lets it go, once.
  app.answered("per_live")
  await expect(queue).toHaveCount(0)
  await expect.poll(() => sent().length).toBe(1)
  expect(JSON.stringify(sent()[0]!.body)).toContain("Then update the changelog")
})

test("under a question, a model that zero data retention refuses gets no message, and none waits for it", async ({
  page,
}) => {
  const app = await open(
    page,
    { ...busy, question: true },
    {
      zdr: {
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
      },
    },
  )
  await expect(page.locator('[data-component="zdr-banner"]')).toContainText("Not sent: zero data retention is on")
  await app.editor.click()
  await page.keyboard.type("Then update the changelog")
  await expect(page.locator('[data-action="prompt-submit"]')).toBeDisabled()
  await page.keyboard.press("Enter")
  const notice = page.getByText("Zero data retention is on", { exact: true })
  await expect(notice).toBeVisible()
  // A notice stands clear of the ask: what is asked and its answers stay in sight.
  const dock = (await page.getByRole("region", { name: "Question from Vector" }).boundingBox())!
  await expect
    .poll(async () => page.locator('[data-vxs="toast-region"]').evaluate((el) => el.getBoundingClientRect().bottom))
    .toBeLessThan(dock.y)
  // So does "Workflow started", the wide one.
  await notice.evaluate((el) =>
    el.closest('[data-vxs="toast"]')!.firstElementChild!.setAttribute("data-vxs-workflow-started", ""),
  )
  await expect
    .poll(async () => page.locator('[data-vxs="toast-region"]').evaluate((el) => el.getBoundingClientRect().bottom))
    .toBeLessThan(dock.y)
  await expect(app.editor).toHaveText("Then update the changelog")
  await expect(page.getByRole("region", { name: "Follow-up queue" })).toHaveCount(0)
  expect(app.posts).toEqual([])
})

test("while an ask waits, a notice keeps clear of it, and of a dialog at the top of the window", async ({ page }) => {
  await installDoorFixtures(page, { toast: true })
  await open(page, { ...busy, question: true })
  const question = page.getByRole("region", { name: "Question from Vector" })
  await expect(question).toBeVisible()
  await page.evaluate(() => {
    ;(globalThis as unknown as { showVxsToast(options: Record<string, unknown>): void }).showVxsToast({
      title: "Update failed",
      persistent: true,
    })
    const dialog = document.createElement("div")
    dialog.setAttribute("role", "dialog")
    dialog.style.cssText = "position:fixed;left:400px;right:20px;top:20px;height:240px;z-index:300"
    document.body.append(dialog)
  })
  const box = () => page.locator('[data-vxs="toast"]').evaluate((el) => el.getBoundingClientRect().toJSON())
  await expect.poll(async () => (await box()).top).toBeGreaterThanOrEqual(260)
  expect((await box()).bottom).toBeLessThanOrEqual((await question.boundingBox())!.y)
})

test("a command after computer use is shown once, with the reason it asks", async ({ page }) => {
  const reason = "This conversation used your computer. Check this command before it runs; text on screen can"
  const app = await open(page, {
    ...busy,
    ask: {
      permission: "bash",
      patterns: ["git push", "#after-screen git push"],
      always: [],
      metadata: { command: "cd ../site && git push", reason: `${reason} influence the agent.` },
    },
  })
  const dock = page.getByRole("region", { name: "Permission required" })
  await expect(dock.locator('[data-slot="command"]')).toHaveText(["cd ../site && git push"])
  await expect(dock).toContainText(reason)
  await expect(dock.getByRole("button")).toHaveText(["Deny", "Allow once"])
  // A screen reader hears the whole command and the reason, and neither says the engine's marker.
  const said = page.getByRole("alert").filter({ hasText: "cd ../site && git push" })
  await expect(said).toContainText(reason)
  await expect(page.getByText("#after-screen")).toHaveCount(0)
  expect(app.answers()).toEqual([])
})

for (const item of [
  { name: "a tool", ask: fetchAsk, text: "https://example.com/docs" },
  { name: "a command", ask: commandAsk, text: "pnpm --filter @vector/core test model-evidence" },
])
  test(`the ask before ${item.name}: focus, Escape, a held key, a letter, and one answer`, async ({ page }) => {
    const app = await open(page, { ...busy, ask: item.ask })
    const dock = page.getByRole("region", { name: "Permission required" })
    await expect(dock).toContainText(item.text)
    const deny = dock.getByRole("button", { name: "Deny" })
    const once = dock.getByRole("button", { name: "Allow once" })
    await expect(deny).toBeFocused()
    await armed(page, item.text)

    // Escape answers nothing.
    await page.keyboard.press("Escape")
    await expect(dock).toBeVisible()
    // A key held down answers nothing: only its first press is one, and that was for something else.
    for (const key of ["Enter", "Space"]) {
      await app.editor.focus()
      await page.keyboard.down(key)
      await once.focus()
      await page.keyboard.down(key)
      await page.keyboard.up(key)
    }
    // What is typed at the ask is for the message box.
    await page.keyboard.type("also check the labels")
    await expect(app.editor).toBeFocused()
    await expect(app.editor).toHaveText("also check the labels")
    expect(app.answers()).toEqual([])

    await once.focus()
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await expect
      .poll(app.answers)
      .toEqual([{ path: `/session/${WARN_ID}/permissions/per_tool`, body: { response: "once" } }])
    app.answered("per_tool")
    await expect(dock).toHaveCount(0)
    await expect(app.editor).toBeFocused()
  })

test("Tab and Enter that were meant for the place the focus came from answer nothing", async ({ page }) => {
  const app = await open(page, { ...busy })
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  app.ask("per_live", fetchAsk)
  const dock = page.getByRole("region", { name: "Permission required" })
  await expect(dock.getByRole("button", { name: "Deny" })).toBeFocused()
  // The keys go down in the page beside the ask's own timer, so they are never late.
  await page.evaluate(() => {
    const ask = document.querySelector("[data-vxs-ask]")!
    const press = (key: string) =>
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
    press("Tab")
    const always = ask.querySelectorAll<HTMLElement>('[data-slot="permission-footer-actions"] button')[1]!
    always.focus()
    if (press("Enter")) always.click()
  })
  await armed(page, "https://example.com/docs")
  expect(app.answers()).toEqual([])
  // Once it can be answered, the keyboard does it alone.
  await dock.getByRole("button", { name: "Deny" }).focus()
  await page.keyboard.press("Tab")
  await expect(dock.getByRole("button", { name: "Allow always" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect
    .poll(app.answers)
    .toEqual([{ path: `/session/${WARN_ID}/permissions/per_live`, body: { response: "always" } }])
})

test("a second ask waits behind the first, and the click that answered the first cannot answer it", async ({
  page,
}) => {
  const app = await open(page, { ...busy, ask: fetchAsk })
  const dock = page.getByRole("region", { name: "Permission required" })
  const once = dock.getByRole("button", { name: "Allow once" })
  await armed(page, "https://example.com/docs")
  await once.focus()
  app.ask("per_two", { ...fetchAsk, patterns: ["https://example.com/other"] })
  // The first ask stays, and so does the focus.
  await expect(page.locator('[data-vxs-ask="permission"]')).toHaveCount(1)
  await expect(dock).toContainText("https://example.com/docs")
  await expect(once).toBeFocused()

  const pressed = await pressAtOnce(page, "https://example.com/other")
  await once.click()
  await expect.poll(() => app.answers().length).toBe(1)
  app.answered("per_tool")
  await expect(dock).toContainText("https://example.com/other")
  await expect.poll(pressed).toBe(6)
  await armed(page, "https://example.com/other")
  expect(app.answers()).toEqual([{ path: `/session/${WARN_ID}/permissions/per_tool`, body: { response: "once" } }])

  await dock.getByRole("button", { name: "Deny" }).click()
  await expect
    .poll(() => app.answers().at(-1))
    .toEqual({
      path: `/session/${WARN_ID}/permissions/per_two`,
      body: { response: "reject" },
    })
})

for (const press of ["Space", "finger"])
  test(`a ${press} that went down too early answers nothing when it comes up later`, async ({ page }) => {
    const app = await open(page, { ...busy })
    // It goes down in the page the moment the ask is there. The browser clicks when it comes up.
    await page.evaluate((press) => {
      const observer = new MutationObserver(() => {
        const button = document.querySelector<HTMLElement>('[data-slot="permission-footer-actions"] button:last-child')
        if (!button) return
        observer.disconnect()
        const box = button.getBoundingClientRect()
        const under = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        if (press === "finger") under?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
        if (press === "Space")
          button.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))
      })
      observer.observe(document.body, { childList: true, subtree: true })
    }, press)
    app.ask("per_live", fetchAsk)
    await armed(page, "https://example.com/docs")
    const dock = page.getByRole("region", { name: "Permission required" })
    await dock.getByRole("button", { name: "Allow once" }).evaluate((el) => (el as HTMLElement).click())
    // The next press is a new one, by someone who went to the button, and the only answer.
    await dock.getByRole("button", { name: "Allow always" }).focus()
    await page.keyboard.press("Shift+Tab")
    await expect(dock.getByRole("button", { name: "Deny" })).toBeFocused()
    await page.keyboard.press("Space")
    await expect
      .poll(app.answers)
      .toEqual([{ path: `/session/${WARN_ID}/permissions/per_live`, body: { response: "reject" } }])
  })

test("a command ask that takes a tool ask's place starts to wait again", async ({ page }) => {
  const app = await open(page, { ...busy, ask: fetchAsk })
  await armed(page, "https://example.com/docs")
  const pressed = await pressAtOnce(page, "model-evidence")
  app.ask("per_command", commandAsk)
  // Answered somewhere else, in another window for example.
  app.answered("per_tool")
  await expect.poll(pressed).toBe(6)
  await armed(page, "model-evidence")
  expect(app.answers()).toEqual([])
})

for (const item of [
  { name: "a tool ask", ask: fetchAsk },
  { name: "a command ask", ask: commandAsk },
])
  test(`someone answering a question keeps the focus when ${item.name} arrives`, async ({ page }) => {
    const app = await open(page, { ...busy, question: true })
    const second = page.getByRole("region", { name: "Question from Vector" }).getByRole("radio").nth(1)
    await second.click()
    app.ask("per_live", item.ask)
    await armed(page, item.ask.patterns[0]!)
    await expect(second).toBeFocused()
    expect(app.answers()).toEqual([])
  })

/** The engine answers a reply sent to `path` with an error, until the function this gives is called: it checks that. */
async function refuse(page: Page, path: string) {
  const count = { refused: 0 }
  const match = (url: URL) => url.pathname === path
  await page.route(match, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    count.refused++
    return route.fulfill({ status: 500, json: {}, headers: { "access-control-allow-origin": "*" } })
  })
  return async () => {
    expect(count.refused).toBe(1)
    await page.unroute(match)
  }
}

/**
 * Presses a button and then goes on pressing on that spot, as a second click does, until 300 ms after a button of an
 * ask that reads `onto` first lay there. It runs in the page beside the ask's own timer, so it is never late. Says how
 * often it pressed that button: 0 when none came there in ten seconds.
 */
function clickOnto(target: Locator, onto: string, height = 0.5) {
  return target.evaluate(
    (el, input) =>
      new Promise<number>((done) => {
        const box = el.getBoundingClientRect()
        const spot = { clientX: box.x + box.width / 2, clientY: box.y + box.height * input.height }
        const landed = { count: 0 }
        const press = () => {
          const button = document
            .elementFromPoint(spot.clientX, spot.clientY)
            ?.closest<HTMLElement>("[data-vxs-ask] button")
          if (button?.textContent?.trim() !== input.onto) return
          if (!landed.count++) setTimeout(() => (clearInterval(timer), done(landed.count)), 300)
          button.dispatchEvent(new PointerEvent("pointerdown", { ...spot, bubbles: true }))
          button.click()
        }
        const timer = setInterval(press, 20)
        setTimeout(() => (clearInterval(timer), done(landed.count)), 10_000)
        el.dispatchEvent(new PointerEvent("pointerdown", { ...spot, bubbles: true }))
        ;(el as HTMLElement).click()
        press()
      }),
    { onto, height },
  )
}

// The docks stand on the bottom edge: when one below an ask goes, the ask slides down, its buttons under the pointer.
for (const item of [
  { name: "a tool", ask: fetchAsk, text: "https://example.com/docs", allow: "Allow once" },
  { name: "a command", ask: commandAsk, text: "model-evidence", allow: "Allow once" },
  { name: "the computer", ask: handsAsk, text: "Notes", allow: "Allow" },
])
  test(`the ask before ${item.name} slides under the pointer, and a second click does not answer it`, async ({
    page,
  }) => {
    const app = await open(page, { ...busy, ask: item.ask, queue: "waiting" })
    const remove = page.getByRole("button", { name: "Remove from queue" })
    await armed(page, item.text)
    expect(await clickOnto(remove.first(), item.allow, 0.25)).toBeGreaterThan(1)
    await expect(remove).toHaveCount(1)
    expect(app.answers()).toEqual([])

    await remove.click()
    await expect(remove).toHaveCount(0)
    await app.editor.click()
    await page.keyboard.type(SPLIT)
    const notNow = page.getByRole("button", { name: "Not now" })
    await expect(notNow).toBeVisible()
    await armed(page, item.text)
    expect(await clickOnto(notNow, item.allow)).toBeGreaterThan(1)
    await armed(page, item.text)
    expect(app.answers()).toEqual([])

    // Standing still again, one click is an answer.
    await page.getByRole("button", { name: item.allow, exact: true }).click()
    await expect.poll(() => app.answers().length).toBe(1)
  })

test("a question turns its page or slides under the pointer, and a second click does not send it", async ({ page }) => {
  const app = await open(page, { ...busy, question: true, ask: commandAsk })
  const question = page.getByRole("region", { name: "Question from Vector" })
  await armed(page, "1 of 2")
  // Next and Submit are one button in one place.
  expect(await clickOnto(question.getByRole("button", { name: "Next" }), "Submit")).toBeGreaterThan(1)
  await armed(page, "2 of 2")
  expect(app.answers()).toEqual([])

  // The command is allowed, its ask goes, and the question's Submit is where Allow once was.
  await armed(page, "model-evidence")
  const landed = clickOnto(page.getByRole("button", { name: "Allow once" }), "Submit")
  await expect.poll(() => app.answers().length).toBe(1)
  app.answered("per_tool")
  expect(await landed).toBeGreaterThan(1)
  await armed(page, "2 of 2")
  expect(app.answers()).toEqual([{ path: `/session/${WARN_ID}/permissions/per_tool`, body: { response: "once" } }])
})

// The mode menu reaches over an ask when a dock stands between the ask and the box, and closes with a click on a row.
for (const pointer of [
  { type: "mouse", apart: 4 },
  { type: "touch", apart: 20 },
])
  test(`a menu closes over an ask, and a second press there answers nothing (${pointer.type})`, async ({ page }) => {
    const app = await open(page, { ...busy, ask: commandAsk })
    await armed(page, "model-evidence")
    const always = page.getByRole("button", { name: "Allow always" })
    await always.evaluate(async (el, pointer) => {
      const box = el.getBoundingClientRect()
      const row = document.createElement("button")
      row.style.cssText = `position:fixed;left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px;z-index:9999`
      row.onclick = () => row.remove()
      document.body.append(row)
      const press = (target: HTMLElement, clientX: number) => {
        const spot = { clientX, clientY: box.y + box.height / 2, pointerType: pointer.type, bubbles: true }
        target.dispatchEvent(new PointerEvent("pointerdown", spot))
        target.click()
      }
      press(row, box.x + box.width / 2)
      await new Promise((done) => setTimeout(done, 100))
      press(el as HTMLElement, box.x + box.width / 2 + pointer.apart)
    }, pointer)
    await expect(always).toBeEnabled()
    expect(app.answers()).toEqual([])
    // Someone who comes from elsewhere is heard at once.
    await app.editor.click()
    await always.click()
    await expect
      .poll(app.answers)
      .toEqual([{ path: `/session/${WARN_ID}/permissions/per_tool`, body: { response: "always" } }])
  })

test("an ask that slides down slowly, or goes sideways with the window, starts to wait again", async ({ page }) => {
  await open(page, { ...busy, ask: fetchAsk })
  const region = page.locator('[data-component="session-composer-region"]')
  await region.evaluate((el) => el.style.setProperty("margin-bottom", "60px", "important"))
  await page.waitForTimeout(100)
  await armed(page, "https://example.com/docs")
  // Half a pixel a frame: no single step is a move.
  const waited = await region.evaluate(
    (el) =>
      new Promise<boolean>((done) => {
        const ask = document.querySelector("[data-vxs-ask]")!
        const step = (left: number) => {
          if (!ask.hasAttribute("data-armed")) return done(true)
          if (left < 0) return done(false)
          el.style.setProperty("margin-bottom", `${left}px`, "important")
          requestAnimationFrame(() => step(left - 0.5))
        }
        step(60)
      }),
  )
  expect(waited).toBe(true)

  await armed(page, "https://example.com/docs")
  const stopped = page.evaluate(
    () =>
      new Promise<void>((done) =>
        new MutationObserver((_, observer) => {
          observer.disconnect()
          done()
        }).observe(document.querySelector("[data-vxs-ask]")!, { attributeFilter: ["data-armed"] }),
      ),
  )
  await page.setViewportSize({ width: 1480, height: 900 })
  await stopped
  await armed(page, "https://example.com/docs")
})

for (const item of [
  { name: "a tool", ask: fetchAsk },
  { name: "a command", ask: commandAsk },
])
  test(`the ask before ${item.name} leaves the focus in the message box, also when that is empty`, async ({ page }) => {
    const app = await open(page, { ...busy })
    await app.editor.click()
    app.ask("per_live", item.ask)
    await armed(page, item.ask.patterns[0]!)
    await expect(app.editor).toBeFocused()
    // The next message starts with a Space and is sent with Enter: neither refuses anything.
    await page.keyboard.press("Space")
    await page.keyboard.press("Enter")
    await page.keyboard.type("next, check the labels")
    await expect(app.editor).toContainText("next, check the labels")
    expect(app.answers()).toEqual([])
    // Said once, by the region around the docks.
    await expect(page.getByRole("alert").filter({ hasText: "Permission required" })).toHaveCount(1)
    await expect(page.locator("[data-vxs-ask]").getByRole("alert")).toHaveCount(0)
    await page.getByRole("button", { name: "Allow once" }).focus()
    await page.keyboard.press("Enter")
    await expect.poll(() => app.answers().length).toBe(1)
  })

test("a question is said once, with its words, whoever has the focus", async ({ page }) => {
  const app = await open(page, { ...busy })
  const said = page.getByRole("alert").filter({ hasText: "Which branch should the fix go on?" })
  await app.editor.fill("A draft")
  app.question("que_said")
  await armed(page, "Which branch should the fix go on?")
  await expect(said).toHaveText("Question from Vector: Which branch should the fix go on?")
  await expect(app.editor).toBeFocused()
  app.replied("que_said")
  await expect(said).toHaveCount(0)
})

test("an ask that comes under an open menu is said once the menu is closed", async ({ page }) => {
  const app = await open(page, { ...busy })
  const more = page.getByRole("button", { name: "More options" })
  await more.focus()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("menuitem").first()).toBeFocused()
  app.ask("per_live", commandAsk)
  await armed(page, commandAsk.patterns[0]!)
  // The menu hides the page from a screen reader, so nothing said there would be heard.
  const said = page.locator('[role="alert"]').filter({ hasText: "Permission required" })
  await expect(said).toHaveCount(0)
  await expect(page.getByRole("menuitem").first()).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(said).toHaveCount(1)
  await expect(more).toBeFocused()
  expect(app.answers()).toEqual([])
})

for (const [name, ask] of [
  ["a command", commandAsk],
  ["a tool", fetchAsk],
] as const)
  test(`the ask before ${name} takes the focus from nobody else: not from a control, not from a reader`, async ({
    page,
  }) => {
    const app = await open(page, { ...busy }, { height: 600 })
    const reader = page.locator("[data-vector-session-conversation] .scroll-view__viewport").first()
    for (const place of [page.locator('[data-vxs-tool="tasks"]'), reader]) {
      await place.focus()
      app.ask("per_use", ask)
      await armed(page, ask.patterns[0]!)
      await expect(place).toBeFocused()
      app.answered("per_use")
      await expect(page.locator("[data-vxs-ask]")).toHaveCount(0)
    }
    // Space turns the reader's page. On Deny it would have denied.
    app.ask("per_read", ask)
    await armed(page, ask.patterns[0]!)
    await page.keyboard.press("Space")
    await page.waitForTimeout(300)
    expect(app.answers()).toEqual([])
    app.answered("per_read")
    await expect(page.locator("[data-vxs-ask]")).toHaveCount(0)
    // With the focus nowhere, the keyboard is led to the ask.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    app.ask("per_free", ask)
    await armed(page, ask.patterns[0]!)
    const deny = page.getByRole("button", { name: "Deny" })
    await expect(deny).toBeFocused()
    // A Space still meant for reading does not deny. Once the person has moved in the ask, it is a key like any other.
    await page.keyboard.press("Space")
    await page.waitForTimeout(300)
    expect(app.answers()).toEqual([])
    await expect(deny).toBeFocused()
    await page.keyboard.press("Tab")
    await page.keyboard.press("Shift+Tab")
    await expect(deny).toBeFocused()
    await page.keyboard.press("Space")
    await expect
      .poll(app.answers)
      .toEqual([{ path: `/session/${WARN_ID}/permissions/per_free`, body: { response: "reject" } }])
  })

test("an ask does not take the keyboard from a button that its own press turned off", async ({ page }) => {
  const app = await open(page, { ...busy })
  const button = page.locator('[data-vxs-tool="tasks"]')
  await button.focus()
  // As Forward does with nothing ahead any more: the browser then says that nobody has the keyboard.
  await button.evaluate((element: HTMLButtonElement) => (element.disabled = true))
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true)
  app.ask("per_off", commandAsk)
  await armed(page, commandAsk.patterns[0]!)
  const deny = page.getByRole("button", { name: "Deny" })
  await expect(deny).toBeVisible()
  await expect(deny).not.toBeFocused()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  expect(app.answers()).toEqual([])
})

for (const [name, keys] of [
  ["the search palette, with a Tab in it", ["Meta+k", "Tab", "Escape"]],
  ["a Ctrl+Tab", ["Control+Tab"]],
] as const)
  test(`Space on a Deny that took the focus by itself answers nothing after ${name}`, async ({ page }) => {
    const app = await open(page, { ...busy })
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    app.ask("per_live", commandAsk)
    await armed(page, commandAsk.patterns[0]!)
    const deny = page.getByRole("button", { name: "Deny" })
    await expect(deny).toBeFocused()
    for (const key of keys) {
      await page.keyboard.press(key)
      if (key === "Meta+k") await expect(page.getByRole("dialog")).toBeVisible()
      await page.waitForTimeout(300)
    }
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(deny).toBeFocused()
    await page.keyboard.press("Space")
    await page.waitForTimeout(300)
    expect(app.answers()).toEqual([])
    await expect(page.locator("[data-vxs-ask]")).toHaveCount(1)
  })

test("Space answers on a button that got the focus some other way, as from a screen reader", async ({ page }) => {
  const app = await open(page, { ...busy, ask: fetchAsk })
  await armed(page, "https://example.com/docs")
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.getByRole("button", { name: "Allow once" }).focus()
  await page.keyboard.press("Space")
  await expect.poll(() => app.answers().map((item) => item.body)).toEqual([{ response: "once" }])
})

test("Tab into an ask from nowhere, then Space, answers it", async ({ page }) => {
  const app = await open(page, { ...busy, ask: fetchAsk })
  await armed(page, "https://example.com/docs")
  // The place is kept, the focus is not: Tab goes on from there.
  await page.getByRole("button", { name: "Deny" }).focus()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press("Tab")
  await expect(page.getByRole("button", { name: "Allow always" })).toBeFocused()
  await page.keyboard.press("Space")
  await expect.poll(() => app.answers().map((item) => item.body)).toEqual([{ response: "always" }])
})

test("a question leaves the focus on the buttons around the message box", async ({ page }) => {
  const app = await open(page, { ...busy })
  const region = page.locator('[data-component="session-prompt-dock"]')
  const said = "Which branch should the fix go on?"
  // An Enter meant for Stop would have picked an answer.
  const stop = region.getByRole("button", { name: "Stop", exact: true })
  await stop.focus()
  app.question("que_stop")
  await armed(page, said)
  await expect(stop).toBeFocused()
  app.replied("que_stop")
  await expect(page.locator("[data-vxs-ask]")).toHaveCount(0)
  await app.editor.fill("A half-written message")
  const chip = region.getByRole("button", { name: /^Model: / })
  await chip.focus()
  app.question("que_chip")
  await armed(page, said)
  await expect(chip).toBeFocused()
})

test("an ask beside the code editor leaves the keyboard with someone who writes code", async ({ page }) => {
  const app = await open(page, { ...busy }, { readme: true })
  const editor = await openEditor(page)
  await editor.locator(".view-line", { hasText: "Hello" }).click()
  const line = editor.locator(".view-line").filter({ hasText: "Hello" })
  await page.keyboard.type(" one")
  await expect(line).toContainText("one")
  app.question("que_code")
  await armed(page, "Which branch should the fix go on?")
  await page.keyboard.type(" two")
  await expect(line).toContainText("two")
  app.replied("que_code")
  await expect(page.locator("[data-vxs-ask]")).toHaveCount(0)
  app.ask("per_code", commandAsk)
  await armed(page, commandAsk.patterns[0]!)
  await page.keyboard.type(" three")
  await expect(line).toContainText("three")
  expect(app.answers()).toEqual([])
})

test("an ask nobody can see, as with the editor's agent column closed, leaves the focus where it is", async ({
  page,
}) => {
  const app = await open(page, { ...busy })
  await app.editor.click()
  await page.keyboard.type("/codespace")
  await expect(page.getByRole("listbox")).toBeVisible()
  await page.keyboard.press("Enter")
  await page.getByRole("button", { name: "Hide Vector Agent" }).click()
  await expect(app.editor).not.toBeInViewport()
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
  for (const ask of [commandAsk, fetchAsk]) {
    app.ask("per_live", ask)
    await armed(page, ask.patterns[0]!)
    await expect(page.locator("[data-vxs-ask] button").first()).not.toBeFocused()
    await page.keyboard.press("Enter")
    app.answered("per_live")
    await expect(page.locator("[data-vxs-ask]")).toHaveCount(0)
  }
  expect(app.answers()).toEqual([])
})

/** The Help drawer, which lies over the right of the chat and is no dialog, so Tab goes on to what is under it. */
async function openHelp(page: Page) {
  await page.locator("[data-vector-nav-footer]").getByRole("button", { name: "Help", exact: true }).click()
  await page.getByRole("menuitem", { name: "Docs", exact: true }).click()
  const help = page.getByRole("complementary", { name: "Help", exact: true })
  await expect(help.getByRole("textbox", { name: "Ask about Vector" })).toBeFocused()
  return help
}

// `middle`: Help covers the middle of the button too, not its end alone.
for (const [name, key, ask, width, middle] of [
  ["a command", "Enter", commandAsk, 1476, true],
  ["a command", "Space", commandAsk, 1476, true],
  ["a tool", "Enter", fetchAsk, 1476, true],
  ["a tool", "Space", fetchAsk, 1476, true],
  ["a command half", "Enter", commandAsk, 1556, false],
] as const)
  test(`${key} on an answer to ${name} that Help covers shows the button and answers nothing`, async ({ page }) => {
    const app = await open(page, { ...busy, ask }, { width })
    await armed(page, ask.patterns[0]!)
    const help = await openHelp(page)
    const allow = page.getByRole("button", { name: "Allow always" })
    const edge = (await help.boundingBox())!.x
    const under = (await allow.boundingBox())!
    expect(edge).toBeLessThan(under.x + under.width - 5)
    expect(edge < under.x + under.width / 2).toBe(middle)
    await page.getByRole("button", { name: "Deny" }).focus()
    await page.keyboard.press("Tab")
    await expect(allow).toBeFocused()
    await page.keyboard.press(key)
    await expect(help).toHaveCount(0)
    await expect(allow).toBeFocused()
    // A second press right after it was for the same thing.
    await page.keyboard.press(key)
    await page.waitForTimeout(300)
    expect(app.answers()).toEqual([])
    await armed(page, ask.patterns[0]!)
    await page.keyboard.press(key)
    await expect.poll(() => app.answers().map((item) => item.body)).toEqual([{ response: "always" }])
  })

test("Space held on an answer that Help covers answers nothing when it is let go", async ({ page }) => {
  const app = await open(page, { ...busy, ask: commandAsk })
  await armed(page, commandAsk.patterns[0]!)
  const help = await openHelp(page)
  await page.getByRole("button", { name: "Allow always" }).focus()
  await page.keyboard.down("Space")
  await expect(help).toHaveCount(0)
  await armed(page, commandAsk.patterns[0]!)
  await page.keyboard.up("Space")
  await page.waitForTimeout(300)
  expect(app.answers()).toEqual([])
})

test("what stays over the edge of an answer takes no press from it", async ({ page }) => {
  const app = await open(page, { ...busy, ask: commandAsk })
  await armed(page, commandAsk.patterns[0]!)
  const once = page.getByRole("button", { name: "Allow once" })
  // Nothing of the app does this at these sizes. Whatever may one day, Enter must not be lost over and over.
  await once.evaluate((button) => {
    const rect = button.getBoundingClientRect()
    const over = document.createElement("div")
    over.style.cssText = `position:fixed;z-index:2147483647;left:${rect.x - 20}px;top:${rect.y - 5}px;width:35px;height:${rect.height + 10}px;background:#000`
    document.body.append(over)
  })
  await once.focus()
  await page.keyboard.press("Enter")
  await expect.poll(() => app.answers().map((item) => item.body)).toEqual([{ response: "once" }])
})

test("the shortcut on a Submit that Help covers sends no answer", async ({ page }) => {
  const app = await open(page, busy, {
    questions: [{ header: "Order", question: "Which first?", options: [{ label: "One", description: "" }] }],
  })
  await armed(page, "Which first?")
  const help = await openHelp(page)
  await page.getByRole("button", { name: "Submit" }).focus()
  await page.keyboard.press("ControlOrMeta+Enter")
  await expect(help).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(app.answers()).toEqual([])
})

test("Deny on an ask to use the computer that Help covers is shown first too", async ({ page }) => {
  const app = await open(page, { ...busy, ask: handsAsk }, { width: 1013, height: 600 })
  await armed(page, "Notes")
  const help = await openHelp(page)
  const deny = page.locator("[data-vxs-ask]").getByRole("button", { name: "Deny" })
  await deny.focus()
  await page.keyboard.press("Enter")
  await expect(help).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(app.answers()).toEqual([])
  await armed(page, "Notes")
  await page.keyboard.press("Enter")
  await expect.poll(() => app.answers().map((item) => item.body)).toEqual([{ reply: "reject" }])
})

for (const off of [
  { name: "mouse button let go beside it", type: "pointerup" },
  { name: "finger that slid away", type: "pointercancel" },
])
  test(`an early press is forgotten: a ${off.name}`, async ({ page }) => {
    const app = await open(page, { ...busy, ask: fetchAsk })
    await armed(page, "https://example.com/docs")
    // A move starts the wait again, and the press is in it.
    await page
      .locator('[data-component="session-composer-region"]')
      .evaluate((el) => el.style.setProperty("margin-bottom", "40px", "important"))
    await page.getByRole("button", { name: "Allow once" }).evaluate(
      (el, type) =>
        new Promise<void>((done) => {
          el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))
          // The browser tells the button that a finger has left it, and the page that a mouse was let go there.
          const target = type === "pointercancel" ? el : document.body
          target.dispatchEvent(new PointerEvent(type, { bubbles: true }))
          // As soon as the ask can be answered, a screen reader clicks: that comes without a press.
          const ask = el.closest("[data-vxs-ask]")!
          new MutationObserver((_, observer) => {
            if (!ask.hasAttribute("data-armed")) return
            observer.disconnect()
            ;(el as HTMLElement).click()
            done()
          }).observe(ask, { attributeFilter: ["data-armed"] })
        }),
      off.type,
    )
    await expect.poll(() => app.answers().length).toBe(1)
  })

test("a research plan that has just come up starts nothing", async ({ page }) => {
  const app = await open(page, { ...busy })
  const plan = {
    question: "How much do heat pumps cut heating bills in cold climates?",
    subquestions: ["What did field studies measure?"],
    scope: "web+brain",
    depth: "focused",
    prefer_domains: [],
  }
  const tool = { messageID: "msg_1001_assistant", callID: "call_plan" }
  app.push("message.part.updated", {
    sessionID: WARN_ID,
    part: {
      id: "prt_plan",
      sessionID: WARN_ID,
      type: "tool",
      tool: "research_plan",
      ...tool,
      state: {
        status: "running",
        input: plan,
        title: "Research plan",
        metadata: { plan },
        time: { start: Date.now() },
      },
    },
  })
  const pressed = await pressAtOnce(page, "Research plan")
  app.push("question.asked", {
    id: QUESTION_ID,
    sessionID: WARN_ID,
    questions: [{ header: "Plan", question: "Start this research?", options: [{ label: "Start", description: "" }] }],
    tool,
  })
  await expect.poll(pressed).toBeGreaterThan(2)
  await armed(page, "Research plan")
  expect(app.answers()).toEqual([])
  await page
    .locator("[data-vxs-ask]")
    .getByRole("button", { name: /^Start/ })
    .last()
    .click()
  await expect.poll(() => app.answers().length).toBe(1)
})

test("back at the window, the key that was still for the other one answers nothing", async ({ page }) => {
  const app = await open(page, { ...busy, ask: fetchAsk })
  const deny = page.getByRole("button", { name: "Deny" })
  await expect(deny).toBeFocused()
  await armed(page, "https://example.com/docs")
  await page.getByRole("button", { name: "Allow once" }).evaluate((el) => {
    window.dispatchEvent(new Event("focus"))
    if (el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })))
      (el as HTMLElement).click()
  })
  expect(app.answers()).toEqual([])
  await page.waitForTimeout(800)
  await deny.press("Enter")
  await expect
    .poll(app.answers)
    .toEqual([{ path: `/session/${WARN_ID}/permissions/per_tool`, body: { response: "reject" } }])
})

for (const item of [
  { name: "a tool", ask: fetchAsk, text: "https://example.com/docs" },
  { name: "a command", ask: commandAsk, text: "model-evidence" },
])
  test(`the ask before ${item.name}: the focus after an answer, after a failed one, and in another field`, async ({
    page,
  }) => {
    const app = await open(page, { ...busy, ask: item.ask })
    const once = page.getByRole("button", { name: "Allow once" })
    await armed(page, item.text)
    // Typed with the focus nowhere, a letter is for the message box here too.
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
    await page.keyboard.type("hello")
    await expect(app.editor).toHaveText("hello")

    // The answer does not get through: the button that was pressed has the focus again.
    const works = await refuse(page, `/session/${WARN_ID}/permissions/per_tool`)
    await once.focus()
    await page.keyboard.press("Enter")
    await expect.poll(() => app.answers().length).toBe(1)
    await expect(once).toBeEnabled()
    await expect(once).toBeFocused()
    await works()

    // Until the ask goes, its buttons are on again after an answer that was sent too: a second one does not follow it.
    await armed(page, item.text)
    const again = once.evaluate(
      (el) =>
        new Promise<void>((done) =>
          new MutationObserver((_, observer) => {
            if ((el as HTMLButtonElement).disabled) return
            observer.disconnect()
            ;(el as HTMLElement).click()
            done()
          }).observe(el, { attributeFilter: ["disabled"] }),
        ),
    )
    await once.click()
    await again
    await expect(once).toBeEnabled()
    expect(app.answers()).toHaveLength(2)

    // Someone who has gone on to another field by the time the ask goes stays there.
    await page.evaluate(() => {
      const field = document.createElement("input")
      field.id = "elsewhere"
      field.style.cssText = "position: fixed; top: 80px; left: 900px; z-index: 9999"
      document.body.append(field)
    })
    await page.locator("#elsewhere").click()
    app.answered("per_tool")
    await expect(once).toHaveCount(0)
    await expect(page.locator("#elsewhere")).toBeFocused()
  })

for (const role of ["dialog", "alertdialog"])
  test(`an ask leaves the focus in an open ${role}`, async ({ page }) => {
    const app = await open(page, { ...busy })
    // A bare one: the app's own would take the focus back at once and hide that it had gone.
    await page.evaluate((role) => {
      const dialog = document.createElement("div")
      dialog.setAttribute("role", role)
      dialog.append(Object.assign(document.createElement("button"), { textContent: "Later" }))
      document.body.append(dialog)
      dialog.querySelector("button")!.focus()
    }, role)
    for (const ask of [fetchAsk, commandAsk]) {
      app.ask("per_live", ask)
      await armed(page, ask.patterns[0]!)
      await expect(page.getByRole(role as "dialog").getByRole("button", { name: "Later" })).toBeFocused()
      app.answered("per_live")
      await expect(page.locator("[data-vxs-ask]")).toHaveCount(0)
    }
  })

test("a picture in the message box is a draft: an ask leaves the focus there", async ({ page }) => {
  const app = await open(page, { ...busy })
  await app.editor.click()
  await app.editor.evaluate((el) => {
    const data = new DataTransfer()
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    data.items.add(new File([Uint8Array.from(atob(png), (char) => char.charCodeAt(0))], "a.png", { type: "image/png" }))
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('[data-vxs-composer="box"] [data-slot="attachments"]')).toBeVisible()
  app.ask("per_live", fetchAsk)
  await armed(page, "https://example.com/docs")
  await expect(app.editor).toBeFocused()
})

const lines = Array.from({ length: 45 }, (_, index) => `${index + 1}. A line of the plan that needs a yes.`)
const wordy = Array.from({ length: 14 }, (_, index) => ({
  label: `Option ${index + 1}, with a label that goes on and on so that it has to wrap in a narrow window`,
  description: "And a description that says what it means in a few more words than fit on the line",
}))
for (const size of [
  { width: 1520, height: 900 },
  { width: 1000, height: 500 },
])
  for (const item of [
    {
      name: "text",
      question: lines.join("\n"),
      options: [
        { label: "Yes, go", description: "" },
        { label: "No", description: "" },
      ],
    },
    { name: "list of answers", question: "Which of these should run?", options: wordy },
  ])
    test(`a question with a long ${item.name} fits a window of ${size.width} by ${size.height}`, async ({ page }) => {
      await open(page, { ...busy, question: true }, { ...size, questions: [{ header: "Plan", ...item }] })
      const dock = page.getByRole("region", { name: "Question from Vector" })
      await expect(dock).toBeVisible()
      const box = async (target: Locator) => (await target.boundingBox())!
      const header = await box(page.locator("[data-vxs-header]"))
      expect((await box(dock)).y).toBeGreaterThanOrEqual(header.y + header.height)
      const options = await box(dock.locator('[data-slot="question-options"]'))
      expect(options.height).toBeGreaterThan(60)
      const submit = await box(dock.getByRole("button", { name: "Submit" }))
      expect(submit.y).toBeGreaterThanOrEqual(options.y + options.height)
      const editor = await box(
        page.locator('[data-component="session-composer-region"] [data-component="prompt-input"]'),
      )
      expect(editor.y).toBeGreaterThan(submit.y + submit.height)
      expect(editor.y + editor.height).toBeLessThanOrEqual(size.height)
    })

test("an ask to use the computer: Enter does what the focused button says", async ({ page }) => {
  const app = await open(page, {
    ...busy,
    ask: handsAsk,
  })
  const dock = page.getByRole("region", { name: "Permission required" })
  await expect(dock.getByRole("heading", { name: `Allow ${Hands.NAME} to use “Notes”?` })).toBeVisible()
  // It may come up while Vector is typing into another app, so it never takes the focus itself.
  const deny = dock.getByRole("button", { name: "Deny", exact: true })
  await expect(deny).not.toBeFocused()
  await expect(dock.getByRole("button", { name: "Allow", exact: true })).toBeEnabled()
  await deny.focus()
  await page.keyboard.press("Enter")
  await expect.poll(app.answers).toEqual([{ path: "/permission/per_tool/reply", body: { reply: "reject" } }])
})

test("the todo list opens and closes, and says what is done", async ({ page }) => {
  const app = await open(page, { ...busy, todos: { done: 2 } })
  await app.todos()
  const dock = page.getByRole("region", { name: "Todos" })
  const head = dock.getByRole("button")
  await expect(head).toContainText("2 of 5 todos completed")
  await expect(head).toContainText("Show the note in the review card")
  await expect(head).toHaveAttribute("aria-expanded", "true")
  await expect(dock.getByRole("listitem")).toHaveCount(5)
  // The marks in front say it to those who see them; the words are for everybody else.
  await expect(dock.getByRole("listitem")).toHaveText([
    /Done$/,
    /Done$/,
    /^Show the note in the review card\s*In progress$/,
    /To do$/,
    /To do$/,
  ])
  await expect(dock.locator('li[data-state="completed"]')).toHaveCount(2)
  app.push("todo.updated", {
    sessionID: WARN_ID,
    todos: [
      { content: "Rename the badge", status: "cancelled", priority: "medium" },
      { content: "Show the note", status: "in_progress", priority: "medium" },
    ],
  })
  await expect(dock.getByRole("listitem")).toHaveText([/^Rename the badge\s*Cancelled$/, /In progress$/])
  await head.click()
  await expect(head).toHaveAttribute("aria-expanded", "false")
  await expect(dock.getByRole("listitem")).toHaveCount(0)
})

test("the rolled back messages come back one at a time", async ({ page }) => {
  const app = await open(page, { header: true, revert: true })
  const dock = page.getByRole("region", { name: "Rolled back messages" })
  const head = dock.getByRole("button", { name: "2 rolled back messages" })
  await expect(head).toHaveAttribute("aria-expanded", "true")
  await head.click()
  await expect(dock.getByRole("button")).toHaveCount(1)
  await expect(head).toContainText("Rename evidenceState to findingEvidence everywhere.")
  await head.click()
  await dock
    .getByRole("button", { name: "Restore message: Rename evidenceState to findingEvidence everywhere." })
    .click()
  await expect
    .poll(() => app.posts.filter((item) => item.path.endsWith("/revert")))
    .toEqual([{ path: `/session/${WARN_ID}/revert`, body: { messageID: "msg_1021_user" } }])
  await expect(dock.getByRole("button", { name: "1 rolled back message" })).toBeVisible()
})

for (const on of [true, false])
  test(`flag ${on ? "on" : "off"}: words that were not sent stay in the box when a message is restored or taken back`, async ({
    page,
  }) => {
    await open(page, { header: true, revert: true }, { on })
    const box = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
    const dock = page.locator('[data-component="session-revert-dock"]')
    const restore = async (count: string) => {
      // Flag off, the list closes whenever it changes.
      if (!on) await dock.getByText(count).click()
      await dock
        .getByRole("button", { name: /^Restore message/ })
        .first()
        .click()
    }
    await box.click()
    await page.keyboard.type("And the docs.")
    await restore("2 rolled back messages")
    await expect(box).toHaveText(/^Then update the tests to match\.\s*And the docs\.$/)
    await restore("1 rolled back message")
    await expect(dock).toHaveCount(0)
    await expect(box).toHaveText("And the docs.")
    await page.getByRole("button", { name: "Revert message", exact: true }).last().press("Enter")
    await expect(box).toHaveText(/^Then update the tests to match\.\s*And the docs\.$/)
  })

test("Rewind and Move rewind forward keep words that were not sent", async ({ page }) => {
  const app = await open(page, { header: true, revert: true })
  const run = async (name: string) => {
    await page.keyboard.press("Meta+k")
    await expect(page.getByRole("dialog", { name: "Search" }).getByRole("combobox")).toBeFocused()
    await page.keyboard.type(name)
    await page.getByRole("option", { name }).first().click()
  }
  await app.editor.click()
  await page.keyboard.type("And the docs.")
  await run("Rewind code + chat")
  await expect.poll(() => app.posts.filter((item) => item.path.endsWith("/revert")).length).toBe(1)
  await expect(app.editor).toHaveText(/\S\s*And the docs\.$/)
  await page
    .getByRole("button", { name: /^Restore message/ })
    .first()
    .click()
  await expect(app.editor).toHaveText(/^Then update the tests to match\.\s*And the docs\.$/)
  await run("Move rewind forward")
  await expect.poll(() => app.posts.filter((item) => item.path.endsWith("/unrevert")).length).toBe(1)
  await expect(app.editor).toHaveText("And the docs.")
})

test("words written while a message is restored stay when that fails", async ({ page }) => {
  const app = await open(page, { header: true, revert: true })
  const answer = Promise.withResolvers<void>()
  await page.route(/\/session\/[^/]+\/revert(?:\?|$)/, async (route) => {
    await answer.promise
    return route.fulfill({
      status: 500,
      headers: { "access-control-allow-origin": "*" },
      json: { name: "UnknownError", data: { message: "No room" } },
    })
  })
  await page
    .getByRole("button", { name: /^Restore message/ })
    .first()
    .click()
  await expect(app.editor).toHaveText("Then update the tests to match.")
  await app.editor.click()
  await page.keyboard.press("Control+End")
  await page.keyboard.type(" And the docs.")
  answer.resolve()
  await expect(page.getByText("No room").first()).toBeVisible()
  await expect(app.editor).toHaveText("Then update the tests to match. And the docs.")
  // Both are still rolled back.
  await expect(page.getByRole("button", { name: "2 rolled back messages" })).toBeVisible()
})

for (const on of [true, false])
  for (const does of ["an undo", "a restore", "a restore that fails"])
    test(`${on ? "Signature" : "the older design"}: a terminal command in the box is still one after ${does}`, async ({
      page,
    }) => {
      await open(page, { header: true, revert: true }, { on })
      const headers = { "access-control-allow-origin": "*" }
      const ran: string[] = []
      await page.route(/\/session\/[^/]+\/(?:shell|prompt_async)(?:\?|$)/, (route) => {
        if (route.request().method() !== "POST") return route.fallback()
        ran.push(new URL(route.request().url()).pathname.split("/").at(-1)!)
        return route.fulfill({ status: 204, headers })
      })
      const fails = does === "a restore that fails"
      if (fails)
        await page.route(/\/session\/[^/]+\/unrevert(?:\?|$)/, (route) =>
          route.fulfill({ status: 500, headers, json: { name: "UnknownError", data: { message: "No room" } } }),
        )
      const box = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
      await box.click()
      await page.keyboard.type("!npm publish")
      await expect(box).toHaveText("npm publish")
      const undone = page.waitForResponse((response) => /\/(?:un)?revert$/.test(new URL(response.url()).pathname))
      if (does === "an undo")
        await page.getByRole("button", { name: "Revert message", exact: true }).last().press("Enter")
      if (does !== "an undo") {
        const dock = page.locator('[data-component="session-revert-dock"]')
        const rows = dock.getByRole("button", { name: /^Restore message/ })
        if (!(await rows.count())) await dock.getByRole("button").first().click()
        // The last one brings nothing into the box; the one before it brings the message after it.
        await (fails ? rows.last() : rows.first()).click()
      }
      await undone
      if (fails) await expect(page.getByText("No room").first()).toBeVisible()
      await expect(box).toHaveText("npm publish")
      await box.click()
      // A key that is no Enter: one right after an undo was meant for its button.
      await page.keyboard.press("End")
      await page.keyboard.press("Enter")
      await expect.poll(() => ran).toEqual(["shell"])
      await expect(box).toHaveText("")
      if (fails) return
      // The message that found no room is the last one in the history.
      await page.keyboard.press("ArrowUp")
      await expect(box).toHaveText(
        does === "an undo" ? /^Warn in the Vectorscope review panel/ : "Then update the tests to match.",
      )
    })

/** What the engine says changed since the undo; answers the messages it was asked about. */
async function changedFiles(page: Page) {
  const asked: (string | null)[] = []
  await page.route(/\/session\/[^/]+\/revert\/changed(?:\?|$)/, (route) => {
    asked.push(new URL(route.request().url()).searchParams.get("messageID"))
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        files: [
          { file: "notes/release plan.md", removed: true },
          { file: "packages/app/src/features/review/evidence-state.ts", removed: false },
        ],
        uncovered: true,
      },
    })
  })
  return asked
}

for (const on of [true, false]) {
  const design = on ? "Signature" : "the older design"
  const dialogOf = (page: Page) => page.getByRole(on ? "alertdialog" : "dialog", { name: "Some files changed since" })

  test(`${design}: a restore asks about files changed since the undo, and Cancel changes nothing`, async ({ page }) => {
    const app = await open(page, { header: true, revert: true }, { on })
    const asked = await changedFiles(page)
    const box = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
    await box.click()
    await page.keyboard.type("!npm publish")
    const dock = page.locator('[data-component="session-revert-dock"]')
    const rows = dock.getByRole("button", { name: /^Restore message/ })
    if (!(await rows.count())) await dock.getByRole("button").first().click()
    await expect(rows).toHaveCount(2)

    await rows.first().press("Enter")
    const dialog = dialogOf(page)
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText(
      "Each of these files stays as it is, unless you tick “Use the old version” for it.",
    )
    await expect(dialog).toContainText("are not covered: they stay as they are now.")
    const plan = dialog.getByRole("checkbox", { name: "notes/release plan.md" })
    const code = dialog.getByRole("checkbox", { name: "packages/app/src/features/review/evidence-state.ts" })
    await expect(plan).toBeFocused()
    await expect(plan).not.toBeChecked()
    await expect(code).not.toBeChecked()
    await page.keyboard.press("Escape")
    await expect(dialog).toHaveCount(0)
    await expect(rows.first()).toBeFocused()
    await expect(rows).toHaveCount(2)
    await expect(box).toHaveText("npm publish")
    expect(app.posts).toEqual([])

    await rows.first().press("Enter")
    await plan.press("Space")
    await expect(plan).toBeChecked()
    await dialog.getByRole("button", { name: "Restore", exact: true }).click()
    await expect
      .poll(() => app.posts)
      .toEqual([
        {
          path: `/session/${WARN_ID}/revert`,
          body: { messageID: "msg_1021_user", overwrite: ["notes/release plan.md"] },
        },
      ])
    await expect(dialog).toHaveCount(0)
    // The command stays; the history has the message.
    await expect(box).toHaveText("npm publish")
    expect(asked).toEqual(["msg_1021_user", "msg_1021_user"])
  })

  test(`${design}: a second Enter on Undo does not send the message it brought back`, async ({ page }) => {
    const app = await open(page, { header: true, revert: true }, { on })
    await changedFiles(page)
    const box = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
    await box.click()
    await page.keyboard.type("/undo")
    await expect(page.locator('[data-slash-id="session.undo"]')).toBeVisible()
    await page.keyboard.press("Enter")
    await dialogOf(page).getByRole("button", { name: "Undo", exact: true }).press("Enter")
    await page.waitForFunction(() => document.activeElement?.matches('[data-component="prompt-input"]'))
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    await expect(box).not.toHaveText("")
    expect(app.posts.map((item) => item.path)).toEqual([`/session/${WARN_ID}/revert`])
  })

  test(`${design}: an undo further up and /redo ask too, and send no list when nothing is ticked`, async ({ page }) => {
    const app = await open(page, { header: true, revert: true }, { on })
    const asked = await changedFiles(page)
    const box = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
    const dialog = dialogOf(page)
    const run = async (name: string) => {
      await box.click()
      await page.keyboard.type(`/${name}`)
      await expect(page.locator(`[data-slash-id="session.${name}"]`)).toBeVisible()
      await page.keyboard.press("Enter")
    }

    await run("undo")
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await expect(dialog).toHaveCount(0)
    await expect(box).toBeFocused()
    await run("redo")
    await dialog.getByRole("button", { name: "Restore", exact: true }).click()
    await expect
      .poll(() => app.posts)
      .toEqual([{ path: `/session/${WARN_ID}/revert`, body: { messageID: "msg_1021_user" } }])

    const revert = page.getByRole("button", { name: "Revert message", exact: true }).first()
    await revert.press("Enter")
    await expect(dialog).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(dialog).toHaveCount(0)
    await expect(revert).toBeFocused()
    expect(app.posts).toHaveLength(1)
    await revert.press("Enter")
    await dialog.getByRole("button", { name: "Undo", exact: true }).click()
    await expect.poll(() => app.posts.length).toBe(2)
    expect(app.posts[1].body).toEqual({ messageID: asked[2] })
    if (on) await expect(box).toBeFocused()
  })
}

test("the stopped subagents: resume them all, or put the notice away", async ({ page }) => {
  const app = await open(page, { header: true, interrupted: true })
  const dock = page.getByRole("region", { name: "Stopped subagents" })
  await expect(dock).toContainText("1 subagent stopped when Vector restarted. Nothing resumes on its own.")
  await dock.getByRole("button", { name: "Resume all" }).click()
  await expect.poll(() => app.posts.filter((item) => item.path.endsWith("/resume")).length).toBe(1)
  await dock.getByRole("button", { name: "Dismiss" }).click()
  await expect(dock).toHaveCount(0)
})

for (const item of [
  { button: "Resume all", options: { header: true, interrupted: true } },
  { button: "Dismiss", options: { header: true, interrupted: true } },
  { button: /^Restore message: Rename/, options: { header: true, revert: true } },
  { button: /^Restore message: Then/, options: { header: true, revert: true } },
  { button: "Steer", options: { ...busy, queue: "waiting" as const } },
  { button: "Remove from queue", options: { ...busy, queue: "waiting" as const } },
  { button: "Resume", options: { header: true, queue: "paused" as const } },
  { button: "Not now", options: { header: true }, words: SPLIT },
  { button: "Not now", options: { header: true, tried: true }, words: "Fix the crash on start" },
  { button: "Use", options: { header: true, tried: true }, words: "Fix the crash on start" },
])
  test(`${item.button} pressed ${item.words ? `over "${item.words}" ` : ""}with a key leaves the keyboard in the message box`, async ({
    page,
  }) => {
    const app = await open(page, item.options)
    if (item.words) {
      await app.editor.click()
      await page.keyboard.type(item.words)
    }
    const button = page
      .locator('[data-component="session-composer-region"]')
      .getByRole("button", { name: item.button, exact: true })
      .first()
    await button.focus()
    await expect(button).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(app.editor).toBeFocused()
  })

for (const item of [
  { button: "Not now", options: { header: true, tried: true }, words: "Fix the crash on start" },
  { button: "Remove from queue", options: { ...busy, queue: "waiting" as const }, words: "Half a sentence" },
  { button: "Allow once", options: { ...busy, ask: commandAsk }, words: "Half a sentence" },
  { button: /^Restore message: Rename/, options: { header: true, revert: true } },
])
  test(`a second Enter right after ${item.button} sends nothing, and one after another key does`, async ({ page }) => {
    const app = await open(page, item.options)
    const sent = () => app.posts.filter((post) => post.path.endsWith("/prompt_async"))
    if (item.words) {
      await app.editor.click()
      await page.keyboard.type(item.words)
    }
    if ("ask" in item.options) await armed(page, commandAsk.patterns[0]!)
    await page
      .locator('[data-component="session-composer-region"]')
      .getByRole("button", { name: item.button })
      .first()
      .focus()
    await page.keyboard.press("Enter")
    if ("ask" in item.options) app.answered("per_tool")
    await expect(app.editor).toBeFocused()
    await expect(app.editor).toHaveText(/\S/)
    await page.keyboard.press("Enter")
    await page.keyboard.press("Space")
    await page.waitForTimeout(300)
    expect(sent()).toEqual([])
    if (item.words) await expect(app.editor).toHaveText(item.words)
    await page.keyboard.type("!")
    await page.keyboard.press("Enter")
    await expect(app.editor).toHaveText("")
  })

test("a click on a dock's button leaves the message box alone, so a phone's keyboard stays away", async ({ page }) => {
  const app = await open(page, { header: true, interrupted: true })
  const dock = page.getByRole("region", { name: "Stopped subagents" })
  await dock.getByRole("button", { name: "Dismiss" }).click()
  await expect(dock).toHaveCount(0)
  await page.waitForTimeout(200)
  await expect(app.editor).not.toBeFocused()
})

test("the suggestion to delegate hands over the tasks, and Not now puts it away until the text changes", async ({
  page,
}) => {
  const app = await open(page, { header: true })
  const pill = page.locator('[data-vxs-composer="suggestion"]')
  await expect(pill).toHaveCount(0)
  await app.editor.click()
  await page.keyboard.type("Run typecheck in parallel; run the app tests; run the packaging dry-run")
  await expect(pill).toContainText("Looks like 3 independent tasks. Delegate to parallel workspaces?")
  await pill.getByRole("button", { name: "Not now" }).click()
  await expect(pill).toHaveCount(0)
  await app.editor.click()
  await page.keyboard.press("End")
  await page.keyboard.type("; check the docs")
  await expect(pill).toContainText("Looks like 4 independent tasks.")
  const missions = page.evaluate(
    () =>
      new Promise<unknown>((resolve) =>
        window.addEventListener("vector:delegate-parallel", (event) => resolve((event as CustomEvent).detail), {
          once: true,
        }),
      ),
  )
  await pill.getByRole("button", { name: "Delegate" }).click()
  expect(await missions).toEqual({
    missions: ["Run typecheck in parallel", "run the app tests", "run the packaging dry-run", "check the docs"],
  })
  expect(app.posts).toEqual([])
})

test("Delegate adds the tasks after what is already written for an agent, each once", async ({ page }) => {
  const app = await open(page, { header: true })
  const launcher = page.getByRole("dialog", { name: "New isolated agent" })
  const words = launcher.getByRole("textbox", { name: "Agent instructions" })
  const delegate = page.locator('[data-vxs-composer="suggestion"]').getByRole("button", { name: "Delegate" })
  const add = async (text: string) => {
    await app.editor.click()
    await page.keyboard.press("End")
    await page.keyboard.type(text)
    await delegate.click()
  }
  const tasks = ["Run typecheck in parallel", "run the app tests", "run the packaging dry-run"]
  await add(SPLIT)
  await expect(words).toHaveValue(tasks.join("\n---\n"))
  await words.fill("Fix the footer links")
  await page.keyboard.press("Escape")
  await expect(launcher).toHaveCount(0)
  await add("; check the docs")
  await expect(words).toHaveValue(["Fix the footer links", ...tasks, "check the docs"].join("\n---\n"))
  await page.keyboard.press("Escape")
  await expect(launcher).toHaveCount(0)
  await add("; read the log")
  await expect(words).toHaveValue(["Fix the footer links", ...tasks, "check the docs", "read the log"].join("\n---\n"))
})

test("the suggested model is taken with Use, and says what it rests on", async ({ page }) => {
  const app = await open(page, { header: true, tried: true })
  await app.editor.click()
  await page.keyboard.type("Fix the crash on start")
  const pill = page.locator('[data-vxs-composer="suggestion"]')
  await expect(pill.locator('[data-slot="text"]')).toHaveText(
    `Suggested for bug fixes: ${TRIED.name} · Balanced effort`,
  )
  await expect(pill.locator('[data-slot="text"]')).toHaveAttribute("title", /checks passed 3\/3 runs · 3\/3 priced/)
  await pill.getByRole("button", { name: "Use" }).click()
  await expect(pill).toHaveCount(0)
  await expect(page.locator('[data-component="vxs-chip-row"]')).toContainText(TRIED.name)
})

for (const on of [true, false]) {
  test(`flag ${on ? "on" : "off"}: a suggested free model that may train on prompts says so before Use`, async ({
    page,
  }) => {
    const app = await open(page, { header: true, tried: "may-train" }, { on })
    await app.editor.click()
    await page.keyboard.type("Fix the crash on start")
    const use = page.getByRole("button", { name: "Use", exact: true })
    await expect(use.locator("..")).toContainText("May train on your prompts")
  })
}

test("the run that stopped at its step limit goes on with a new one", async ({ page }) => {
  const app = await open(page, { header: true, budget: true })
  const card = page.locator("[data-budget-stop]")
  await expect(card).toContainText("Step limit reached: 60 of 60 steps used for this run.")
  await expect(card).toHaveCSS("border-top-left-radius", "10px")
  await card.getByRole("button", { name: "Continue with a new step limit" }).click()
  await expect.poll(() => app.posts.filter((item) => item.path.endsWith("/prompt_async")).length).toBe(1)
})

for (const on of [true, false])
  test(`a stop the conversation went on from offers no Continue when it is opened again, ${on ? "in the new design" : "with the switch off"}`, async ({
    page,
  }) => {
    const options: Options = { header: true, budget: true }
    await open(page, options, { on })
    const card = page.locator("[data-budget-stop]")
    const go = card.getByRole("button", { name: "Continue with a new step limit" })
    await go.click()
    await expect(go).toHaveCount(0)
    options.budget = "continued"
    await page.reload()
    await expect(page.getByText("Continue from where you stopped.").first()).toBeVisible()
    await expect(card).toContainText("Step limit reached: 60 of 60 steps used for this run.")
    await expect(go).toHaveCount(0)
    await expect(card).not.toContainText("Continuing starts a new run")
  })

for (const size of [
  { width: 1520, sidebar: 228 },
  { width: 1520, sidebar: 383 },
  { width: 1520, sidebar: 460 },
  { width: 1000, sidebar: 460 },
])
  test(`every dock fits a ${size.width} px window with a ${size.sidebar} px sidebar`, async ({ page }) => {
    const app = await open(
      page,
      { ...busy, question: true, todos: { done: 2 }, revert: true, queue: "waiting", ask: fetchAsk },
      size,
    )
    await app.todos()
    const region = page.locator('[data-component="session-composer-region"]')
    await expect(region.locator('[data-vxs-composer="todo"]')).toBeVisible()
    await expect(region.locator('[data-vxs-composer="question"]')).toBeVisible()
    await expect(region.locator('[data-vxs-composer="revert"]')).toBeVisible()
    const out = await region.evaluate((el) => {
      const edge = el.getBoundingClientRect()
      return Array.from(el.querySelectorAll<HTMLElement>("[data-vxs-composer], [data-vxs-composer] button"))
        .map((item) => ({ name: item.textContent, box: item.getBoundingClientRect() }))
        .filter((item) => item.box.width > 0 && (item.box.left < edge.left - 0.5 || item.box.right > edge.right + 0.5))
        .map((item) => item.name)
    })
    expect(out).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

test("flag off: today's docks, and none of these", async ({ page }) => {
  await open(page, { ...busy, question: true }, { on: false })
  await expect(page.locator('[data-component="dock-prompt"][data-kind="question"]')).toBeVisible()
  // A question takes the box's place there.
  await expect(page.locator('[data-component="prompt-input"]')).toHaveCount(0)
  await expect(page.locator("[data-vxs-composer], [data-vxs-ask]")).toHaveCount(0)
})
