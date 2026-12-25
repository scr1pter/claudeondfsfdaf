// A surface that is closing fades out for a tenth of a second. It is gone for the person by then: an Escape pressed in
// that time is meant for the page below. Each test holds the surface in its fade, so the second key always comes then.
// Run: bunx playwright test e2e/signature/fading-surfaces.spec.ts
import { expect, test, type Locator, type Page } from "@playwright/test"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, { fakeScheduler, nightly } from "../tools/signature-scenarios/automations"
import { seedSignature } from "./flag"
import { open } from "./vectorscope-fixture"

const place = (page: Page, id: string) => page.locator(`[data-vxs-place="${id}"]`)
const verb = (page: Page, name: string) =>
  page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: new RegExp(`^${name}`) })
const fading = (page: Page, surface: string) => page.locator(`[data-vxs="${surface}"][data-closed]`)

/** Every fade stands still from now on. */
async function hold(page: Page) {
  await page.emulateMedia({ reducedMotion: "no-preference" })
  await page.addStyleTag({
    content: `html[data-shell="signature"] [data-vxs][data-closed] { animation-play-state: paused !important }`,
  })
}
async function start(page: Page) {
  const { from } = await open(page, { review: true })
  await page.keyboard.press("Escape")
  await expect(place(page, "vectorscope")).toHaveCount(0)
  await hold(page)
  return from
}
/** A page with a popover in its header: with the sidebar hidden that says what is live. */
async function automations(page: Page) {
  const setup = scenario()
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await fakeScheduler(page, [nightly])
  const sidebar = JSON.stringify({ mode: "hidden", width: 383, collapsed: "hidden" })
  await seedSignature(page, { storage: { ...setup.storage, [SIDEBAR_KEY]: sidebar } })
  await page.goto("/place/automations")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await hold(page)
}
async function settings(page: Page, name: string) {
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
  await place(page, "settings").getByRole("button", { name, exact: true }).click()
}

