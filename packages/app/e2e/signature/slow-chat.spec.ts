// A session whose chat is slow to arrive (U53): a click always gets its page. The session shows itself after a moment,
// with its title and its message box, and its messages come in when they arrive. No other page waits for them.
// Run: bunx playwright test e2e/signature/slow-chat.spec.ts (CI only).
import { expect, test, type Locator, type Page, type Route } from "@playwright/test"
import { base64Encode, checksum } from "@vectordevai/core/util/encode"
import { installScenario, minutes, projects, WARN_ID, WARN_TITLE } from "../tools/signature-scenarios/base"
import { planMessages } from "../tools/signature-scenarios/plan"
import scenario from "../tools/signature-scenarios/sidebar"
import { seedSignature } from "./flag"

const LOADING = "Loading this conversation…"
const FAILED = "Vector could not load this conversation."
const LAST = "The last thing that was asked"
// One in the open session's repository, which keeps the page, and one in another, which makes a new one.
const TARGETS = [
  { where: "in the same repository", id: "ses_packaging", title: "Give the packaging dry-run a Windows-sized limit" },
  { where: "in another repository", id: "ses_p8", title: "Fix Codium P8 CI" },
]

// One the sidebar lists whatever is open, and whose messages come at once.
const READY = { id: "ses_installer", title: "Shorten Windows installer progress copy" }

function questions(sessionID: string, count = 40) {
  return Array.from({ length: count }, (_, index) => {
    const id = `msg_${String(index).padStart(3, "0")}`
    return {
      info: {
        id,
        sessionID,
        role: "user",
        time: { created: minutes(200 - index) },
        summary: { diffs: [] },
        agent: "build",
        model: { providerID: "codium", modelID: "auto" },
      },
      parts: [
        {
          id: `prt_${id}`,
          sessionID,
          messageID: id,
          type: "text",
          text: index === count - 1 ? LAST : `Question ${index}`,
        },
      ],
    }
  })
}

/** A conversation with another model than the one the app used last, which ends with a question of the agent. */
const OWN = { providerID: "vector-plan", modelID: "kimi-k3-1-pro" }
const ASKED = "I changed two files. Shall I go on and change the other three files too?"
function asking(sessionID: string) {
  const [question] = questions(sessionID, 1)
  const root = projects[0]!.directory
  const answer = {
    id: "msg_answer",
    sessionID,
    role: "assistant",
    parentID: question!.info.id,
    ...OWN,
    mode: "build",
    agent: "build",
    path: { cwd: root, root },
    cost: 0,
    tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: minutes(100), completed: minutes(99) },
  }
  return [
    { ...question!, info: { ...question!.info, model: OWN } },
    { info: answer, parts: [{ id: "prt_answer", sessionID, messageID: answer.id, type: "text", text: ASKED }] },
  ]
}

/** A long conversation: each question is a line, and each answer is higher than what the list takes a row for unread. */
function talk(sessionID: string, turns: number) {
  const [question] = questions(sessionID, 1)
  const [, answer] = asking(sessionID)
  const words = "An answer is mostly long enough to need a second line in the chat, as this one does. ".repeat(4)
  return Array.from({ length: turns }, (_, index) => {
    const id = `msg_${String(index).padStart(3, "0")}`
    const time = { created: minutes(400 - index), completed: minutes(400 - index) }
    return [
      {
        info: { ...question!.info, id: `${id}a`, time },
        parts: [
          {
            ...question!.parts[0]!,
            id: `prt_${id}a`,
            messageID: `${id}a`,
            text: index === turns - 1 ? LAST : `Question ${index}`,
          },
        ],
      },
      {
        info: { ...answer!.info, id: `${id}b`, parentID: `${id}a`, time },
        parts: [
          {
            ...answer!.parts[0]!,
            id: `prt_${id}b`,
            messageID: `${id}b`,
            text: Array.from({ length: 4 }, () => words).join("\n\n"),
          },
        ],
      },
    ]
  }).flat()
}

/** A finished plan that waits for its answer, as the plan's own scenario has it. */
const waitingPlan = (sessionID: string): unknown[] =>
  JSON.parse(JSON.stringify(planMessages({ state: "ready" })).replaceAll(WARN_ID, sessionID))

/**
 * Opens the Warn session. The messages of `held` wait for `answer`; while `fails` is on they are refused instead.
 * `sent` has the messages sent there and `others` the commands; `tell` is an event of the engine.
 */
