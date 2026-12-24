// A session whose chat is slow to arrive (U53): a click always gets its page. The session shows itself after a moment,
// with its title and its message box, and its messages come in when they arrive. No other page waits for them.
// Run: bunx playwright test e2e/signature/slow-chat.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario, minutes, WARN_TITLE } from "../tools/signature-scenarios/base"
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

/** Opens the Warn session. The messages of `held` wait for `answer`; while `fails` is on they are refused instead. */
async function open(page: Page, held: string) {
  const setup = scenario()
  const read = { asked: Promise.withResolvers<void>(), answer: Promise.withResolvers<void>(), fails: false }
  const pageMessages = setup.mock.pageMessages
  setup.mock.pageMessages = (id, limit, before) =>
    id === held ? { items: questions(id) } : pageMessages(id, limit, before)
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
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator("[data-vxs-header]").getByText(WARN_TITLE)).toBeVisible()
  return { setup, read }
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

test("a message sent before the chat arrived goes out once and stays below what arrives", async ({ page }) => {
  const target = TARGETS[0]!
  const { read } = await open(page, target.id)
  const sent: string[] = []
  await page.route(new RegExp(`/session/${target.id}/prompt_async`), async (route) => {
    if (route.request().method() === "POST") sent.push(route.request().postData() ?? "")
    await route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" })
  })
  await row(page, target.id).click()
  await expect(loading(page)).toBeVisible()
  await box(page).click()
  await page.keyboard.type("Sent early")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.length).toBe(1)
  await expect(question(page, "Sent early")).toBeVisible()
  read.answer.resolve()
  await expect(question(page, LAST)).toBeVisible()
  await expect(question(page, "Sent early")).toBeVisible()
  const at = async (text: string) => (await question(page, text).boundingBox())!.y
  expect(await at("Sent early")).toBeGreaterThan(await at(LAST))
  expect(sent).toHaveLength(1)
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
