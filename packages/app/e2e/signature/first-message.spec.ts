// The first message of a new session (U53): the session opens whatever else the page reads meanwhile, and the stage is
// never empty on the way. The page once stayed on the new session screen for good: a read that started after Enter
// emptied the page while the session's own page was already on its way. That these reads no longer empty it is proved
// here; that a move ends on its page even when one does, in src/signature/frame/route-stage.test.tsx.
// Run: bunx playwright test e2e/signature/first-message.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/new-session"
import { seedSignature } from "./flag"

const TEXT = "Warn when a finding has no evidence"
const cors = { "access-control-allow-origin": "*" }
const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  headers: cors,
  body: JSON.stringify(body),
})
const policy = {
  enabled: false,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
  models: [],
}

/** The page's own reads name the folder; the sidebar's, which stands outside the page, names none. */
const ofPage = (url: string) => new URL(url).searchParams.has("directory")

/**
 * A new session whose engine reloads its settings while the first message makes the session, so the page reads zero data
 * retention for the first time then. That read is answered after the session was made, the messages after the read.
 */
async function open(page: Page, input: { late: boolean }) {
  const setup = scenario({})
  const engine = { reloaded: false, told: false }
  const read = { started: Promise.withResolvers<void>(), answer: Promise.withResolvers<void>() }
  const messages = Promise.withResolvers<void>()
  await page.setViewportSize({ width: 1360, height: 860 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(
    page,
    {
      ...setup,
      mock: {
        ...setup.mock,
        capabilities: () => ({ zeroDataRetention: engine.reloaded }),
        eventRetry: 200,
        events: () => {
          if (!engine.reloaded || engine.told) return []
          engine.told = true
          return [{ payload: { type: "global.disposed", properties: {} } }]
        },
      },
    },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  await page.route(/\/zdr(?:\?|$)/, async (route) => {
    if (ofPage(route.request().url())) {
      read.started.resolve()
      await read.answer.promise
    }
    await route.fulfill(json(policy)).catch(() => undefined)
  })
  await page.route(/\/session(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    if (input.late) {
      engine.reloaded = true
      await read.started.promise
    }
    await route.fulfill(
      json({
        id: "ses_new",
        slug: "new",
        projectID: "proj_vector",
        directory: setup.directory,
        title: "New session",
        version: "dev",
        time: { created: Date.now(), updated: Date.now() },
      }),
    )
  })
  await page.route(/\/session\/ses_new\/message(?:\?|$)/, async (route) => {
    // The session's page is being made: only now may the late read end, and the messages come after it.
    read.answer.resolve()
    if (input.late) await messages.promise
    await route.fallback().catch(() => undefined)
  })
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, (route) =>
    route.fulfill({ status: 204, headers: cors, body: "" }),
  )
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths["new-session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator('[data-vxs-part="new-dock"] [data-component="prompt-input"]')).toBeFocused()
  return { read, messages }
}

/** Notes every moment the stage shows nothing at all, from now on. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const empty: string[] = []
    Object.assign(window, { emptyStage: empty })
    const stage = document.querySelector("[data-vector-main-stage]")!
    new MutationObserver(() => {
      if (!stage.textContent?.trim()) empty.push(location.pathname)
    }).observe(stage, { childList: true, subtree: true })
  })
const empty = (page: Page) => page.evaluate(() => (window as unknown as { emptyStage: string[] }).emptyStage)

async function send(page: Page) {
  await page.keyboard.type(TEXT)
  await watch(page)
  await page.keyboard.press("Enter")
}

async function expectSession(page: Page) {
  await expect(page).toHaveURL(/\/session\/ses_new$/)
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(0)
  await expect(page.locator('[data-component="user-message"]')).toContainText(TEXT)
}

test("the session opens although the page starts to read something after Enter", async ({ page }) => {
  const { messages } = await open(page, { late: true })
  const late = page.waitForResponse((response) => /\/zdr\?/.test(response.url()) && ofPage(response.url()))
  await send(page)
  await (await late).finished()
  // The late answer is drawn before the messages come: the order that left the new session screen standing.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  messages.resolve()
  await expectSession(page)
  expect(await empty(page)).toEqual([])
})

test("the stage is never empty between the first message and its session", async ({ page }) => {
  await open(page, { late: false })
  await send(page)
  await expectSession(page)
  expect(await empty(page)).toEqual([])
})

test("a half-written message outlives turning the design off, and on again at the next start", async ({ page }) => {
  await open(page, { late: false })
  const box = page.locator('[data-component="prompt-input"]')
  const design = page.locator('html[data-shell="signature"]')
  await page.keyboard.type(TEXT)
  await page.getByRole("button", { name: "Search", exact: true }).click()
  const search = page.getByRole("dialog", { name: "Search" })
  await expect(search).toBeVisible()
  await page.keyboard.type("Signature: toggle")
  await search.getByText("Signature: toggle (dev)", { exact: true }).click()
  await expect(design).toHaveCount(0)
  await expect(box).toHaveText(TEXT)

  // seedSignature turns it on whenever the page loads.
  await page.reload()
  await expect(design).toHaveCount(1)
  await expect(box).toHaveText(TEXT)
  await box.click()
  await page.keyboard.press("Enter")
  await expectSession(page)
})