async function open(
  page: Page,
  held: string,
  items: unknown[] = questions(held),
  storage: Record<string, string> = {},
  options?: { nothingAsked?: boolean },
) {
  const setup = scenario()
  if (options?.nothingAsked) setup.mock.permissions = []
  const news: { payload: { type: string; properties: unknown } }[] = []
  const events = setup.mock.events
  setup.mock.events = () => [...(events?.() ?? []), ...news.splice(0)]
  setup.mock.eventRetry = 100
  const read = { asked: Promise.withResolvers<void>(), answer: Promise.withResolvers<void>(), fails: false }
  const pageMessages = setup.mock.pageMessages
  setup.mock.pageMessages = (id, limit, before) => (id === held ? { items } : pageMessages(id, limit, before))
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(new RegExp(`/session/${held}/message(?:\\?|$)`), async (route) => {
    if (route.request().method() !== "GET") return route.fallback()
    read.asked.resolve()
    await read.answer.promise
    if (!read.fails) return route.fallback()
    await route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: {} })
  })
  const sent: { agent: string; model: unknown; parts: { text?: string }[] }[] = []
  await page.route(new RegExp(`/session/${held}/prompt_async(?:\\?|$)`), async (route) => {
    if (route.request().method() === "POST") sent.push(route.request().postDataJSON())
    await route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" })
  })
  const others: { command?: string; agent?: string; model?: unknown }[] = []
  await page.route(new RegExp(`/session/${held}/(?:shell|command)(?:\\?|$)`), async (route) => {
    if (route.request().method() === "POST") others.push(route.request().postDataJSON())
    await route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" })
  })
  await seedSignature(page, { on: true, storage: { ...setup.storage, ...storage } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator("[data-vxs-header]").getByText(WARN_TITLE)).toBeVisible()
  const tell = (type: string, properties: unknown) => void news.push({ payload: { type, properties } })
  return { setup, read, sent, others, tell }
}

const row = (page: Page, id: string) =>
  page
    .locator(`:is([data-vxs-part="tree-host"], [data-vxs-part="live"]) [data-vxs-key="${id}"]`)
    .locator('[data-component="vxs-tree-row"]')
const title = (page: Page) => page.locator("[data-vxs-header]").first()
const back = (page: Page) => page.getByRole("button", { name: "Back", exact: true })
const loading = (page: Page) => page.getByRole("status", { name: LOADING })
const box = (page: Page) => page.locator('[data-component="prompt-input"]')
const question = (page: Page, text: string) =>
  page.locator('[data-slot="user-message-text"]').getByText(text, { exact: true })

/** Notes in which frames the last question was painted, and how far from the bottom the chat stood in each. */
async function watch(page: Page) {
  await page.evaluate((last) => {
    const seen: number[] = []
    Object.assign(window, { seen })
    const look = () => {
      const node = [...document.querySelectorAll('[data-slot="user-message-text"]')].find(
        (item) => item.textContent === last,
      )
      const scroller = document.querySelector<HTMLElement>("[data-vxs-transcript] .scroll-view__viewport")
      if (scroller?.querySelector('[data-slot="user-message-text"]'))
        seen.push(node ? Math.round(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) : -1)
      next()
    }
    // A row is measured inside the frame, after its callbacks; the task after it reads what was painted.
    const next = () => requestAnimationFrame(() => setTimeout(look))
    next()
  }, LAST)
  return () => page.evaluate(() => (window as unknown as { seen: number[] }).seen)
}

for (const target of TARGETS)
  test.describe(`a session ${target.where} whose chat does not arrive`, () => {
    test("keeps no other page waiting", async ({ page }) => {
      const { read } = await open(page, target.id)
      // At once, before the session's own page shows.
      await row(page, target.id).click()
      await read.asked.promise
      await page.getByRole("button", { name: "Automations", exact: true }).click()
      await expect(page.getByRole("heading", { name: "Automations" })).toBeVisible()
      await row(page, READY.id).click()
      await expect(title(page)).toContainText(READY.title)
      await expect(loading(page)).toHaveCount(0)
    })

    test("can be left and come back to", async ({ page }) => {
      await open(page, target.id)
      await row(page, target.id).click()
      await expect(loading(page)).toBeVisible()
      await page.getByRole("button", { name: "Automations", exact: true }).click()
      await expect(page.getByRole("heading", { name: "Automations" })).toBeVisible()
      await back(page).click()
      await expect(title(page)).toContainText(target.title)
      await expect(loading(page)).toBeVisible()
      await row(page, READY.id).click()
      await expect(title(page)).toContainText(READY.title)
      await expect(loading(page)).toHaveCount(0)
    })

    test("shows its page, and its messages stand at the bottom once they come", async ({ page }) => {
      const { read } = await open(page, target.id)
      const seen = await watch(page)
      await row(page, target.id).click()
      await expect(loading(page)).toBeVisible()
      await expect(title(page)).toContainText(target.title)
      await box(page).click()
      await page.keyboard.type("Written meanwhile")
      const before = (await seen()).length
      read.answer.resolve()
      await expect(question(page, LAST)).toBeVisible()
      await expect(loading(page)).toHaveCount(0)
      await expect(box(page)).toHaveText("Written meanwhile")
      await expect(box(page)).toBeFocused()
      await expect.poll(async () => (await seen()).length - before).toBeGreaterThan(20)
      // In every frame it was painted in, not only in the end.
      expect([...new Set((await seen()).slice(before))]).toEqual([0])
    })

    test("says when it cannot be read, keeps what was written, and tries again", async ({ page }) => {
      const { read } = await open(page, target.id)
      read.fails = true
      await row(page, target.id).click()
      await expect(loading(page)).toBeVisible()
      await box(page).click()
      await page.keyboard.type("Written meanwhile")
      read.answer.resolve()
      await expect(page.getByRole("alert").getByText(FAILED)).toBeVisible()
      await expect(title(page)).toContainText(target.title)
      await expect(box(page)).toHaveText("Written meanwhile")
      await expect(box(page)).toBeFocused()
      // Another page opens as ever, and the failed one is read again when it is opened again.
      await row(page, READY.id).click()
      await expect(title(page)).toContainText(READY.title)
      await expect(page.getByText(FAILED)).toHaveCount(0)
      await back(page).click()
      await expect(title(page)).toContainText(target.title)
      await expect(page.getByRole("alert").getByText(FAILED)).toBeVisible()
      read.fails = false
      await page.getByRole("button", { name: "Try again", exact: true }).click()
      await expect(question(page, LAST)).toBeVisible()
      await expect(page.getByText(FAILED)).toHaveCount(0)
      await expect(box(page)).toHaveText("Written meanwhile")
    })
  })

