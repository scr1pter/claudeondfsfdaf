// One rule for every place (places/escape.ts): Escape closes it as its Close button does, when nothing in it took the
// key first, and the focus goes back to where it was.
// Run: bunx playwright test e2e/signature/places.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import artifacts from "../tools/signature-scenarios/artifacts"
import { installScenario } from "../tools/signature-scenarios/base"
import { seedSignature } from "./flag"
import { active, answer, crash, dismiss, list, open, review } from "./vectorscope-fixture"

const place = (page: Page, id: string) => page.locator(`[data-vxs-place="${id}"]`)
const verb = (page: Page, name: string) =>
  page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: new RegExp(`^${name}`) })
const close = (page: Page, name: string) => page.getByRole("button", { name: `Close ${name}` })
const composer = (page: Page) => page.locator('[data-component="prompt-input"]')
const row = (page: Page) => list(page).getByRole("button", { name: /Warn on review/ })

for (const [id, name] of [
  ["vectorscope", "Vectorscope"],
  ["automations", "Automations"],
  ["artifacts", "Artifacts"],
] as const)
  test(`${name}: Escape goes back to where it was opened, and the focus with it`, async ({ page }) => {
    const { from } = await open(page, { review: true })
    await page.keyboard.press("Escape")
    await expect(place(page, "vectorscope")).toHaveCount(0)

    // From the sidebar, whose button is still there.
    await verb(page, name).click()
    // The page is there: before that there is nothing yet that the key could close.
    await expect(close(page, name)).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(place(page, id)).toHaveCount(0)
    expect(page.url()).toBe(from)
    await expect(verb(page, name)).toBeFocused()
    // The key closed the place, and did nothing more.
    await expect(composer(page)).toBeVisible()
  })

test("Agent Dashboard, opened from More: Escape goes back, also from the sidebar", async ({ page }) => {
  const { from } = await open(page, { review: true })
  await page.keyboard.press("Escape")
  await expect(place(page, "vectorscope")).toHaveCount(0)
  for (const where of ["the page", "the sidebar"]) {
    await verb(page, "More").click()
    await page.getByRole("menuitem", { name: /^Agent Dashboard/ }).click()
    await expect(close(page, "Agent Dashboard")).toBeVisible()
    if (where === "the sidebar") await verb(page, "Search").focus()
    await page.keyboard.press("Escape")
    await expect(place(page, "agent-dashboard")).toHaveCount(0)
    expect(page.url()).toBe(from)
    // The menu's row is gone: the keyboard goes on from the sidebar or the message box, not from nowhere.
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  }
})

test("Agent Dashboard: a second Escape or click on Close, before it is gone, does not go one page further", async ({
  page,
}) => {
  await open(page, { review: true })
  await page.keyboard.press("Escape")
  await page.locator("[data-vxs-sidebar]").getByText("Shorten Windows installer progress copy").first().click()
  await expect(page.locator("[data-vxs-header]")).toContainText("Shorten Windows installer progress copy")
  const from = page.url()
  for (const how of ["Escape", "Close"]) {
    await verb(page, "More").click()
    await page.getByRole("menuitem", { name: /^Agent Dashboard/ }).click()
    await expect(close(page, "Agent Dashboard")).toBeVisible()
    await close(page, "Agent Dashboard").evaluate((button: HTMLElement, how) => {
      for (const _ of [1, 2])
        if (how === "Close") button.click()
        else
          document.activeElement!.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          )
    }, how)
    await expect(place(page, "agent-dashboard")).toHaveCount(0)
    await page.waitForTimeout(700)
    expect(page.url()).toBe(from)
  }
})

for (const [id, name] of [
  ["automations", "Automations"],
  ["artifacts", "Artifacts"],
] as const)
  test(`${name}: Escape closes it from the sidebar too`, async ({ page }) => {
    const { from } = await open(page, { review: true })
    await page.keyboard.press("Escape")
    await verb(page, name).click()
    await expect(close(page, name)).toBeVisible()
    await verb(page, "Search").focus()
    await page.keyboard.press("Escape")
    await expect(place(page, id)).toHaveCount(0)
    expect(page.url()).toBe(from)
  })

test("Connected tools, opened by its address: Escape goes Home", async ({ page }) => {
  const setup = artifacts()
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: setup.storage })
  await page.goto("/place/connections")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(close(page, "Connected tools")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(place(page, "connections")).toHaveCount(0)
})

test("Escape gives the focus back also when it was on something in the place", async ({ page }) => {
  await open(page, { review: true })
  await row(page).click()
  await expect(crash(page)).toBeVisible()
  await expect(row(page)).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(place(page, "vectorscope")).toHaveCount(0)
  await expect(verb(page, "Vectorscope")).toBeFocused()
})

