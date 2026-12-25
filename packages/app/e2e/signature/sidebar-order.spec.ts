// The order of the repositories in the sidebar ("Sort repositories", Manual): dragging a row, Escape, the keyboard, and
// that it stays (the Sidebar board's "Dragging", specs/1-concept.md 4.6).
import { expect, test, type Page } from "@playwright/test"
import { installScenario } from "../tools/signature-scenarios/base"
import treeScenario from "../tools/signature-scenarios/sidebar"
import { seedSignature } from "./flag"

const FIRST = ["vector", "vector-codium", "vector-hands", "vectordev.ai"]

async function open(page: Page) {
  const setup = treeScenario()
  // High enough for every repository's row to be in sight at once.
  await page.setViewportSize({ width: 1360, height: 1100 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(names(page)).toHaveText(FIRST)
}

const names = (page: Page) => page.locator('[data-component="vxs-tree-project"] [data-slot="name"]')
const row = (page: Page, name: string) =>
  page.locator('[data-component="vxs-tree-project"]').filter({ has: page.getByText(name, { exact: true }) })
const line = (page: Page) => page.locator('[data-vxs-part="tree-drop"]')

/** Presses the row and drags it over the top edge of another one, and leaves the button down. */
async function lift(page: Page, name: string, over: string) {
  const from = (await row(page, name).boundingBox())!
  const to = (await row(page, over).boundingBox())!
  await page.mouse.move(from.x + 80, from.y + 14)
  await page.mouse.down()
  await page.mouse.move(from.x + 80, to.y + 2, { steps: 6 })
}

test("a repository is dragged to another place and stays there", async ({ page }) => {
  await open(page)
  const folded = await row(page, "vectordev.ai").getAttribute("aria-expanded")
  await lift(page, "vectordev.ai", "vector")
  await expect(line(page)).toBeVisible()
  await expect(row(page, "vectordev.ai").locator('[data-slot="meta"]')).toBeVisible()
  await expect(names(page)).toHaveText(FIRST)
  await page.mouse.up()
  const next = ["vectordev.ai", "vector", "vector-codium", "vector-hands"]
  await expect(names(page)).toHaveText(next)
  await expect(line(page)).toHaveCount(0)
  // The press that dragged it does not fold or unfold it.
  await expect(row(page, "vectordev.ai")).toHaveAttribute("aria-expanded", folded!)
  await row(page, "vectordev.ai").click()
  await expect(row(page, "vectordev.ai")).toHaveAttribute("aria-expanded", folded === "true" ? "false" : "true")
})

test("Escape puts a dragged repository back, and a small slip of the hand is a press", async ({ page }) => {
  await open(page)
  await lift(page, "vectordev.ai", "vector")
  await expect(line(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(line(page)).toHaveCount(0)
  await page.mouse.up()
  await expect(names(page)).toHaveText(FIRST)
  const hands = row(page, "vector-hands")
  await expect(hands).toHaveAttribute("aria-expanded", "false")
  const box = (await hands.boundingBox())!
  await page.mouse.move(box.x + 80, box.y + 14)
  await page.mouse.down()
  await page.mouse.move(box.x + 82, box.y + 16)
  await page.mouse.up()
  await expect(hands).toHaveAttribute("aria-expanded", "true")
  await expect(names(page)).toHaveText(FIRST)
})

test("the keyboard moves a repository one place at a time and keeps the focus on it", async ({ page }) => {
  await open(page)
  await row(page, "vector-hands").focus()
  await page.keyboard.press("Control+Shift+ArrowUp")
  await expect(names(page)).toHaveText(["vector", "vector-hands", "vector-codium", "vectordev.ai"])
  await expect(row(page, "vector-hands")).toBeFocused()
  await expect(page.locator('[data-vxs-part="tree-moved"]')).toHaveText("vector-hands is now 2 of 4")
  await page.keyboard.press("Control+Shift+ArrowUp")
  await page.keyboard.press("Control+Shift+ArrowUp")
  await expect(names(page)).toHaveText(["vector-hands", "vector", "vector-codium", "vectordev.ai"])
  await expect(row(page, "vector-hands")).toBeFocused()
})