/** Answers for a session that is not in the app's list, and opens it as a link does. `answer` gives what the engine says. */
async function openElsewhere(page: Page, answer: (route: Route, session: object) => Promise<void>) {
  const id = "ses_elsewhere"
  const { setup, read } = await open(page, id)
  read.answer.resolve()
  const known = setup.mock.sessions.find((item) => item.id === READY.id)
  await page.route(new RegExp(`/session/${id}(?:\\?|$)`), (route) =>
    answer(route, { ...known, id, title: "Made on another computer" }),
  )
  await page.evaluate(
    (to) => {
      history.pushState({}, "", to)
      dispatchEvent(new PopStateEvent("popstate"))
    },
    setup.paths.session.replace(WARN_ID, id),
  )
}

test("a session the app's list does not have says that it loads until its server answers", async ({ page }) => {
  const answer = Promise.withResolvers<void>()
  await openElsewhere(page, async (route, json) => {
    await answer.promise
    await route.fulfill({ headers: { "access-control-allow-origin": "*" }, json })
  })
  await expect(loading(page)).toBeVisible()
  await expect(title(page)).toBeVisible()
  await expect(title(page)).not.toContainText(WARN_TITLE)
  answer.resolve()
  await expect(title(page)).toContainText("Made on another computer")
  await expect(question(page, LAST)).toBeVisible()
  await expect(loading(page)).toHaveCount(0)
})

test("a session the app's list does not have comes by itself once its server is back", async ({ page }) => {
  const engine = { away: true, refused: 0 }
  await openElsewhere(page, (route, json) =>
    engine.away
      ? route.abort("connectionrefused")
      : route.fulfill({ headers: { "access-control-allow-origin": "*" }, json }),
  )
  await page.route(/\/global\/health(?:\?|$)/, (route) => {
    if (!engine.away) return route.fallback()
    engine.refused++
    return route.abort("connectionrefused")
  })
  await expect(page.getByRole("textbox", { name: "Error Details" })).toBeVisible()
  await expect.poll(() => engine.refused, { timeout: 25_000 }).toBeGreaterThan(2)
  await page.waitForTimeout(300)
  engine.away = false
  await expect(title(page)).toContainText("Made on another computer", { timeout: 20_000 })
  await expect(question(page, LAST)).toBeVisible()
})

test("a read that is refused at once is said too, coming from a session that still loads", async ({ page }) => {
  await open(page, TARGETS[0]!.id)
  await page.route(new RegExp(`/session/${READY.id}/message(?:\\?|$)`), (route) =>
    route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: {} }),
  )
  await row(page, TARGETS[0]!.id).click()
  await expect(loading(page)).toBeVisible()
  await row(page, READY.id).click()
  await expect(title(page)).toContainText(READY.title)
  await expect(page.getByRole("alert").getByText(FAILED)).toBeVisible()
})

test("a chat that could not be read comes by itself once the connection is back", async ({ page }) => {
  const target = TARGETS[0]!
  const { read } = await open(page, target.id)
  read.fails = true
  read.answer.resolve()
  await row(page, target.id).click()
  await expect(page.getByRole("alert").getByText(FAILED)).toBeVisible()
  const engine = { away: true, refused: 0 }
  await page.route(/\/global\/health(?:\?|$)/, (route) => {
    if (!engine.away) return route.fallback()
    engine.refused++
    return route.abort("connectionrefused")
  })
  // The app looks every ten seconds, and counts a server as away once its two retries are refused as well.
  await expect.poll(() => engine.refused, { timeout: 25_000 }).toBeGreaterThan(2)
  await page.waitForTimeout(300)
  await expect(page.getByRole("alert").getByText(FAILED)).toBeVisible()
  read.fails = false
  engine.away = false
  await expect(question(page, LAST)).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(FAILED)).toHaveCount(0)
})

test("the error page of a chat goes by itself once the server is back and gives the chat", async ({ page }) => {
  const target = TARGETS[0]!
  const { read } = await open(page, target.id)
  const engine = { ill: true, refused: 0 }
  await page.route(new RegExp(`/session/${target.id}/message(?:\\?|$)`), (route) =>
    engine.ill
      ? route.fulfill({
          status: 401,
          headers: { "access-control-allow-origin": "*" },
          json: { _tag: "UnauthorizedError", message: "The password is wrong." },
        })
      : route.fallback(),
  )
  await page.route(/\/global\/health(?:\?|$)/, (route) => {
    if (!engine.ill) return route.fallback()
    engine.refused++
    return route.abort("connectionrefused")
  })
  read.answer.resolve()
  await row(page, target.id).click()
  const wrong = page.getByRole("textbox", { name: "Error Details" })
  await expect(wrong).toHaveValue(/The password is wrong\./)
  await expect.poll(() => engine.refused, { timeout: 25_000 }).toBeGreaterThan(2)
  await page.waitForTimeout(300)
  await expect(wrong).toBeVisible()
  engine.ill = false
  await expect(question(page, LAST)).toBeVisible({ timeout: 20_000 })
  await expect(wrong).toHaveCount(0)
})

