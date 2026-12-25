// A surface that is closing fades out for a tenth of a second. It is gone for the person by then: an Escape pressed in
// that time is meant for the page below. Each test holds the surface in its fade, so the second key always comes then.
// Run: bunx playwright test e2e/signature/fading-surfaces.spec.ts
import { expect, test, type Locator, type Page } from "@playwright/test"
import { SIDEBAR_KEY } from "../tools/signature-states/types"
import artifacts, { ARTIFACTS_KEY, RENAMES } from "../tools/signature-scenarios/artifacts"
import { installScenario } from "../tools/signature-scenarios/base"
import browser from "../tools/signature-scenarios/browser"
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

// A finger's click comes only after it has left the glass, and is aimed anew then: the list is closed by that time.
test.describe("by touch", () => {
  test.use({ hasTouch: true })
  test("a finger that picks a row does not press what lies under it", async ({ page }) => {
    await start(page)
    await settings(page, "Appearance")
    const list = page.locator('[data-vxs-settings="root"] button[aria-haspopup]', {
      hasText: /Hide completely|slim rail/,
    })
    const tabs = page.getByRole("switch", { name: "Show open sessions as tabs" })
    await expect(tabs).not.toBeChecked()
    const under = (await tabs.locator("xpath=..").boundingBox())!
    await list.tap()
    await expect(shown(page, "menu")).toHaveCount(1)
    await drawn(page)
    // The switch lies under this row of the list.
    const row = (await shown(page, "menu").getByRole("menuitemradio", { name: "Show a slim rail" }).boundingBox())!
    const at = {
      x: Math.max(under.x, row.x) + 4,
      y: (Math.max(under.y, row.y) + Math.min(under.y + under.height, row.y + row.height)) / 2,
    }
    expect(at.x).toBeLessThan(Math.min(under.x + under.width, row.x + row.width))
    expect(at.y).toBeGreaterThan(Math.max(under.y, row.y))
    await page.touchscreen.tap(at.x, at.y)
    await expect(list).toContainText("Show a slim rail")
    await expect(fading(page, "menu")).toHaveCount(1)
    // A click that comes late has come by then.
    await page.waitForTimeout(500)
    await expect(tabs).not.toBeChecked()
    // The next tap is the switch's own.
    await page.touchscreen.tap(at.x, at.y)
    await expect(tabs).toBeChecked()
  })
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

test("right after a dialog closes, its button has the focus and a second Enter or click saves nothing", async ({
  page,
}) => {
  await start(page)
  const saves: unknown[] = []
  await page.route(/\/project\/[^/?]+(?:\?|$)/, (route) => {
    if (route.request().method() !== "PATCH") return route.fallback()
    saves.push(route.request().postDataJSON())
    return route.fulfill({ json: {}, headers: { "access-control-allow-origin": "*" } })
  })
  const repository = page.locator('[data-vxs-part="tree-project"]').first()
  const more = repository.locator("[aria-haspopup]")
  const dialog = page.getByRole("dialog", { name: "Edit repository" })
  const edit = async () => {
    await repository.hover()
    await more.click()
    await page.getByRole("menuitem", { name: "Edit repository…" }).click()
    await expect(dialog.getByRole("textbox").first()).toBeFocused()
    await finish(page, "menu")
  }
  await edit()
  await page.keyboard.type("Renamed")
  await page.keyboard.press("Enter")
  await expect(fading(page, "dialog")).toHaveCount(1)
  await expect(more).toBeFocused()
  expect(saves).toHaveLength(1)
  // The second Enter is the page's: it opens the menu of the button that has the focus.
  await page.keyboard.press("Enter")
  await expect(shown(page, "menu").locator(":focus")).toHaveCount(1)
  expect(saves).toHaveLength(1)
  await page.keyboard.press("Escape")
  await finish(page, "scrim")
  await finish(page, "dialog")
  await finish(page, "menu")
  // A double click on Save: the second click hits neither the form nor what lies under the dialog.
  await edit()
  const at = (await dialog.getByRole("button", { name: "Save", exact: true }).boundingBox())!
  const url = page.url()
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2)
  await expect(fading(page, "dialog")).toHaveCount(1)
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2)
  await expect(fading(page, "dialog")).toHaveCount(1)
  await expect(more).toBeFocused()
  expect(saves).toHaveLength(2)
  expect(page.url()).toBe(url)
  await finish(page, "scrim")
  await finish(page, "dialog")
  await expect(more).toBeFocused()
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

// Every page with an Escape of its own asks the same question first (frame/covers.ts): is something open over it?
/** Escape twice: the first is for what is open, the second comes while that fades out. */
async function escapeTwice(page: Page, surface: "menu" | "popover" = "menu") {
  await expect(shown(page, surface)).toHaveCount(1)
  await drawn(page)
  await page.keyboard.press("Escape")
  await expect(shown(page, surface)).toHaveCount(0)
  await expect(fading(page, surface)).toHaveCount(1)
  await page.keyboard.press("Escape")
}
const panel = (page: Page) => page.locator("#review-panel:not([inert])")
const panels = (page: Page) => page.locator('[data-vxs-tool="panels"]')
/** A session with this panel open beside it. */
async function session(
  page: Page,
  name: RegExp,
  setup: ReturnType<typeof artifacts> | ReturnType<typeof browser>,
  storage: Record<string, string> = {},
) {
  const stops: string[] = []
  page.on("request", (request) => {
    if (/\/abort$/.test(new URL(request.url()).pathname)) stops.push(request.method())
  })
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: { ...setup.storage, ...storage } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await panels(page).click()
  await page.getByRole("menuitemradio", { name }).click()
  await expect(page.getByRole("menu")).toHaveCount(0)
  await expect(panel(page)).toHaveCount(1)
  await hold(page)
  return stops
}

test("a popover that fades out leaves Escape to the open form of Automations", async ({ page }) => {
  await automations(page)
  const task = page.getByLabel("What should Vector do, every time?")
  await page.getByRole("button", { name: "New automation", exact: true }).click()
  await expect(task).toBeFocused()
  await place(page, "automations")
    .getByRole("button", { name: /^Live: / })
    .click()
  await escapeTwice(page, "popover")
  await expect(task).toHaveCount(0)
  await expect(place(page, "automations")).toHaveCount(1)
})

test("a menu that fades out leaves Escape to the new pull request of Vectorscope", async ({ page }) => {
  await open(page)
  await hold(page)
  await page.getByRole("button", { name: "New pull request", exact: true }).click()
  const title = page.getByRole("textbox", { name: "Title" })
  await expect(title).toBeFocused()
  await verb(page, "More").click()
  await escapeTwice(page)
  await expect(title).toHaveCount(0)
  await expect(place(page, "vectorscope")).toHaveCount(1)
})

test("a menu that fades out leaves Escape to the artifact, the side panel and the page of Artifacts", async ({
  page,
}) => {
  await session(page, /^Artifacts/, artifacts(), {
    [ARTIFACTS_KEY]: JSON.stringify({ titles: RENAMES, scope: "project", type: "all" }),
  })
  const pane = page.locator('[data-vxs-screen="artifacts"]')
  const row = pane.getByRole("button", { name: /^Page: Plan cards/ })
  await row.click()
  await pane.getByRole("button", { name: "More actions" }).click()
  await escapeTwice(page)
  await expect(row).toBeFocused()
  await finish(page, "menu")
  await pane.getByRole("button", { name: /^Type: / }).click()
  await escapeTwice(page)
  await expect(panel(page)).toHaveCount(0)
  await finish(page, "menu")

  await verb(page, "Artifacts").click()
  await pane.getByRole("button", { name: /^Repository: / }).click()
  await escapeTwice(page)
  await expect(pane).toHaveCount(0)
})

test("a menu that fades out leaves Escape to the run in the Browser: it stops, and the panel stays", async ({
  page,
}) => {
  const stops = await session(page, /^Browser/, browser({ browser: "driving" }))
  await panels(page).click()
  await escapeTwice(page)
  await expect.poll(() => stops).toEqual(["POST"])
  await expect(panel(page)).toHaveCount(1)
})

test("a menu that fades out leaves Escape to picking an element, and then to the side panel", async ({ page }) => {
  await session(page, /^Browser/, browser({ browser: "idle", inspect: true }))
  const pane = page.locator("[data-vxs-browser]")
  await pane.getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: "Inspect device sizes and console" }).click()
  await finish(page, "menu")
  // An open menu hides the rest of the page from a screen reader.
  const pick = pane.getByRole("button", { name: "Pick an element", exact: true, includeHidden: true })
  await pick.click()
  await expect(pick).toHaveAttribute("aria-pressed", "true")
  // A menu over the page itself ends the picking, so one beside it.
  await verb(page, "More").click()
  await expect(shown(page, "menu")).toHaveCount(1)
  await expect(pick).toHaveAttribute("aria-pressed", "true")
  await escapeTwice(page)
  await expect(pick).toHaveAttribute("aria-pressed", "false")
  await expect(panel(page)).toHaveCount(1)
  await finish(page, "menu")
  await panels(page).click()
  await escapeTwice(page)
  await expect(panel(page)).toHaveCount(0)
})
