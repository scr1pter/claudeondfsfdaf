// The Signature Settings frame (U17): the navigation, its search, Close and Escape, and narrow stages. The pages are
// other units'. F9 opens Settings until the frame's own openers are merged (signature-scenarios/settings.ts).
// Needs a development server: the account rows come from sample data, and rows without a page file show only there.
// Run: bunx playwright test e2e/signature/settings.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import { installScenario, projects } from "../tools/signature-scenarios/base"
import scenario, { settingsSample, type SettingsBoard } from "../tools/signature-scenarios/settings"
import { seedSignature } from "./flag"

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function open(
  page: Page,
  input: {
    on?: boolean
    settings?: string
    board?: SettingsBoard
    width?: number
    sidebar?: number
    events?: () => unknown[]
  } = {},
) {
  const board = input.board ?? "general"
  const inner = scenario({ settings: input.settings ?? "general", board })
  const setup = input.events
    ? { ...inner, mock: { ...inner.mock, events: () => [...(inner.mock.events?.() ?? []), ...input.events!()] } }
    : inner
  await page.setViewportSize({ width: input.width ?? 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    storage: {
      ...setup.storage,
      ...settingsSample(board).storage,
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (input.on === false) return
  await page.locator("[data-vxs-sidebar]").waitFor()
  await page.keyboard.press("F9")
  await expect(root(page)).toBeVisible()
}

const root = (page: Page) => page.locator('[data-vxs-settings="root"]')
const nav = (page: Page) => page.getByRole("navigation", { name: "Settings pages" })
const row = (page: Page, name: string) => nav(page).getByRole("button", { name, exact: true })
const search = (page: Page) => nav(page).getByRole("searchbox", { name: "Search settings" })
const width = (page: Page) => nav(page).evaluate((node) => Math.round(node.getBoundingClientRect().width))

test("the navigation lists the board's rows, and a row opens its page", async ({ page }) => {
  await open(page)
  await expect(page.locator("[data-vxs-sidebar]")).toBeVisible()
  await expect(nav(page).getByRole("group")).toHaveCount(4)
  await expect(row(page, "Remote")).toHaveCount(0)
  await expect(row(page, "General")).toHaveAttribute("aria-current", "page")

  await row(page, "Keyboard shortcuts").click()
  await expect(page).toHaveURL(/\/place\/settings\/shortcuts$/)
  await expect(row(page, "Keyboard shortcuts")).toHaveAttribute("aria-current", "page")
  await expect(row(page, "General")).not.toHaveAttribute("aria-current", "page")
  await expect(root(page).getByRole("heading", { level: 1 })).toHaveText("Keyboard shortcuts")
})

test("every row works with the keyboard and opens its own page", async ({ page }) => {
  await open(page, { board: "more", width: 1520 })
  const rows = await nav(page)
    .locator("[data-settings-page]")
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.settingsPage!))
  expect(rows).toHaveLength(22)
  for (const id of rows) {
    await nav(page).locator(`[data-settings-page="${id}"]`).focus()
    await page.keyboard.press(id === "general" ? "Space" : "Enter")
    await expect(page).toHaveURL(new RegExp(`/place/settings/${id}$`))
    await expect(nav(page).locator('[aria-current="page"]')).toHaveAttribute("data-settings-page", id)
    await expect(root(page).getByRole("heading", { level: 1 })).toBeVisible()
  }
})

test("a page without a row selects the row it belongs to", async ({ page }) => {
  await open(page, { settings: "playbooks", board: "more" })
  await expect(row(page, "Agents")).toHaveAttribute("aria-current", "page")
  await expect(row(page, "Remote")).toBeVisible()
})

test("search filters the rows, says when nothing matches, and Enter opens the first", async ({ page }) => {
  await open(page)
  await search(page).fill("heatmap")
  await expect(nav(page).locator("[data-settings-page]")).toHaveText(["Usage & streak"])
  await search(page).fill("no such setting")
  await expect(nav(page).getByRole("status")).toContainText("No settings found")
  await nav(page).getByRole("button", { name: "Clear search" }).click()
  await expect(search(page)).toBeFocused()
  await expect(search(page)).toHaveValue("")
  await search(page).fill("keyboard")
  await search(page).press("Enter")
  await expect(page).toHaveURL(/\/place\/settings\/shortcuts$/)
})

test("Escape clears a search first, then closes; Close goes back past every Settings page", async ({ page }) => {
  await open(page)
  const session = /\/session\//
  await search(page).fill("memory")
  await search(page).press("Escape")
  await expect(search(page)).toHaveValue("")
  await expect(root(page)).toBeVisible()
  await search(page).press("Escape")
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(session)

  await page.keyboard.press("F9")
  await row(page, "Notifications").click()
  await expect(page).toHaveURL(/notifications$/)
  await row(page, "Appearance").click()
  await expect(page).toHaveURL(/appearance$/)
  await root(page).getByRole("button", { name: "Close settings" }).click()
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(session)
})

test("Close leads back past every Settings page when a session's tab went meanwhile, and Back opens none of them", async ({
  page,
}) => {
  const events: unknown[] = []
  await open(page, { events: () => events.splice(0) })
  await page.keyboard.press("Escape")
  await expect(root(page)).toHaveCount(0)
  const sidebar = page.locator("[data-vxs-sidebar]")
  const gone = new URL(page.url()).pathname.split("/").at(-1)!
  await sidebar.getByText("Shorten Windows installer progress copy").click()
  await expect(page).not.toHaveURL(new RegExp(gone))
  const session = page.url()

  await page.keyboard.press("F9")
  for (const [name, path] of [
    ["Notifications", "notifications"],
    ["Appearance", "appearance"],
    ["Keyboard shortcuts", "shortcuts"],
  ] as const) {
    await row(page, name).click()
    await expect(page).toHaveURL(new RegExp(`${path}$`))
  }
  events.push({
    directory: projects[0]!.directory,
    payload: { type: "session.deleted", properties: { info: { id: gone, directory: projects[0]!.directory } } },
  })
  await expect(sidebar.getByText("Warn on review model evidence")).toHaveCount(0)

  await root(page).getByRole("button", { name: "Close settings" }).click()
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(session)
  await sidebar.getByRole("button", { name: "Back", exact: true }).click()
  await expect(page).not.toHaveURL(session)
  await expect(page).not.toHaveURL(/\/place\/settings/)
})

test("narrow stages: Default models has the icon rail, other pages below 744 px", async ({ page }) => {
  await open(page)
  expect(await width(page)).toBe(224)
  await row(page, "Default models").click()
  await expect.poll(() => width(page)).toBe(40)
  // The names stay for assistive technology and as tooltips.
  await expect(row(page, "Default models")).toHaveAttribute("title", "Default models")
  await row(page, "General").click()
  await expect.poll(() => width(page)).toBe(224)

  // A typed search is never folded away with its field.
  await search(page).fill("default models")
  await search(page).press("Enter")
  await expect(page).toHaveURL(/\/models$/)
  await expect(row(page, "Default models")).toHaveAttribute("aria-current", "page")
  expect(await width(page)).toBe(224)
  // Emptying the field does not take it away while it is in use; leaving the navigation folds it.
  await search(page).fill("")
  await expect(search(page)).toBeFocused()
  expect(await width(page)).toBe(224)
  await page.locator('[data-vxs-settings="content"]').focus()
  await expect.poll(() => width(page)).toBe(40)
  await row(page, "General").click()

  await page.setViewportSize({ width: 1100, height: 860 })
  await expect.poll(() => width(page)).toBe(40)
})

test("below 600 px the navigation sits over the page, with its search", async ({ page }) => {
  await open(page, { settings: "models", sidebar: 228, width: 1360 })
  await page.setViewportSize({ width: 800, height: 860 })
  const stage = await root(page).evaluate((node) => Math.round(node.getBoundingClientRect().width))
  expect(stage).toBeLessThan(600)
  await expect.poll(() => width(page)).toBe(stage)
  await expect(search(page)).toBeVisible()
  const [above, below] = await Promise.all([
    nav(page).evaluate((node) => node.getBoundingClientRect().bottom),
    page.locator('[data-vxs-settings="content"]').evaluate((node) => node.getBoundingClientRect().top),
  ])
  expect(below).toBeGreaterThanOrEqual(above)
})

test("a new list keeps the rows it still has, and the focus on them", async ({ page }) => {
  await open(page)
  await search(page).fill("m")
  // By its page: with something to review the row's name also carries the count.
  const memory = await nav(page).locator('[data-settings-page="memory"]').elementHandle()
  await search(page).fill("mem")
  expect(await memory!.evaluate((node) => node.isConnected)).toBe(true)
})

test("Close ends at a page even when a step back stays on the same Settings page", async ({ page }) => {
  await open(page)
  for (const query of ["1", "2"])
    await page.evaluate((x) => {
      history.pushState(null, "", `/place/settings/general?x=${x}`)
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }))
    }, query)
  await expect(page).toHaveURL(/x=2$/)
  await root(page).getByRole("button", { name: "Close settings" }).click()
  await expect(root(page)).toHaveCount(0)
  await expect(page).not.toHaveURL(/\/place\//)
})