for (const [what, status, json, words] of [
  [
    "its engine's words",
    500,
    { name: "UnknownError", data: { message: "The file is damaged." } },
    "The file is damaged.",
  ],
  [
    "a wrong setting",
    400,
    {
      name: "ConfigInvalidError",
      data: { path: "/work/vector.json", issues: [{ message: "Expected a number", path: ["steps"] }] },
    },
    "Expected a number",
  ],
  ["no such session", 404, { _tag: "SessionNotFoundError", sessionID: TARGETS[0]!.id, message: "Gone" }, undefined],
] as const)
  test(`a session that failed with ${what} and is well again shows its chat, not the error of before`, async ({
    page,
  }) => {
    const target = TARGETS[0]!
    const { read } = await open(page, target.id)
    const engine = { ill: true }
    await page.route(new RegExp(`/session/${target.id}(?:/message)?(?:\\?|$)`), (route) =>
      engine.ill && route.request().resourceType() !== "document"
        ? route.fulfill({ status, headers: { "access-control-allow-origin": "*" }, json })
        : route.fallback(),
    )
    read.answer.resolve()
    await row(page, target.id).click()
    const wrong = words
      ? page.getByRole("textbox", { name: "Error Details" })
      : page.getByText("This session cannot be found")
    await expect(wrong).toBeVisible()
    if (words) await expect(wrong).toHaveValue(new RegExp(words))
    await row(page, READY.id).click()
    await expect(title(page)).toContainText(READY.title)
    engine.ill = false
    await back(page).click()
    await expect(title(page)).toContainText(target.title)
    await expect(question(page, LAST)).toBeVisible()
    await expect(wrong).toHaveCount(0)
  })

test("a chat whose folder is not there says so when the app starts on it, and comes once it is back", async ({
  page,
}) => {
  const target = TARGETS[0]!
  // As the engine answers for the chat of an agent that was merged: it reads a chat in its folder.
  const gone = { name: "DirectoryUnavailableError", data: { message: "The requested directory is unavailable." } }
  const { read } = await open(page, target.id)
  read.answer.resolve()
  const folder = { away: true }
  await page.route(new RegExp(`/session/${target.id}(?:/message)?(?:\\?|$)`), (route) =>
    folder.away && route.request().resourceType() !== "document"
      ? route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: gone })
      : route.fallback(),
  )
  await page.goto(`/server/${base64Encode("http://127.0.0.1:4096")}/session/${target.id}`)
  const missing = page.locator("[data-vxs-session-missing]")
  await expect(missing.getByRole("heading")).toHaveText("This chat’s folder can’t be found")
  await expect(page.getByRole("textbox", { name: "Error Details" })).toHaveCount(0)
  // Still away, and then back.
  await missing.getByRole("button", { name: "Try again" }).click()
  await expect(missing.getByRole("heading")).toBeFocused()
  folder.away = false
  await missing.getByRole("button", { name: "Try again" }).click()
  await expect(question(page, LAST)).toBeVisible()
  await expect(missing).toHaveCount(0)
})

test("the tab of a chat whose folder is not there can be closed when the app starts on it", async ({ page }) => {
  const target = TARGETS[0]!
  const { read } = await open(page, target.id)
  read.answer.resolve()
  await page.route(new RegExp(`/session/${target.id}(?:/message)?(?:\\?|$)`), (route) =>
    route.request().resourceType() === "document"
      ? route.fallback()
      : route.fulfill({
          status: 500,
          headers: { "access-control-allow-origin": "*" },
          json: { name: "DirectoryUnavailableError", data: { message: "The requested directory is unavailable." } },
        }),
  )
  await page.goto(`/server/${base64Encode("http://127.0.0.1:4096")}/session/${target.id}`)
  const missing = page.locator("[data-vxs-session-missing]")
  await missing.getByRole("button", { name: "Close tab" }).click()
  await expect(missing).toHaveCount(0)
})

test("a chat opened from the list while its folder is not there comes with another try", async ({ page }) => {
  const target = TARGETS[0]!
  const { read } = await open(page, target.id)
  read.answer.resolve()
  const folder = { away: true }
  await page.route(new RegExp(`/session/${target.id}/message(?:\\?|$)`), (route) =>
    folder.away
      ? route.fulfill({
          status: 500,
          headers: { "access-control-allow-origin": "*" },
          json: { name: "DirectoryUnavailableError", data: { message: "The requested directory is unavailable." } },
        })
      : route.fallback(),
  )
  await row(page, target.id).click()
  const missing = page.locator("[data-vxs-session-missing]")
  await expect(missing.getByRole("heading")).toHaveText("This chat’s folder can’t be found")
  await missing.getByRole("button", { name: "Try again" }).click()
  await expect(missing.getByRole("heading")).toBeVisible()
  folder.away = false
  await missing.getByRole("button", { name: "Try again" }).click()
  await expect(question(page, LAST)).toBeVisible()
  await expect(missing).toHaveCount(0)
})

