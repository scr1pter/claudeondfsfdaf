// "Vector's engine stopped" (U56.10): the built-in engine stops while Vector runs, and one line and Restart take the
// window. The page is the whole app on a stand-in for the desktop (e2e/fixtures/engine-stopped.tsx); a fake engine
// answers, and Restart only counts.
// Run: bunx playwright test e2e/signature/engine-stopped.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/sidebar"
import { seedSignature } from "./flag"

async function open(
  page: Page,
  input: { on?: boolean; query?: string; size?: { width: number; height: number } } = {},
) {
  const setup = scenario()
  await page.setViewportSize(input.size ?? { width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: input.on, storage: setup.storage })
  await page.goto(`/e2e/fixtures/engine-stopped.html?${input.query ?? ""}`)
}

const launched = (page: Page) => page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
const stop = (page: Page) => page.evaluate(() => (window as unknown as { engine: { stop(): void } }).engine.stop())
const restarts = (page: Page) =>
  page.evaluate(() => (window as unknown as { engine: { restarts: number } }).engine.restarts)
const notice = (page: Page) => page.locator('[data-vxs-screen="engine-stopped"]')
const sidebar = (page: Page) => page.locator("[data-vxs-sidebar]")

test("it takes the whole window, and only Restart restarts", async ({ page }) => {
  await open(page)
  await launched(page)
  await expect(sidebar(page)).toBeVisible()
  await stop(page)
  await expect(notice(page).getByRole("alert")).toHaveText("Vector's engine stopped.")
  await expect(sidebar(page)).toHaveCount(0)
  await page.waitForTimeout(1000)
  expect(await restarts(page)).toBe(0)
  const restart = notice(page).getByRole("button", { name: "Restart", exact: true })
  await restart.click()
  expect(await restarts(page)).toBe(1)
})

test("on Windows it reaches the window's top, and its top edge moves the window", async ({ page }) => {
  await open(page, { query: "os=windows" })
  await launched(page)
  await stop(page)
  await expect(notice(page)).toBeVisible()
  await expect(page.locator("[data-vector-native-window-chrome]")).toHaveCount(0)
  expect(await notice(page).boundingBox()).toEqual({ x: 0, y: 0, width: 1520, height: 900 })
  const edge = await notice(page).evaluate((screen) => {
    const style = getComputedStyle(screen, "::before")
    return { top: style.top, width: style.width, height: style.height, region: style.getPropertyValue("app-region") }
  })
  expect(edge).toEqual({ top: "0px", width: "1520px", height: "44px", region: "drag" })
})

test("Restart is the first stop of the keyboard", async ({ page }) => {
  await open(page)
  await launched(page)
  await stop(page)
  const restart = notice(page).getByRole("button", { name: "Restart", exact: true })
  await expect(restart).toBeVisible()
  await page.keyboard.press("Tab")
  await expect(restart).toBeFocused()
  await page.keyboard.press("Enter")
  expect(await restarts(page)).toBe(1)
})

for (const size of [
  { width: 1520, height: 900 },
  { width: 900, height: 600 },
])
  test(`its sizes at ${size.width} x ${size.height} are the failed launch's`, async ({ page }) => {
    await open(page, { size })
    await launched(page)
    await stop(page)
    await expect(notice(page)).toBeVisible()
    const sizes = await notice(page).evaluate((screen) => {
      const tile = screen.querySelector('[data-part="tile"]')!
      const line = screen.querySelector("p")!
      const boxes = [tile, line, screen.querySelector("button")!].map((part) => part.getBoundingClientRect())
      const window = screen.getBoundingClientRect()
      const type = getComputedStyle(line)
      return {
        window: [window.x, window.y, window.width, window.height],
        tile: [boxes[0].width, boxes[0].height, getComputedStyle(tile).borderRadius],
        line: [boxes[1].height, `${type.fontWeight} ${type.fontSize}/${type.lineHeight}`],
        button: boxes[2].height,
        gaps: [boxes[1].top - boxes[0].bottom, boxes[2].top - boxes[1].bottom],
        top: boxes[0].top,
        // The button is as wide as its word, which is no whole number of pixels.
        centres: boxes.map((box) => Math.round((box.x + box.width / 2) * 10) / 10),
      }
    })
    expect(sizes).toEqual({
      window: [0, 0, size.width, size.height],
      tile: [56, 56, "13px"],
      line: [18, "400 13px/18px"],
      button: 28,
      gaps: [16, 16],
      top: (size.height - 134) / 2,
      centres: [size.width / 2, size.width / 2, size.width / 2],
    })
  })

test("an engine that stops during the launch takes the launch screen away", async ({ page }) => {
  await open(page, { query: "stop=now" })
  await launched(page)
  await expect(notice(page).getByRole("button", { name: "Restart" })).toBeInViewport({ ratio: 1 })
  await expect(sidebar(page)).toHaveCount(0)
})

test("with another computer's server active the app stays", async ({ page }) => {
  await open(page, { query: "server=other" })
  await launched(page)
  await expect(sidebar(page)).toBeVisible()
  await stop(page)
  await page.waitForTimeout(500)
  await expect(notice(page)).toHaveCount(0)
  await expect(sidebar(page)).toBeVisible()
  expect(await restarts(page)).toBe(0)
})

test("with the switch off it is today's page", async ({ page }) => {
  await open(page, { on: false })
  await launched(page)
  await stop(page)
  const today = page.getByRole("alert").filter({ hasText: "Vector's engine stopped." })
  await expect(today).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
  await expect(page.locator('[data-component^="vxs-"]')).toHaveCount(0)
  await today.getByRole("button", { name: "Restart", exact: true }).click()
  expect(await restarts(page)).toBe(1)
})