test("Close goes back to the session however slowly the engine answers", async ({ page }) => {
  await open(page)
  const visited: string[] = []
  page.on("framenavigated", (frame) => frame === page.mainFrame() && visited.push(new URL(frame.url()).pathname))
  await page.route(/^http:\/\/127\.0\.0\.1:4096\//, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1200))
    await route.fallback()
  })
  await root(page).getByRole("button", { name: "Close settings" }).click()
  await expect(root(page)).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('[data-component="prompt-input"]')).toBeVisible()
  await expect(page).toHaveURL(/\/session\//)
  expect(visited).not.toContain("/")
})

test("opened with nothing focused, the page takes the focus", async ({ page }) => {
  await open(page)
  await expect(page.locator('[data-vxs-settings="content"]')).toBeFocused()
})

test("Close gives the focus back: to what opened Settings, or to the message box", async ({ page }) => {
  await open(page)
  await page.keyboard.press("Escape")
  await expect(page.locator('[data-component="prompt-input"]')).toBeFocused()

  const opener = page.locator("[data-vxs-sidebar]").getByRole("button", { name: "New session" }).first()
  await opener.focus()
  await page.keyboard.press("F9")
  await expect(root(page)).toBeVisible()
  await root(page).getByRole("button", { name: "Close settings" }).click()
  await expect(root(page)).toHaveCount(0)
  await expect(opener).toBeFocused()
})