test("a repository whose drive comes back takes messages again after another try", async ({ page }) => {
  const target = TARGETS[1]!
  // A message waits behind a question, and this one is to go.
  const { read, sent, setup } = await open(page, target.id, undefined, undefined, { nothingAsked: true })
  read.answer.resolve()
  const root = setup.mock.sessions.find((item) => item.id === target.id)!.directory
  const folder = { away: true }
  await page.route("**/*", (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const asked = url.searchParams.get("directory") ?? decodeURIComponent(request.headers()["x-vector-directory"] ?? "")
    // The chat itself is asked for without its folder: the engine knows where it stands.
    const chat = url.pathname === `/session/${target.id}` || url.pathname === `/session/${target.id}/message`
    if (!folder.away || (asked !== root && !chat)) return route.fallback()
    return route.fulfill({
      status: 500,
      headers: { "access-control-allow-origin": "*" },
      json: { name: "DirectoryUnavailableError", data: { message: "The requested directory is unavailable." } },
    })
  })
  // With nothing to answer it is one of its repository's older sessions.
  await page.getByRole("button", { name: "Show 1 session", exact: true }).click()
  await row(page, target.id).click()
  const missing = page.locator("[data-vxs-session-missing]")
  await expect(missing.getByRole("heading")).toHaveText("This chat’s folder can’t be found")
  folder.away = false
  await missing.getByRole("button", { name: "Try again" }).click()
  await expect(question(page, LAST)).toBeVisible()
  await box(page).click()
  await page.keyboard.type("Go on with the release")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.map((item) => item.parts[0]?.text)).toEqual(["Go on with the release"])
  // The folder's models could not be read for a moment. That says nothing about the one that was chosen.
  await expect(page.getByText("Saved model unavailable")).toHaveCount(0)
})

