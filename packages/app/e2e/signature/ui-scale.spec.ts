// Settings › Accessibility › UI scaling, as it is on the screen: Playwright's boxes and its mouse are the window's own
// pixels, whatever the page is told. The desktop app zooms its window instead (test-browser/window-scale.test.ts).
// Run: bunx playwright test e2e/signature/ui-scale.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario from "../tools/signature-scenarios/session-tools"
import { seedSignature } from "./flag"

const WINDOW = { width: 1500, height: 900 }

async function open(page: Page, scale: number) {
  const setup = scenario({ terminals: true })
  await page.setViewportSize(WINDOW)
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { settings: { accessibility: { uiScale: scale } }, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(editor(page)).toBeVisible()
}

const sidebar = (page: Page) => page.locator("[data-vxs-sidebar]")
const editor = (page: Page) => page.locator('[data-vxs-composer="box"]').filter({ visible: true }).first()
const box = async (target: Locator) => {
  const found = await target.boundingBox()
  if (!found) throw new Error("not on the screen")
  return { ...found, right: found.x + found.width, bottom: found.y + found.height }
}
const near = (value: number, wanted: number, by = 1.5) => expect(Math.abs(value - wanted)).toBeLessThanOrEqual(by)

for (const scale of [0.85, 1, 1.25]) {
  test(`at ${scale * 100} % controls are that size and the frame fills the window`, async ({ page }) => {
    await open(page, scale)
    const gear = await box(sidebar(page).getByRole("button", { name: "Settings", exact: true }))
    near(gear.width, 28 * scale, 0.6)
    near(gear.height, 28 * scale, 0.6)
    const column = await box(sidebar(page))
    near(column.width, 300 * scale)
    near(column.height, WINDOW.height, 3)
    const message = await box(editor(page))
    expect(message.x).toBeGreaterThanOrEqual(column.right)
    expect(message.right).toBeLessThanOrEqual(WINDOW.width)
    expect(message.bottom).toBeLessThanOrEqual(WINDOW.height)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    ).toBe(true)
  })

  test(`at ${scale * 100} % menus, tooltips and pickers stand at their buttons, inside the window`, async ({
    page,
  }) => {
    await open(page, scale)
    const more = sidebar(page).getByRole("button", { name: "More", exact: true })
    // An open menu hides the rest of the page from roles: the button is measured before it.
    const button = await box(more)
    await more.click()
    const menu = page.getByRole("menu").first()
    await expect(menu).toBeVisible()
    const list = await box(menu)
    // Below, above or beside it, never away from it.
    const gap = Math.max(list.x - button.right, button.x - list.right, list.y - button.bottom, button.y - list.bottom)
    expect(gap).toBeLessThanOrEqual(12 * scale)
    expect(list.bottom).toBeLessThanOrEqual(WINDOW.height)
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)

    const chip = page.locator('[data-action="prompt-model"]').filter({ visible: true }).first()
    const from = await box(chip)
    await chip.click()
    const picker = page.locator('[data-vxs="popover"], [data-vxs-model-picker]').filter({ visible: true }).first()
    await expect(picker).toBeVisible()
    const shown = await box(picker)
    // It stands on the message box.
    const message = await box(editor(page))
    expect(shown.x).toBeLessThanOrEqual(from.right)
    expect(shown.right).toBeGreaterThanOrEqual(from.x)
    expect(shown.y).toBeGreaterThanOrEqual(0)
    expect(shown.right).toBeLessThanOrEqual(WINDOW.width)
    expect(Math.abs(shown.bottom - message.y)).toBeLessThanOrEqual(16 * scale)
  })

  test(`at ${scale * 100} % the sidebar's edge stays under the pointer`, async ({ page }) => {
    await open(page, scale)
    const edge = async () => (await box(sidebar(page))).right
    const start = await edge()
    await page.mouse.move(start, 450)
    await page.mouse.down()
    await page.mouse.move(start - 30, 450)
    await page.mouse.move(start - 60, 450, { steps: 4 })
    await expect.poll(async () => Math.abs((await edge()) - (start - 60))).toBeLessThanOrEqual(2)
    await page.mouse.up()
    near(await edge(), start - 60, 2)
  })

  test(`at ${scale * 100} % the terminal fills its panel`, async ({ page }) => {
    await open(page, scale)
    await page.keyboard.press("Control+`")
    const panel = page.locator("#terminal-panel")
    await expect(panel).toHaveAttribute("aria-hidden", "false")
    const canvas = panel.locator("canvas").filter({ visible: true }).first()
    await expect(canvas).toBeVisible()
    await expect
      .poll(async () => {
        const [inner, outer] = [await box(canvas), await box(panel)]
        return (
          outer.right - inner.right >= -1 && outer.right - inner.right < 40 * scale && inner.bottom <= outer.bottom + 1
        )
      })
      .toBe(true)
    near((await box(panel)).right, WINDOW.width, 12 * scale)
  })
}

for (const scale of [1, 1.35])
  test(`at ${scale * 100} % a script reads the pointer inside a control in the control's own pixels`, async ({
    page,
  }) => {
    await open(page, scale)
    // The terminal turns `offsetX` into a letter, the editor `clientX` against its rectangle.
    const target = await box(editor(page))
    await page.evaluate(() => {
      const node = [...document.querySelectorAll<HTMLElement>('[data-vxs-composer="box"]')].find(
        (item) => item.offsetWidth > 0,
      )!
      const cover = node.appendChild(document.createElement("i"))
      cover.style.cssText = "position:absolute;inset:0;z-index:99"
      cover.addEventListener("mousedown", (event) => {
        cover.dataset.read = JSON.stringify([event.offsetX, event.clientX - cover.getBoundingClientRect().x])
      })
    })
    await page.mouse.click(target.x + 100 * scale, target.y + 10 * scale)
    const [inside, against] = JSON.parse((await page.locator("i[data-read]").getAttribute("data-read")) ?? "[]")
    near(inside, 100)
    near(against, 100)
  })

for (const scale of [0.85, 1.25, 1.5]) {
  test(`at ${scale * 100} % Settings fills the window, its navigation in the scale's own size`, async ({ page }) => {
    await open(page, scale)
    await page.goto("/place/settings/general")
    const root = page.locator('[data-vxs-settings="root"]')
    const nav = root.locator('[data-vxs-settings="nav"]')
    await expect(nav).toBeVisible()
    // The window as wide as the page sees it (search-index.tsx): the whole navigation, a narrower one, and the rail.
    for (const [seen, wide] of [
      [1100, 300],
      [800, 240],
      [700, 52],
    ] as const) {
      const width = Math.round(seen * scale)
      await page.setViewportSize({ width, height: 900 })
      await expect.poll(async () => Math.abs((await box(nav)).width - wide * scale)).toBeLessThanOrEqual(2)
      const all = await box(root)
      near(all.x, 0)
      near(all.right, width, 2)
      // A development server draws a strip of numbers, 21 px of the page's, under everything.
      expect(all.bottom).toBeGreaterThanOrEqual(900 - 21 * scale - 2)
      expect(all.bottom).toBeLessThanOrEqual(901)
      near((await box(nav)).bottom, all.bottom)
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
      ).toBe(true)
    }
  })
}