// Account's sections wait for the desktop app's answer, which can take longer than any fixed wait.
const late = (page: Page) =>
  page.locator('[data-vxs-settings="content"]').evaluate((node) => {
    const section = document.createElement("div")
    section.dataset.section = "late"
    section.style.cssText = "margin-top: 2000px; height: 2000px"
    section.innerHTML = '<h2 tabindex="-1">Late</h2>'
    node.append(section)
  })
const scrolled = (page: Page) => page.locator('[data-vxs-settings="content"]').evaluate((node) => node.scrollTop)

test("a linked section that comes late is still shown", async ({ page }) => {
  await open(page, { settings: "shortcuts/late" })
  await page.waitForTimeout(5500)
  await late(page)
  await expect(page.getByRole("heading", { name: "Late" })).toBeFocused()
  expect(await scrolled(page)).toBeGreaterThan(1000)
})

test("a linked section that comes after the person moved on does not move the page", async ({ page }) => {
  await open(page, { settings: "shortcuts/late" })
  await search(page).click()
  await late(page)
  await page.waitForTimeout(300)
  await expect(search(page)).toBeFocused()
  expect(await scrolled(page)).toBe(0)
})

test("the frame does not overflow sideways at the sidebar's narrowest and widest", async ({ page }) => {
  for (const sidebar of [228, 460]) {
    await open(page, { sidebar, width: 1100 })
    const spill = await root(page).evaluate((node) =>
      [node, ...node.querySelectorAll('[data-vxs-settings="nav"], [data-vxs-settings="content"]')].some(
        (element) => element.scrollWidth > element.clientWidth,
      ),
    )
    expect(spill).toBe(false)
  }
})

test("flag off: nothing of the new Settings is on the page", async ({ page }) => {
  await open(page, { on: false })
  await expect(page).toHaveURL(/\/session\//)
  await page.keyboard.press("F9")
  // The address is not a place with the flag off: it goes to Home.
  await expect(page).not.toHaveURL(/\/(place|session)\//)
  await expect(page.locator("[data-vxs-settings]")).toHaveCount(0)
})