test("a list of Settings that fades out leaves Escape to Settings", async ({ page }) => {
  const from = await start(page)
  await settings(page, "Appearance")
  await page.getByRole("button", { name: "When the sidebar is hidden" }).click()
  await expect(page.getByRole("menuitemradio", { name: "Hide completely" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(fading(page, "menu")).toHaveCount(1)
  await expect(place(page, "settings")).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(place(page, "settings")).toHaveCount(0)
  expect(page.url()).toBe(from)
})

test("a popover that fades out leaves Escape to the page", async ({ page }) => {
  await automations(page)
  await place(page, "automations")
    .getByRole("button", { name: /^Live: / })
    .click()
  await expect(page.locator('[data-vxs="popover"]')).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(fading(page, "popover")).toHaveCount(1)
  await expect(place(page, "automations")).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(place(page, "automations")).toHaveCount(0)
})

test("a dialog that fades out leaves Escape to the page", async ({ page }) => {
  const from = await start(page)
  await verb(page, "More").click()
  await page.getByRole("menuitem", { name: /^MCP/ }).click()
  const dialog = page.getByRole("dialog", { name: "MCPs" })
  await expect(dialog).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(fading(page, "dialog")).toHaveCount(1)
  await expect(place(page, "connections")).toHaveCount(1)
  await page.keyboard.press("Escape")
  await expect(place(page, "connections")).toHaveCount(0)
  expect(page.url()).toBe(from)
})

// What is left on the page while it fades out takes nothing more, and the page under it has the keyboard and the mouse.
const shown = (page: Page, surface: string) => page.locator(`[data-vxs="${surface}"]:not([data-closed])`)
/** A surface closed before it has begun to come in goes without a fade. */
const drawn = (page: Page) =>
  page.evaluate(async () => {
    const open = [...document.querySelectorAll('[data-vxs="menu"], [data-vxs="popover"]')]
    await Promise.all(open.flatMap((element) => element.getAnimations()).map((animation) => animation.finished))
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
/** Lets the held fade end, so that the next surface has one of its own. */
async function finish(page: Page, surface: string) {
  await fading(page, surface).evaluateAll((list) =>
    list.flatMap((element) => element.getAnimations()).forEach((animation) => animation.finish()),
  )
  await expect(page.locator(`[data-vxs="${surface}"]`)).toHaveCount(0)
}
/** A click at once: a locator's would wait until the page takes it. */
async function clickNow(page: Page, target: Locator) {
  const box = (await target.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

test("right after a pick in a list of Settings, keys and clicks are the page's", async ({ page }) => {
  await start(page)
  await settings(page, "Appearance")
  const list = page.locator('[data-vxs-settings="root"] button[aria-haspopup]', {
    hasText: /Hide completely|slim rail/,
  })
  const tabs = page.getByRole("switch", { name: "Show open sessions as tabs" })
  const pick = async (key: "ArrowDown" | "ArrowUp", by: "Enter" | "Space") => {
    await list.press("Enter")
    await expect(shown(page, "menu").locator(":focus")).toHaveCount(1)
    await drawn(page)
    await page.keyboard.press(key)
    await page.keyboard.press(by)
    await expect(fading(page, "menu")).toHaveCount(1)
    await expect(shown(page, "menu")).toHaveCount(0)
    await expect(list).toBeFocused()
  }
  await pick("ArrowDown", "Enter")
  await expect(list).toContainText("Show a slim rail")
  // Enter opens the list again, at what was picked.
  await page.keyboard.press("Enter")
  await expect(shown(page, "menu").getByRole("menuitemradio", { name: "Show a slim rail" })).toBeFocused()
  await page.keyboard.press("Escape")
  await finish(page, "menu")
  await pick("ArrowUp", "Space")
  await expect(list).toContainText("Hide completely")
  // Tab goes on from the list.
  await page.keyboard.press("Tab")
  await expect(tabs).toBeFocused()
  await finish(page, "menu")
  // The switch lies under the list that fades out.
  await list.click()
  await expect(shown(page, "menu")).toHaveCount(1)
  await drawn(page)
  await shown(page, "menu").getByRole("menuitemradio", { name: "Show a slim rail" }).click()
  await expect(fading(page, "menu")).toHaveCount(1)
  await clickNow(page, tabs.locator("xpath=.."))
  await expect(tabs).toBeChecked()
  await expect(list).toContainText("Show a slim rail")
})

test("right after a menu closes, keys and clicks are the page's", async ({ page }) => {
  await start(page)
  const more = verb(page, "More")
  const open = async () => {
    await more.press("Enter")
    await expect(shown(page, "menu").locator(":focus")).toHaveCount(1)
    await drawn(page)
    await page.keyboard.press("Escape")
    await expect(fading(page, "menu")).toHaveCount(1)
    await expect(shown(page, "menu")).toHaveCount(0)
  }
  await open()
  await expect(more).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(shown(page, "menu").locator(":focus")).toHaveCount(1)
  await page.keyboard.press("Escape")
  await finish(page, "menu")
  await open()
  await clickNow(page, page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }))
  await expect(place(page, "settings")).toHaveCount(1)
})

test("right after a popover closes, keys and clicks are the page's", async ({ page }) => {
  await automations(page)
  const live = place(page, "automations").getByRole("button", { name: /^Live: / })
  const close = async () => {
    await live.press("Enter")
    await expect(shown(page, "popover")).toHaveCount(1)
    await drawn(page)
    await shown(page, "popover").getByRole("button", { name: "Close", exact: false }).first().press("Enter")
    await expect(fading(page, "popover")).toHaveCount(1)
    await expect(shown(page, "popover")).toHaveCount(0)
    await expect(live).toBeFocused()
  }
  await close()
  // The same key again is not for the button that is on its way out: it opens the popover anew.
  await page.keyboard.press("Enter")
  await expect(shown(page, "popover").locator(":focus")).toHaveCount(1)
  await page.keyboard.press("Escape")
  await finish(page, "popover")
  await close()
  await clickNow(page, live)
  await expect(shown(page, "popover")).toHaveCount(1)
})
