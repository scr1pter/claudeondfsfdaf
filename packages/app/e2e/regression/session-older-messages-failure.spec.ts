// A conversation too short to scroll reads its older messages by itself. When that fails it must not ask without end:
// it asks again when the person scrolls, when the connection returns, or when the session is opened again.
import { expect, test, type Page } from "@playwright/test"
import { seedSignature } from "../signature/flag"
import scenario, { installScenario, WARN_ID } from "../tools/signature-scenarios/base"

const OLDER = "The oldest message of this conversation"
const RECENT = "The newest message of this conversation"

/** One question, enough for a turn. */
function question(id: string, text: string, created: number) {
  return {
    info: {
      id,
      sessionID: WARN_ID,
      role: "user",
      time: { created },
      summary: { diffs: [] },
      agent: "build",
      model: { providerID: "codium", modelID: "auto" },
    },
    parts: [{ id: `prt_${id}`, sessionID: WARN_ID, messageID: id, type: "text", text }],
  }
}

async function open(page: Page, flag: boolean) {
  const setup = scenario()
  const server = { failing: true, asked: 0 }
  const errors: Error[] = []
  page.on("pageerror", (error) => errors.push(error))
  setup.mock.pageMessages = (id, _limit, before) => {
    if (id !== WARN_ID) return { items: [] }
    if (before) return { items: [question("msg_1", OLDER, Date.now() - 60_000)] }
    return { items: [question("msg_2", RECENT, Date.now() - 30_000)], cursor: "older" }
  }
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/\/message\?.*before=/, (route) => {
    if (route.request().method() !== "GET") return route.fallback()
    server.asked++
    if (!server.failing) return route.fallback()
    return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: {} })
  })
  await seedSignature(page, { on: flag, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.getByText(RECENT, { exact: true }).first()).toBeVisible()
  await expect.poll(() => server.asked).toBeGreaterThan(0)
  return { server, errors }
}

/** Has the page answer something else, which an endless loop would use to ask many more times. */
async function settled(page: Page) {
  for (let turn = 0; turn < 60; turn++) await page.evaluate(() => new Promise(requestAnimationFrame))
}

for (const flag of [false, true]) {
  test.describe(flag ? "new design" : "today's design", () => {
    test("a failed read is not repeated, and a scroll reads the older messages once they can be had", async ({ page }) => {
      const { server, errors } = await open(page, flag)
      await settled(page)
      expect(server.asked).toBe(1)
      expect(errors).toEqual([])
      await page.getByText(RECENT, { exact: true }).first().hover()
      await page.mouse.wheel(0, -200)
      await expect.poll(() => server.asked).toBe(2)
      await settled(page)
      expect(server.asked).toBe(2)
      server.failing = false
      await page.mouse.wheel(0, -200)
      await expect(page.getByText(OLDER, { exact: true }).first()).toBeAttached()
      expect(errors).toEqual([])
    })

    test("the older messages load by themselves when the connection returns", async ({ page }) => {
      const { server } = await open(page, flag)
      await settled(page)
      expect(server.asked).toBe(1)
      const lost = { value: true }
      await page.route(/\/global\/(health|event)/, (route) => (lost.value ? route.abort() : route.fallback()))
      const refused = { count: 0 }
      page.on("requestfailed", (request) => {
        if (request.url().includes("/global/health")) refused.count++
      })
      // The app tries each health check three times before it calls the server gone.
      await expect.poll(() => refused.count, { timeout: 30_000 }).toBeGreaterThanOrEqual(3)
      await settled(page)
      server.failing = false
      expect(server.asked).toBe(1)
      lost.value = false
      await expect(page.getByText(OLDER, { exact: true }).first()).toBeAttached({ timeout: 40_000 })
    })

    test("opening the session again reads the older messages", async ({ page }) => {
      const { server } = await open(page, flag)
      await settled(page)
      expect(server.asked).toBe(1)
      await page.getByText(flag ? "Recheck keyboard focus across menu reads" : "Home", { exact: true }).first().click()
      await expect(page.getByText(RECENT, { exact: true })).toHaveCount(0)
      server.failing = false
      await page.goBack()
      await expect(page.getByText(OLDER, { exact: true }).first()).toBeAttached()
      await settled(page)
      const loaded = server.asked
      await settled(page)
      expect(server.asked).toBe(loaded)
    })
  })
}