test("a chat whose server does not answer for a moment comes with another try", async ({ page }) => {
  const target = TARGETS[0]!
  const { read } = await open(page, target.id)
  read.answer.resolve()
  const server = { away: true, back: Promise.withResolvers<void>() }
  await page.route(new RegExp(`/session/${target.id}(?:\\?|$)`), (route) =>
    server.away && route.request().resourceType() !== "document"
      ? route.fulfill({ status: 502, headers: { "access-control-allow-origin": "*" }, json: {} })
      : route.fallback(),
  )
  // Nor do the lists, one of which holds this chat: it would open from there.
  await page.route(/\/session\?/, async (route) => {
    await server.back.promise
    await route.fallback()
  })
  await page.goto(`/server/${base64Encode("http://127.0.0.1:4096")}/session/${target.id}`)
  await expect(page.getByRole("heading", { name: "Something went wrong" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Restart" })).toBeVisible()
  server.away = false
  server.back.resolve()
  await page.getByRole("button", { name: "Try again" }).click()
  await expect(question(page, LAST)).toBeVisible()
})

test("one message that comes by itself is not taken for the conversation", async ({ page }) => {
  const target = TARGETS[0]!
  const items = questions(target.id)
  const { read, tell } = await open(page, target.id, items)
  read.fails = true
  await row(page, target.id).click()
  await expect(loading(page)).toBeVisible()
  // From another window, while the chat is still being read.
  const [any] = questions(target.id, 1)
  const other = {
    info: { ...any!.info, id: "msg_other", time: { created: minutes(1) } },
    parts: [{ ...any!.parts[0]!, id: "prt_other", messageID: "msg_other", text: "From another window" }],
  }
  items.push(other)
  tell("message.updated", { info: other.info })
  tell("message.part.updated", { part: other.parts[0] })
  await page.waitForTimeout(1_000)
  await expect(loading(page)).toBeVisible()
  await expect(question(page, "From another window")).toHaveCount(0)
  read.answer.resolve()
  await expect(page.getByRole("alert").getByText(FAILED)).toBeVisible()
  read.fails = false
  await page.getByRole("button", { name: "Try again", exact: true }).click()
  await expect(question(page, LAST)).toBeVisible()
  await expect(question(page, "From another window")).toBeVisible()
})

test.describe("a message sent before the chat arrived", () => {
  const target = TARGETS[0]!

  async function send(page: Page, text: string, items?: unknown[]) {
    const opened = await open(page, target.id, items)
    await row(page, target.id).click()
    await expect(loading(page)).toBeVisible()
    await box(page).click()
    await page.keyboard.type(text)
    await page.keyboard.press("Enter")
    // Pressed twice it is still one message.
    await page.keyboard.press("Enter")
    await page.waitForTimeout(500)
    expect(opened.sent).toEqual([])
    await expect(box(page)).toHaveText(text)
    return opened
  }

  test("goes out once with what the chat brings: its model, and what a short answer answers", async ({ page }) => {
    const { read, sent } = await send(page, "ok", asking(target.id))
    read.answer.resolve()
    await expect(page.getByText(ASKED)).toBeVisible()
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]).toMatchObject({ agent: "build", model: OWN })
    expect(sent[0]!.parts[0]!.text).toBe("ok")
    await expect(box(page)).toHaveText("")
    await expect(box(page)).toBeFocused()
    const at = async (locator: Locator) => (await locator.boundingBox())!.y
    expect(await at(question(page, "ok"))).toBeGreaterThan(await at(page.getByText(ASKED)))
    await page.waitForTimeout(500)
    expect(sent).toHaveLength(1)
  })

  test("no chip names a model, an effort or a speed before the chat has brought its own", async ({ page }) => {
    const { read } = await open(page, target.id, asking(target.id))
    const chips = page.locator(
      '[data-component="vxs-chip-row"] [data-chip]:is([data-chip="model"], [data-chip="effort"], [data-chip="speed"])',
    )
    await expect(chips.first()).toBeVisible()
    await row(page, target.id).click()
    await expect(loading(page)).toBeVisible()
    await expect(page.getByRole("button", { name: "Mode: Manual", exact: true })).toBeVisible()
    await expect(chips).toHaveCount(0)
    read.answer.resolve()
    await expect(page.locator('[data-chip="model"]')).toContainText("Kimi")
    await expect(page.locator('[data-chip="speed"]')).toBeVisible()
  })

  test("does not start Deep research, which nothing named when it was sent, before it is sent again", async ({
    page,
  }) => {
    const researched = asking(target.id).map((message) => ({
      ...message,
      info: { ...message.info, agent: "research" },
    }))
    const { read, sent } = await send(page, "ok", researched)
    read.answer.resolve()
    await expect(page.getByText(ASKED)).toBeVisible()
    await expect(page.getByText("This conversation runs Deep research. Send it again to start one.")).toBeVisible()
    await expect(page.locator('[data-chip="speed"]')).toContainText("Deep research")
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
    await expect(box(page)).toHaveText("ok")
    await expect(box(page)).toBeFocused()
    await page.keyboard.press("Enter")
    await expect.poll(() => sent.map((message) => message.agent)).toEqual(["research"])
  })

  test("stays in the box when the chat cannot be read, and Try again keeps the keyboard", async ({ page }) => {
    const { read, sent } = await send(page, "Sent early", asking(target.id)).then((opened) => {
      opened.read.fails = true
      return opened
    })
    read.answer.resolve()
    await expect(page.getByRole("alert").getByText(FAILED)).toBeVisible()
    await expect(box(page)).toHaveText("Sent early")
    const again = page.getByRole("button", { name: "Try again", exact: true })
    await again.focus()
    read.answer = Promise.withResolvers<void>()
    await page.keyboard.press("Enter")
    // Read again, refused again: the button is there all the while and has the keyboard.
    await expect(again).toHaveAttribute("aria-disabled", "true")
    await expect(again).toBeFocused()
    read.answer.resolve()
    await expect(again).toHaveAttribute("aria-disabled", "false")
    await expect(again).toBeFocused()
    expect(sent).toEqual([])
    read.fails = false
    await page.keyboard.press("Enter")
    await expect(page.getByText(ASKED)).toBeVisible()
    // It was not sent behind anybody's back.
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
    await box(page).click()
    await page.keyboard.press("Enter")
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]).toMatchObject({ agent: "build", model: OWN })
  })

  test("is not sent when its words change meanwhile, and says so", async ({ page }) => {
    const { read, sent } = await send(page, "Sent early", asking(target.id))
    await page.keyboard.type(" or late")
    await expect(page.getByText("Your message was not sent", { exact: true })).toBeVisible()
    read.answer.resolve()
    await expect(page.getByText(ASKED)).toBeVisible()
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
    await expect(box(page)).toHaveText("Sent early or late")
  })

  test("is not sent when its comment is taken away meanwhile, and the running work goes on", async ({ page }) => {
    const root = base64Encode(projects[0]!.directory)
    const kept = `vector.workspace.${root.slice(0, 12)}.${checksum(root)}.dat:session:${target.id}:prompt`
    const { setup, read, sent } = await open(page, target.id, asking(target.id), {
      [kept]: JSON.stringify({
        prompt: [{ type: "text", content: "", start: 0, end: 0 }],
        context: { items: [{ type: "file", path: "src/limits.ts", comment: "Why 260?", commentID: "one" }] },
      }),
    })
    const statuses = setup.mock.sessionStatus as Record<string, unknown>
    statuses[target.id] = { type: "busy" }
    await page.reload()
    const stopped: string[] = []
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/(?:abort|stop)$/.test(new URL(request.url()).pathname))
        stopped.push(request.url())
    })
    await row(page, target.id).click()
    await expect(loading(page)).toBeVisible()
    await expect(page.getByText("Why 260?")).toBeVisible()
    await box(page).click()
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    await page.getByRole("button", { name: "Remove file from context" }).click()
    await expect(page.getByText("Your message was not sent", { exact: true })).toBeVisible()
    read.answer.resolve()
    await expect(page.getByText(ASKED)).toBeVisible()
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
    expect(stopped).toEqual([])
  })

  test("is not sent once the agent was stopped meanwhile, and says so", async ({ page }) => {
    const { read, sent, tell } = await open(page, target.id, asking(target.id))
    const stopped = page.waitForRequest((request) => new URL(request.url()).pathname === `/session/${target.id}/abort`)
    tell("session.status", { sessionID: target.id, status: { type: "busy" } })
    await row(page, target.id).click()
    await expect(loading(page)).toBeVisible()
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible()
    await box(page).click()
    await page.keyboard.type("Sent early")
    await page.keyboard.press("Enter")
    await page.keyboard.press("Escape")
    await stopped
    await expect(page.getByText("Your message was not sent", { exact: true })).toBeVisible()
    read.answer.resolve()
    await expect(page.getByText(ASKED)).toBeVisible()
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
    await expect(box(page)).toHaveText("Sent early")
    await page.keyboard.press("Enter")
    await expect.poll(() => sent.length).toBe(1)
  })

  for (const change of [
    {
      what: "words that become a command",
      text: "delete the old logs",
      keys: ["Home", "!"],
      left: "delete the old logs",
    },
    { what: "a command that becomes words", text: "!ls -la", keys: ["Escape"], left: "ls -la" },
  ])
    test(`is not sent as something else: ${change.what}`, async ({ page }) => {
      const { read, sent, others } = await open(page, target.id, asking(target.id))
      await row(page, target.id).click()
      await expect(loading(page)).toBeVisible()
      await box(page).click()
      await page.keyboard.type(change.text)
      await page.keyboard.press("Enter")
      for (const key of change.keys) await page.keyboard.press(key)
      await expect(page.getByText("Your message was not sent", { exact: true })).toBeVisible()
      read.answer.resolve()
      await expect(page.getByText(ASKED)).toBeVisible()
      await page.waitForTimeout(500)
      expect([...sent, ...others]).toEqual([])
      await expect(box(page)).toHaveText(change.left)
    })

  test("does not go out with Full access that was given after Send", async ({ page }) => {
    const { read, sent } = await open(page, target.id, asking(target.id))
    await row(page, target.id).click()
    await expect(loading(page)).toBeVisible()
    await box(page).click()
    await page.keyboard.type("Sent early")
    await page.keyboard.press("Enter")
    await page.getByRole("button", { name: "Mode: Manual", exact: true }).click()
    await page.getByRole("menuitemradio", { name: /^Full access/ }).click()
    await expect(page.getByText("Your message was not sent", { exact: true })).toBeVisible()
    read.answer.resolve()
    await expect(page.getByText(ASKED)).toBeVisible()
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
    await expect(box(page)).toHaveText("Sent early")
  })

  test("goes out in Plan mode when that was chosen after Send: it allows less", async ({ page }) => {
    const { read, sent } = await open(page, target.id, asking(target.id))
    await row(page, target.id).click()
    await expect(loading(page)).toBeVisible()
    await box(page).click()
    await page.keyboard.type("Sent early")
    await page.keyboard.press("Enter")
    await page.keyboard.press("Shift+Tab")
    await expect(page.getByRole("button", { name: "Mode: Plan", exact: true })).toBeVisible()
    read.answer.resolve()
    await expect.poll(() => sent.map((message) => message.agent)).toEqual(["plan"])
  })

  test("an answer to a plan that waits goes out in Plan mode, which comes with the chat", async ({ page }) => {
    const { read, sent } = await open(page, target.id, waitingPlan(target.id))
    await row(page, target.id).click()
    await expect(loading(page)).toBeVisible()
    await box(page).click()
    await page.keyboard.type("Yes, but keep the old names")
    await page.keyboard.press("Enter")
    read.answer.resolve()
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]).toMatchObject({ agent: "plan" })
    expect(sent[0]!.parts[0]!.text).toContain("Yes, but keep the old names")
    await expect(page.getByText("Your message was not sent", { exact: true })).toHaveCount(0)
  })

  test("a command goes out as a command", async ({ page }) => {
    const { read, sent, others } = await open(page, target.id, asking(target.id))
    await row(page, target.id).click()
    await expect(loading(page)).toBeVisible()
    await box(page).click()
    await page.keyboard.type("!ls -la")
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    expect(others).toEqual([])
    read.answer.resolve()
    await expect.poll(() => others.length).toBe(1)
    expect(others[0]).toMatchObject({ command: "ls -la", agent: "build", model: OWN })
    expect(sent).toEqual([])
  })

  test("goes with a session that is deleted meanwhile, and no notice names a box that is gone", async ({ page }) => {
    const { read, sent, tell, setup } = await send(page, "Sent early", asking(target.id))
    const info = setup.mock.sessions.find((session) => session.id === target.id)
    tell("session.deleted", { sessionID: target.id, info })
    await expect(loading(page)).toHaveCount(0)
    read.answer.resolve()
    await page.waitForTimeout(500)
    await expect(page.getByText("Your message was not sent", { exact: true })).toHaveCount(0)
    expect(sent).toEqual([])
  })

  test("is not sent when the person leaves meanwhile, says so, and waits in its box", async ({ page }) => {
    const { read, sent } = await send(page, "Sent early", asking(target.id))
    await row(page, READY.id).click()
    await expect(title(page)).toContainText(READY.title)
    await expect(page.getByText("It is still in its message box.", { exact: false })).toBeVisible()
    await expect(box(page)).toHaveText("")
    read.answer.resolve()
    await page.getByRole("button", { name: "Open session", exact: true }).click()
    await expect(page.getByText(ASKED)).toBeVisible()
    await expect(box(page)).toHaveText("Sent early")
    await page.waitForTimeout(500)
    expect(sent).toEqual([])
  })
})

