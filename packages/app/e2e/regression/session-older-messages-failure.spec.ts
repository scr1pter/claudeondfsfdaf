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

async function open(page: Page, flag: boolean, options: { recent?: number } = {}) {
  const setup = scenario()
  const server = { failing: true, asked: 0 }
  const errors: Error[] = []
  page.on("pageerror", (error) => errors.push(error))
  setup.mock.pageMessages = (id, _limit, before) => {
    if (id !== WARN_ID) return { items: [] }
    if (before) return { items: [question("msg_1", OLDER, Date.now() - 60_000)] }
    const recent = Array.from({ length: options.recent ?? 1 }, (_, index) =>
      question(`msg_2${String(index).padStart(3, "0")}`, index ? `Message ${index}` : RECENT, Date.now() - 30_000 + index),
    )
    return { items: recent, cursor: "older" }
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
  await expect(page.getByText(options.recent ? `Message ${options.recent - 1}` : RECENT, { exact: true }).first()).toBeVisible()
  if (options.recent) return { server, errors }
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

    test("a long conversation asks again at its top, by the wheel and by the scrollbar", async ({ page }) => {
      const { server } = await open(page, flag, { recent: 60 })
      const top = async () => {
        await expect(async () => {
          await page.mouse.wheel(0, -3000)
          await expect(page.getByText(RECENT, { exact: true }).first()).toBeInViewport({ timeout: 500 })
        }).toPass()
      }
      await page.getByText("Message 59", { exact: true }).first().hover()
      await top()
      await expect.poll(() => server.asked).toBeGreaterThan(0)
      await page.waitForTimeout(400)
      const first = server.asked
      // Nothing is left to scroll, so only the wheel itself can say it.
      await page.mouse.wheel(0, -200)
      await expect.poll(() => server.asked).toBe(first + 1)
      server.failing = false
      // What the scrollbar's thumb does: the place changes and no gesture is seen.
      const place = (value: number) =>
        page
          .getByText(RECENT, { exact: true })
          .first()
          .evaluate((node, value) => {
            const boxes: Element[] = []
            for (let box = node.parentElement; box; box = box.parentElement) boxes.push(box)
            boxes.find((box) => box.scrollHeight > box.clientHeight + 200 && getComputedStyle(box).overflowY !== "visible")!.scrollTop =
              value
          }, value)
      await page.waitForTimeout(400)
      await place(400)
      await settled(page)
      await place(0)
      await expect(page.getByText(OLDER, { exact: true }).first()).toBeAttached()
    })

    test("a link to a message that cannot be read asks once", async ({ page }) => {
      const { server } = await open(page, flag, { recent: 60 })
      await page.evaluate(() => (location.hash = "#message-msg_1"))
      await expect.poll(() => server.asked).toBeGreaterThan(0)
      await settled(page)
      expect(server.asked).toBe(1)
    })
  })
}
