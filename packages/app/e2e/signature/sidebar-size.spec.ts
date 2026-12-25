// The sidebar's resize handle (U58, specs/1-concept.md 5.7): 228 to 460, the snap to the slim rail and to hidden, the
// keyboard, and what puts a drag back. Flag off, there is no handle.
// Run: bunx playwright test e2e/signature/sidebar-size.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import treeScenario from "../tools/signature-scenarios/sidebar"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function open(
  page: Page,
  input: { on?: boolean; width?: number; viewport?: number; storage?: Record<string, string> } = {},
) {
  const setup = treeScenario()
  await page.setViewportSize({ width: input.viewport ?? 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      ...(input.width ? { [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.width }) } : {}),
      ...input.storage,
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const handle = (page: Page) => page.getByRole("separator", { name: "Resize the sidebar" })
const sidebar = (page: Page) => page.locator("[data-vxs-sidebar]")
const stored = (page: Page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>, SIDEBAR_KEY)
const columns = (page: Page) =>
  page.evaluate(() => ({
    sidebar: Math.round(document.querySelector("[data-vxs-sidebar]")?.getBoundingClientRect().width ?? 0),
    stage: Math.round(parseFloat(getComputedStyle(document.querySelector("[data-vxs-stage]")!).paddingLeft)),
  }))

/** Presses the handle on the edge line and leaves the button down. */
async function grab(page: Page) {
  const box = (await handle(page).boundingBox())!
  await page.mouse.move(box.x + 4, 400)
  await page.mouse.down()
}
const pull = (page: Page, x: number) => page.mouse.move(x, 400, { steps: 4 })
async function expectColumns(page: Page, width: number) {
  await expect.poll(() => columns(page)).toEqual({ sidebar: width, stage: width })
}

test("a drag changes the width live, between 228 and 460, and stores it on release", async ({ page }) => {
  await open(page)
  await expectColumns(page, 300)
  await grab(page)
  await pull(page, 340)
  await expectColumns(page, 340)
  expect((await stored(page)).width ?? 300).toBe(300)
  await pull(page, 800)
  await expectColumns(page, 460)
  await pull(page, 205)
  await expectColumns(page, 228)
  await page.mouse.up()
  await expect.poll(async () => (await stored(page)).width).toBe(228)
  await page.reload()
  await expectColumns(page, 228)
})

test("in a narrow sidebar Update is its glyph alone, and the account keeps its name", async ({ page }) => {
  // A web build has no updater. The app's platform object inherits this one, which installs nothing.
  await page.addInitScript(() => {
    const state = { status: "ready", version: "2.0.1" }
    Object.defineProperty(Object.prototype, "updater", {
      value: { state: () => state, check: async () => state, install: async () => {} },
      writable: true,
      configurable: true,
    })
  })
  await open(page, {
    width: 383,
    storage: { "vector.signature.sample.v1": JSON.stringify({ account: { name: "You", plan: "Max" } }) },
  })
  const update = page.locator("[data-vector-update]")
  const name = page.locator('[data-component="vxs-account-chip"] [data-slot="name"]')
  await expect(update.getByText("Update", { exact: true })).toBeVisible()
  await handle(page).focus()
  await page.keyboard.press("Home")
  await expectColumns(page, 228)
  await expect(update.getByText("Update", { exact: true })).toBeHidden()
  await expect(update).toHaveAccessibleName(/2\.0\.1/)
  const fits = () =>
    name.evaluate(
      (element) => element.getBoundingClientRect().right <= element.parentElement!.getBoundingClientRect().right,
    )
  await expect.poll(fits).toBe(true)
})

test("dragging on snaps to the rail and then hides, and pulling back undoes both", async ({ page }) => {
  await open(page)
  await grab(page)
  await pull(page, 120)
  await expect(sidebar(page)).toHaveAttribute("data-mode", "rail")
  await expectColumns(page, 52)
  await pull(page, 2)
  await expect(sidebar(page)).toHaveCount(0)
  await pull(page, 120)
  await expect(sidebar(page)).toHaveAttribute("data-mode", "rail")
  await pull(page, 320)
  await expectColumns(page, 320)
  await page.mouse.up()
  await expect.poll(async () => (await stored(page)).width).toBe(320)
})

test("released on the rail or hidden, the toggle remembers it and the last full width comes back", async ({ page }) => {
  await open(page)
  await grab(page)
  await pull(page, 100)
  await page.mouse.up()
  await expect.poll(async () => (await stored(page)).mode).toBe("rail")
  expect(await stored(page)).toMatchObject({ collapsed: "rail" })
  // "mod" follows the page's platform, which this sample says is a Mac.
  const mod = await page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
  await page.keyboard.press(`${mod}+b`)
  await expectColumns(page, 300)
  await page.keyboard.press(`${mod}+b`)
  await expectColumns(page, 52)

  // The rail's own edge pulls it open at the pointer's width.
  await grab(page)
  await pull(page, 260)
  await page.mouse.up()
  await expectColumns(page, 260)

  await grab(page)
  await pull(page, 0)
  await page.mouse.up()
  await expect(sidebar(page)).toHaveCount(0)
  await expect(handle(page)).toHaveCount(0)
  expect(await stored(page)).toMatchObject({ mode: "hidden", collapsed: "hidden", width: 260 })
  await page.getByRole("button", { name: "Show sidebar" }).first().click()
  await expectColumns(page, 260)
})

test("a fast drag past the window's left edge hides, and a click on the edge changes nothing", async ({ page }) => {
  await open(page)
  await grab(page)
  await page.mouse.up()
  await expectColumns(page, 300)
  await grab(page)
  await page.mouse.move(-300, 400)
  await page.mouse.up()
  await expect(sidebar(page)).toHaveCount(0)
})

test("Esc puts the sidebar back, and rows do not stay held after a drag", async ({ page }) => {
  await open(page)
  await grab(page)
  await pull(page, 10)
  await expect(sidebar(page)).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expectColumns(page, 300)
  await page.mouse.up()
  await expectColumns(page, 300)
  expect((await stored(page)).mode ?? "expanded").toBe("expanded")

  await grab(page)
  await pull(page, 340)
  await page.mouse.up()
  // A verb still takes its click: nothing is left captured or pressed.
  await page.locator('[data-vxs-part="sidebar-verbs"] [aria-haspopup]').click()
  await expect(page.getByRole("menu", { name: "More" })).toBeVisible()
})

test("Esc during a drag leaves the side panel open; the next Esc closes it", async ({ page }) => {
  await open(page)
  const panel = page.locator("#review-panel")
  await page.locator('[data-vxs-tool="changes"]').click()
  await expect(panel).toHaveAttribute("aria-hidden", "false")
  await grab(page)
  await pull(page, 340)
  await expectColumns(page, 340)
  await page.keyboard.press("Escape")
  await expectColumns(page, 300)
  await expect(panel).toHaveAttribute("aria-hidden", "false")
  await page.mouse.up()
  await page.keyboard.press("Escape")
  await expect(panel).toHaveAttribute("aria-hidden", "true")
})

test("a narrow window draws the sidebar narrower, then as the rail, and the chosen width comes back", async ({
  page,
}) => {
  await open(page, { width: 383 })
  const wide = (width: number) => page.setViewportSize({ width, height: 860 })
  await expectColumns(page, 383)
  // The chat keeps 420 px for as long as the sidebar can give way.
  for (const [width, column] of [
    [880, 383],
    [800, 380],
    [700, 280],
    [640, 228],
    [639, 52],
    [500, 52],
  ] as const) {
    await wide(width)
    await expectColumns(page, column)
  }
  await expect(sidebar(page)).toHaveAttribute("data-mode", "rail")
  expect(await stored(page)).toMatchObject({ mode: "expanded", width: 383 })
  await wide(1360)
  await expectColumns(page, 383)
  expect(await stored(page)).toMatchObject({ mode: "expanded", width: 383, collapsed: "hidden" })
})

test("in a very narrow window Show sidebar opens it, and hiding it is remembered as ever", async ({ page }) => {
  await open(page, { viewport: 600 })
  const mod = await page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
  await expectColumns(page, 52)
  await page.locator('[data-rail="show"]').click()
  await expectColumns(page, 228)
  expect((await stored(page)).width ?? 300).toBe(300)
  await page.keyboard.press(`${mod}+b`)
  await expect(sidebar(page)).toHaveCount(0)
  await page.getByRole("button", { name: "Show sidebar" }).first().click()
  await expectColumns(page, 228)
  // Wide again and narrow again: it starts from the rail, as a start in a narrow window does.
  await page.setViewportSize({ width: 1360, height: 860 })
  await expectColumns(page, 300)
  await page.setViewportSize({ width: 600, height: 860 })
  await expectColumns(page, 52)
})

test("in a narrow window the handle's keys go on from what shows, and a step that does nothing stores nothing", async ({
  page,
}) => {
  await open(page, { viewport: 800, width: 383 })
  await expectColumns(page, 380)
  await handle(page).focus()
  await page.keyboard.press("ArrowRight")
  await expectColumns(page, 380)
  expect((await stored(page)).width).toBe(383)
  await page.keyboard.press("ArrowLeft")
  await expectColumns(page, 364)
  await expect.poll(async () => (await stored(page)).width).toBe(364)
})

test("double-click goes back to 300, in the top row too", async ({ page }) => {
  await open(page)
  await grab(page)
  await pull(page, 250)
  await page.mouse.up()
  await expectColumns(page, 250)
  await page.mouse.dblclick(249, 20)
  await expectColumns(page, 300)
})

test("the handle is a separator the keyboard works", async ({ page }) => {
  await open(page)
  await handle(page).focus()
  await expect(handle(page)).toHaveAttribute("aria-orientation", "vertical")
  await expect(handle(page)).toHaveAttribute("aria-valuemin", "52")
  await expect(handle(page)).toHaveAttribute("aria-valuemax", "460")
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "300")
  await page.keyboard.press("ArrowLeft")
  await expectColumns(page, 284)
  await page.keyboard.press("ArrowRight")
  await expectColumns(page, 300)
  await page.keyboard.press("Home")
  await expectColumns(page, 228)
  await page.keyboard.press("ArrowLeft")
  await expectColumns(page, 228)
  await page.keyboard.press("End")
  await expectColumns(page, 460)
  await page.keyboard.press("Enter")
  await expectColumns(page, 52)
  await expect(handle(page)).toBeFocused()
  await expect(handle(page)).toHaveAttribute("aria-valuenow", "52")
  await page.keyboard.press("Enter")
  await expectColumns(page, 460)
})

test("a drag stops where the chat would drop below 420", async ({ page }) => {
  await open(page, { viewport: 800 })
  await handle(page).focus()
  await page.keyboard.press("Home")
  await expectColumns(page, 228)
  await grab(page)
  await pull(page, 700)
  await page.mouse.up()
  await expectColumns(page, 380)
})

test("⌘B during a drag ends it, and what ⌘B chose stays", async ({ page }) => {
  await open(page)
  const mod = await page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
  await grab(page)
  await pull(page, 340)
  await page.keyboard.press(`${mod}+b`)
  await expect(sidebar(page)).toHaveCount(0)
  await pull(page, 350)
  await page.mouse.up()
  await expect(sidebar(page)).toHaveCount(0)
  expect(await stored(page)).toMatchObject({ mode: "hidden", width: 300 })
})

test("a drag writes nothing until release, and the release rebuilds nothing", async ({ page }) => {
  await open(page)
  await page.evaluate(() => {
    const writes: string[] = []
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key: string, value: string) {
      writes.push(key)
      set.call(this, key, value)
    }
    Object.assign(window, { writes })
  })
  const writes = () => page.evaluate(() => (window as unknown as { writes: string[] }).writes)
  await grab(page)
  // Moves within one mode write nothing at all; a snap changes what the toggle's command is called, once.
  await pull(page, 260)
  await pull(page, 420)
  await pull(page, 340)
  expect(await writes()).toEqual([])
  await pull(page, 100)
  await pull(page, 340)
  expect((await writes()).filter((key) => key === SIDEBAR_KEY)).toEqual([])
  await sidebar(page).evaluate((node) => node.setAttribute("data-marked", ""))
  await page.mouse.up()
  await expectColumns(page, 340)
  await expect(sidebar(page)).toHaveAttribute("data-marked", "")
  expect((await writes()).filter((key) => key === SIDEBAR_KEY)).toHaveLength(1)
})

test("a second press that drags is not a double-click", async ({ page }) => {
  await open(page)
  await page.mouse.click(299, 400)
  await page.mouse.down({ clickCount: 2 })
  await pull(page, 280)
  await page.mouse.up({ clickCount: 2 })
  await expectColumns(page, 281)
})

test("the list keeps its scroll place through the rail and back", async ({ page }) => {
  await open(page)
  await page.setViewportSize({ width: 1360, height: 560 })
  const list = page.locator('[data-vxs-part="sidebar-scroller"]')
  await list.evaluate((node) => node.scrollTo(0, 90))
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBe(90)
  await grab(page)
  await pull(page, 100)
  await expectColumns(page, 52)
  await pull(page, 383)
  await page.mouse.up()
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBe(90)
})

test("flag off: no handle", async ({ page }) => {
  await open(page, { on: false })
  await expect(page.locator("[data-vector-mode-switch]").first()).toBeAttached()
  await expect(page.locator('[data-vxs-part="sidebar-resize"]')).toHaveCount(0)
})