test("a chat that is quick to read never shows its page without it", async ({ page }) => {
  const target = TARGETS[0]!
  // Answered inside the page, so a busy machine cannot make it slow.
  await page.addInitScript(
    ({ path, body }) => {
      const ask = window.fetch
      const answer: typeof fetch = Object.assign(
        (input: RequestInfo | URL, init?: RequestInit) =>
          new URL(input instanceof Request ? input.url : String(input), location.href).pathname === path
            ? Promise.resolve(new Response(body, { headers: { "content-type": "application/json" } }))
            : ask(input, init),
        ask,
      )
      window.fetch = answer
    },
    { path: `/session/${target.id}/message`, body: JSON.stringify(questions(target.id)) },
  )
  await open(page, target.id)
  await page.evaluate(() => {
    const drawn = { place: 0 }
    Object.assign(window, { drawn })
    new MutationObserver(() => {
      if (document.querySelector('[data-component="vxs-chat-place"]')) drawn.place++
    }).observe(document.body, { childList: true, subtree: true })
  })
  await row(page, target.id).click()
  await expect(question(page, LAST)).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { drawn: { place: number } }).drawn.place)).toBe(0)
})

test("with Changes open, coming back from Settings shows the chat's end, and the page never leaves the window", async ({
  page,
}) => {
  const { read } = await open(page, WARN_ID)
  read.answer.resolve()
  await expect(question(page, LAST)).toBeInViewport()
  await page.getByRole("button", { name: "Toggle review" }).click()
  await expect(page.getByRole("tab", { name: /^Changes/ })).toBeVisible()
  await page.evaluate(() => {
    const left: string[] = []
    Object.assign(window, { left })
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes)
          if (node.isConnected && node instanceof Element && node.querySelector("[data-vxs-transcript]"))
            left.push(node.className)
    }).observe(document, { subtree: true, childList: true })
  })
  for (const _ of [1, 2, 3]) {
    await page.getByRole("button", { name: "Settings", exact: true }).click()
    await page.getByRole("button", { name: "Back to Vector" }).click()
    await expect(question(page, LAST)).toBeInViewport()
    // The answer about the changes comes after the page is drawn.
    await page.waitForTimeout(500)
    await expect(question(page, LAST)).toBeInViewport()
  }
  expect(await page.evaluate(() => (window as unknown as { left: string[] }).left)).toEqual([])
})