test("Close gives the focus back in the same way; a row of the sidebar that leads on keeps it", async ({ page }) => {
  await open(page, { review: true })
  await page.getByRole("button", { name: "Close Vectorscope" }).click()
  await expect(place(page, "vectorscope")).toHaveCount(0)
  await expect(verb(page, "Vectorscope")).toBeFocused()

  await verb(page, "Vectorscope").click()
  await expect(place(page, "vectorscope")).toBeVisible()
  await page.locator("[data-vxs-sidebar]").getByText("Shorten Windows installer progress copy").first().click()
  await expect(place(page, "vectorscope")).toHaveCount(0)
  await page.waitForTimeout(500)
  await expect(verb(page, "Vectorscope")).not.toBeFocused()
})

test("in Vectorscope a menu, a question, a form and a search have the key first", async ({ page }) => {
  await open(page, { review: true })
  const shown = () => expect(place(page, "vectorscope")).toBeVisible()
  const escape = () => page.keyboard.press("Escape")

  // The search: first its words go, then the place.
  const search = list(page).getByRole("searchbox")
  await search.fill("warn")
  await escape()
  await shown()
  await expect(search).toHaveValue("")

  // The form of a new pull request: not while there are words in the field, and then the form alone.
  await page.getByRole("button", { name: "New pull request", exact: true }).click()
  const title = page.getByRole("textbox", { name: "Title" })
  await title.fill("Half a title")
  await escape()
  await expect(title).toHaveValue("Half a title")
  await page.getByRole("button", { name: "New pull request", exact: true }).focus()
  await escape()
  await expect(title).toHaveCount(0)
  await shown()

  await row(page).click()
  await expect(crash(page)).toBeVisible()
  // A menu.
  await crash(page).getByRole("button", { name: "Dismiss" }).click()
  await expect(page.getByRole("menu", { name: "Dismiss with a reason" })).toBeVisible()
  await escape()
  await expect(page.getByRole("menu", { name: "Dismiss with a reason" })).toHaveCount(0)
  await shown()
  // The merge question.
  const merge = page.getByRole("region", { name: "Merge", exact: true })
  await merge.getByRole("button", { name: "Merge…" }).click()
  await escape()
  await expect(merge.getByRole("button", { name: "Merge…" })).toBeFocused()
  await shown()
  // And then the place.
  await escape()
  await expect(place(page, "vectorscope")).toHaveCount(0)
})

test("in Settings a search is emptied first, and a longer text is kept wherever the focus is", async ({ page }) => {
  await open(page, { review: true })
  await page.keyboard.press("Escape")
  const door = page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true })
  await door.click()
  const settings = place(page, "settings")
  const search = settings.getByRole("searchbox").or(settings.getByRole("textbox")).first()
  await search.fill("model")
  await page.keyboard.press("Escape")
  await expect(search).toHaveValue("")
  await expect(settings).toBeVisible()
  // As the nomination in the Roadmap page has it: words of the person's own in the page, and the focus elsewhere.
  await settings.evaluate((element) => element.append(document.createElement("textarea")))
  await settings.locator("textarea").fill("A few sentences")
  await settings.getByRole("button").first().focus()
  await page.keyboard.press("Escape")
  await page.waitForTimeout(700)
  await expect(settings).toBeVisible()
  await settings.locator("textarea").fill("")
  await page.keyboard.press("Escape")
  await expect(settings).toHaveCount(0)
  await expect(door).toBeFocused()
})

/** A session's chat that does not come before the test says so, so the way to that session is slow. */
async function hold(page: Page, session: string) {
  const chat = Promise.withResolvers<void>()
  await page.route(new RegExp(`:4096/session/${session}/message`), async (route) => {
    await chat.promise
    await route.fallback()
  })
  return () => chat.resolve()
}
/** The app loaded anew in such a session. */
async function slow(page: Page) {
  const { from } = await open(page, { review: true })
  const arrive = await hold(page, new URL(from).pathname.split("/").at(-1)!)
  await page.goto(from)
  await expect(verb(page, "Vectorscope")).toBeVisible({ timeout: 30_000 })
  return { from, arrive }
}

for (const [id, name] of [
  ["vectorscope", "Vectorscope"],
  ["settings", "Settings"],
] as const)
  test(`${name}: Back, and then Escape before the session is there, goes no page further`, async ({ page }) => {
    const { from, arrive } = await slow(page)
    const door = page.locator("[data-vxs-sidebar]").getByRole("button", { name: new RegExp(`^${name}`) })
    await door.click()
    await expect(place(page, id)).toBeVisible()
    // Settings covers the sidebar and its Back button. The window's own Back is the same step.
    if (id === "settings") await page.evaluate(() => history.back())
    if (id !== "settings")
      await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Back", exact: true }).click()
    await expect(place(page, id)).toBeVisible()
    await page.keyboard.press("Escape")
    await page.waitForTimeout(700)
    // Still on its way, or nothing was tested here.
    await expect(place(page, id)).toHaveCount(1)
    arrive()
    await expect(place(page, id)).toHaveCount(0)
    expect(page.url()).toBe(from)
  })

