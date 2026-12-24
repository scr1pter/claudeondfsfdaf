// One page, place or pane that fails stays one (places/part-boundary.tsx): what is around it goes on, the error is told,
// and Try again draws it anew. The parts that fail are stand-ins (doors-fixture.ts).
// Run: bunx playwright test e2e/signature/part-boundary.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import scenario, { installScenario } from "../tools/signature-scenarios/base"
import { installDoorFixtures, type DoorFixtures } from "./doors-fixture"
import { seedSignature } from "./flag"

async function open(page: Page, fixtures: DoorFixtures, path?: string) {
  const setup = scenario()
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await installDoorFixtures(page, fixtures)
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.goto(path ?? setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const door = (page: Page, id: string) => page.locator(`[data-door="${id}"]`)
const again = (page: Page) => page.getByRole("button", { name: "Try again" })
const breakNow = (page: Page) => page.evaluate(() => dispatchEvent(new Event("vector-e2e-break")))
const mend = (page: Page) => page.evaluate(() => Object.assign(globalThis, { mended: true }))

for (const when of ["draw", "update"] as const)
  test(`a Settings page that fails on ${when} leaves the navigation, and Try again draws it anew`, async ({ page }) => {
    await open(page, { settings: ["usage", "shortcuts"], broken: { "page:usage": when } }, "/place/settings/usage")
    if (when === "update") {
      await expect(door(page, "page:usage")).toBeVisible()
      await breakNow(page)
    }
    await expect(page.getByRole("alert").filter({ hasText: "This page could not be shown." })).toBeVisible()
    await expect(page.getByText("Something went wrong")).toHaveCount(0)
    await expect(page.getByRole("button", { name: "Copy error details" })).toBeVisible()

    // It fails again while nothing has changed: the same message, and the keyboard stays on its button.
    if (when === "draw") {
      await again(page).press("Enter")
      await expect(again(page)).toBeFocused()
    }

    await page.locator('[data-settings-page="shortcuts"]').click()
    await expect(door(page, "page:shortcuts")).toBeVisible()
    await expect(again(page)).toHaveCount(0)

    await page.locator('[data-settings-page="usage"]').click()
    if (when === "update") {
      await expect(door(page, "page:usage")).toBeVisible()
      await breakNow(page)
    }
    await expect(again(page)).toBeVisible()
    await mend(page)
    await again(page).press("Enter")
    await expect(door(page, "page:usage")).toBeVisible()
    await expect(again(page)).toHaveCount(0)
    await expect(page.locator('[data-vxs-settings="content"]')).toBeFocused()
  })

test("a full view that fails leaves the sidebar, and another one opens", async ({ page }) => {
  await open(
    page,
    { places: ["automations", "vectorscope"], broken: { "place:automations": "draw" } },
    "/place/automations",
  )
  await expect(page.getByText("This page could not be shown.")).toBeVisible()
  await page
    .locator('[data-vxs-part="sidebar-verbs"]')
    .getByRole("button", { name: /^Vectorscope/ })
    .click()
  await expect(door(page, "place:vectorscope")).toBeVisible()
  await expect(again(page)).toHaveCount(0)
})

test("Settings itself failing has a way out", async ({ page }) => {
  await open(page, { places: ["settings"], broken: { "place:settings": "draw" } }, "/place/settings")
  await expect(page.getByText("This page could not be shown.")).toBeVisible()
  await page.getByRole("button", { name: "Go to New session" }).click()
  await expect(page).not.toHaveURL(/\/place\//)
})

test("a pane that fails leaves the chat", async ({ page }) => {
  await open(page, { panes: ["plan"], broken: { "pane:plan": "update" } })
  const mod = await page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))
  await page.route(/\/find\/file(\?.*)?$/, (route) => route.fulfill({ json: [] }))
  await page.keyboard.press(`${mod}+KeyK`)
  await page.getByRole("dialog").getByRole("combobox").fill("Toggle More")
  await page.getByRole("dialog").getByText("Toggle More").first().click()
  await expect(door(page, "pane:plan")).toBeVisible()
  await breakNow(page)
  await expect(page.getByText("This pane could not be shown.")).toBeVisible()
  await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
  await expect(page.locator("[data-vector-session-header]")).toBeVisible()
  await mend(page)
  await again(page).click()
  await expect(door(page, "pane:plan")).toBeVisible()
})

test("the Browser pane failing leaves the panel its tabs and its way out", async ({ page }) => {
  await open(page, { panes: ["preview"], broken: { "pane:preview": "update" } })
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.getByRole("menuitemradio", { name: /^More/ }).click()
  await expect(door(page, "pane:preview")).toBeVisible()
  await breakNow(page)
  await expect(page.getByText("This pane could not be shown.")).toBeVisible()
  await page.getByRole("button", { name: "Close panel" }).click()
  await expect(page.locator("#review-panel")).toHaveAttribute("inert", "")
})