// The list takes every row it has not drawn yet for a low one, and corrects the position when one comes in and is higher.
for (const animated of [true, false])
  test(`each Page Up moves the chat by a page, also where rows come in that were never drawn${animated ? "" : ", with animations off"}`, async ({
    page,
  }) => {
    // As the browser does where the system's animations are off: a smooth scroll is there at once.
    if (!animated)
      await page.addInitScript(() => {
        const scroll = Element.prototype.scrollTo as (options: ScrollToOptions) => void
        Element.prototype.scrollTo = function (options?: ScrollToOptions | number, top?: number) {
          if (typeof options === "number") return scroll.call(this, { left: options, top, behavior: "instant" })
          return scroll.call(this, { ...options, behavior: "instant" })
        }
      })
    const { read } = await open(page, WARN_ID, talk(WARN_ID, 90))
    read.answer.resolve()
    await expect(question(page, LAST)).toBeVisible()
    const chat = page.locator(".scroll-view__viewport", { has: page.locator("[data-timeline-row]") })
    await chat.focus()
    const height = await chat.evaluate((element) => {
      const watched = window as unknown as { moved: () => number }
      // How far the words themselves have moved: a row that stays in the page over one press is followed.
      const held = { key: "", top: 0 }
      const rows = () => [...element.querySelectorAll<HTMLElement>("[data-timeline-key]")]
      const top = (row: HTMLElement) => row.getBoundingClientRect().top - element.getBoundingClientRect().top
      watched.moved = () => {
        const before = rows().find((row) => row.dataset.timelineKey === held.key)
        const moved = before ? top(before) - held.top : 0
        const next = rows().find((row) => row.getBoundingClientRect().height > 0 && top(row) >= 0)!
        held.key = next.dataset.timelineKey!
        held.top = top(next)
        return Math.round(moved)
      }
      watched.moved()
      return element.clientHeight
    })
    const moved: number[] = []
    for (const _ of Array(12)) {
      await page.keyboard.press("PageUp")
      const last = { top: -1 }
      await expect
        .poll(
          async () => {
            const top = await chat.evaluate((element) => element.scrollTop)
            const still = top === last.top
            last.top = top
            return still
          },
          { intervals: [300] },
        )
        .toBe(true)
      moved.push(await page.evaluate(() => (window as unknown as { moved: () => number }).moved()))
    }
    expect(moved.filter((by) => Math.abs(by - height * 0.8) > 3)).toEqual([])
  })