test("another session that was clicked opens, also when Escape is pressed before it is there", async ({ page }) => {
  await open(page, { review: true })
  const arrive = await hold(page, "ses_installer")
  await page.locator("[data-vxs-sidebar]").getByText("Shorten Windows installer progress copy").first().click()
  await page.keyboard.press("Escape")
  await page.waitForTimeout(700)
  await expect(place(page, "vectorscope")).toHaveCount(1)
  arrive()
  await expect(place(page, "vectorscope")).toHaveCount(0)
  await expect(page).toHaveURL(/ses_installer$/)
})

for (const [id, name] of [
  ["automations", "Automations"],
  ["artifacts", "Artifacts"],
  ["connections", "Connected tools"],
] as const)
  test(`${name}: another session that was clicked opens, also when Escape is pressed before it is there`, async ({
    page,
  }) => {
    await open(page, { review: true })
    await page.keyboard.press("Escape")
    await expect(place(page, "vectorscope")).toHaveCount(0)
    const arrive = await hold(page, "ses_installer")
    if (id !== "connections") await verb(page, name).click()
    if (id === "connections") {
      await verb(page, "More").click()
      await page.getByRole("menuitem", { name: /^MCP/ }).click()
      // It opens over the place, and has the key first.
      await expect(page.getByRole("dialog", { name: "MCPs" })).toBeVisible()
      await page.keyboard.press("Escape")
    }
    await expect(close(page, name)).toBeVisible()
    await page.locator("[data-vxs-sidebar]").getByText("Shorten Windows installer progress copy").first().click()
    await page.keyboard.press("Escape")
    await page.waitForTimeout(700)
    // Still on its way, or nothing was tested here.
    await expect(place(page, id)).toHaveCount(1)
    arrive()
    await expect(place(page, id)).toHaveCount(0)
    await expect(page).toHaveURL(/ses_installer$/)
  })

test("Settings opened again while the way back is slow: it stays, and closes to the session after that", async ({
  page,
}) => {
  const { from, arrive } = await slow(page)
  const door = page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true })
  const settings = place(page, "settings")
  await door.click()
  await settings.getByRole("button", { name: "Notifications", exact: true }).click()
  await expect(page).toHaveURL(/notifications$/)
  await settings.getByRole("button", { name: "Back to Vector" }).click()
  // It covers the sidebar until it is gone, so what asks for it again is the shortcut of Forward.
  await page.keyboard.press("Meta+BracketRight")
  await page.waitForTimeout(1_000)
  // The router lands on the last address asked for once the session it left has answered.
  arrive()
  await expect(settings.getByRole("button", { name: "Back to Vector" })).toBeVisible()
  await page.waitForTimeout(700)
  await expect(page).toHaveURL(/\/place\/settings$/)
  await settings.getByRole("button", { name: "Back to Vector" }).click()
  await expect(settings).toHaveCount(0)
  expect(page.url()).toBe(from)
})

test("in Artifacts the words of the filter do not keep the place open", async ({ page }) => {
  const setup = artifacts()
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(verb(page, "Artifacts")).toBeVisible()
  const from = page.url()
  await verb(page, "Artifacts").click()
  await place(page, "artifacts").getByRole("button", { name: "Filter artifacts" }).click()
  await place(page, "artifacts").getByRole("textbox", { name: "Filter artifacts" }).fill("a")
  await place(page, "artifacts").locator("[data-artifact]").first().click()
  await page.keyboard.press("Escape")
  await expect(place(page, "artifacts")).toHaveCount(0)
  expect(page.url()).toBe(from)
})

test("a review that is being posted goes on when Escape closes the place", async ({ page }) => {
  await open(page, { review: true })
  await row(page).click()
  await dismiss(page, crash(page), "Not a bug")
  await answer(page, "pullRequests.review", { wait: true })
  await review(page).getByRole("button", { name: "Comment", exact: true }).click()
  await page.keyboard.press("Escape")
  await expect(place(page, "vectorscope")).toHaveCount(0)
  await verb(page, "Vectorscope").click()
  await row(page).click()
  await expect(active(page)).toHaveCount(3)
  await expect(review(page).getByRole("button", { name: "Comment", exact: true })).toBeDisabled()
})
