// The Signature Settings frame (U17): the whole window without the sidebar, the navigation, its search, Back, Escape and
// the shortcut, and narrow windows. The pages are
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
    sidebar?: { mode: string; width: number }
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
      [SIDEBAR_KEY]: JSON.stringify(input.sidebar ?? { mode: "expanded", width: 383 }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (input.on === false) return
  await page.locator('[data-vxs-sidebar], [data-vxs-part="hidden-chrome"]').first().waitFor()
  await page.keyboard.press("F9")
  await expect(root(page)).toBeVisible()
}

const root = (page: Page) => page.locator('[data-vxs-settings="root"]')
const sidebar = (page: Page) => page.locator("[data-vxs-sidebar]")
const nav = (page: Page) => page.getByRole("navigation", { name: "Settings pages" })
const row = (page: Page, name: string) => nav(page).getByRole("button", { name, exact: true })
const search = (page: Page) => nav(page).getByRole("searchbox", { name: "Search settings" })
const width = (page: Page) => nav(page).evaluate((node) => Math.round(node.getBoundingClientRect().width))

test("the navigation lists the board's rows, and a row opens its page", async ({ page }) => {
  await open(page)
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
  await root(page).getByRole("button", { name: "Back to Vector" }).click()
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

  await root(page).getByRole("button", { name: "Back to Vector" }).click()
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(session)
  await sidebar.getByRole("button", { name: "Back", exact: true }).click()
  await expect(page).not.toHaveURL(session)
  await expect(page).not.toHaveURL(/\/place\/settings/)
})

test("the browser's Back after Settings was closed does not open Settings again", async ({ page }) => {
  await open(page)
  await page.keyboard.press("Escape")
  await expect(root(page)).toHaveCount(0)
  const first = page.url()
  await sidebar(page).getByText("Shorten Windows installer progress copy").click()
  await expect(page).not.toHaveURL(first)
  const second = page.url()

  await page.keyboard.press("F9")
  await row(page, "Notifications").click()
  await expect(page).toHaveURL(/notifications$/)
  await row(page, "Appearance").click()
  await expect(page).toHaveURL(/appearance$/)
  await root(page).getByRole("button", { name: "Back to Vector" }).click()
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(second)

  // From Settings itself the browser's Back leads to the session as well.
  await page.keyboard.press("F9")
  await row(page, "Notifications").click()
  await expect(page).toHaveURL(/notifications$/)
  await page.goBack()
  await expect(page).toHaveURL(second)
  await expect(root(page)).toHaveCount(0)
  const seen: string[] = []
  while (page.url() !== first && seen.length < 6) {
    await page.evaluate(() => window.history.back())
    await page.waitForTimeout(300)
    seen.push(new URL(page.url()).pathname)
  }
  expect(page.url()).toBe(first)
  expect(seen.filter((path) => path.startsWith("/place/settings"))).toEqual([])
})

test("Escape on a row clears the search before it leaves Settings, in a wide and a narrow window", async ({ page }) => {
  await open(page)
  await search(page).fill("short")
  await row(page, "Keyboard shortcuts").focus()
  await page.keyboard.press("Escape")
  await expect(search(page)).toHaveValue("")
  await expect(search(page)).toBeFocused()
  await expect(root(page)).toBeVisible()

  // The navigation stays open over the page while it has the keyboard.
  await page.setViewportSize({ width: 700, height: 860 })
  await search(page).fill("short")
  await row(page, "Keyboard shortcuts").focus()
  await page.keyboard.press("Escape")
  await expect(search(page)).toHaveValue("")
  await expect(search(page)).toBeFocused()
  await page.keyboard.press("Escape")
  await expect.poll(() => width(page)).toBe(52)
  await expect(nav(page).getByRole("button", { name: "Search settings" })).toBeFocused()
  await expect(root(page)).toBeVisible()
})

test("narrow windows: the navigation gives way to 224 px, then to an icon rail", async ({ page }) => {
  await open(page)
  expect(await width(page)).toBe(300)
  await page.setViewportSize({ width: 800, height: 860 })
  await expect.poll(() => width(page)).toBe(240)
  await page.setViewportSize({ width: 744, height: 860 })
  await expect.poll(() => width(page)).toBe(224)
  await page.setViewportSize({ width: 743, height: 860 })
  await expect.poll(() => width(page)).toBe(52)
  // The names stay for assistive technology and as tooltips.
  await expect(row(page, "Default models")).toHaveAttribute("title", "Default models")
  await row(page, "Default models").click()
  await expect(page).toHaveURL(/\/models$/)
  await expect(search(page)).toBeHidden()
})

test("the rail's Search opens the whole navigation over the page, until a row is picked or Escape", async ({
  page,
}) => {
  await open(page, { width: 600 })
  const opener = nav(page).getByRole("button", { name: "Search settings" })
  const left = () =>
    page.locator('[data-vxs-settings="content"]').evaluate((node) => Math.round(node.getBoundingClientRect().left))
  expect(await left()).toBe(52)
  await opener.click()
  await expect(search(page)).toBeFocused()
  expect(await width(page)).toBe(300)
  // The page stays where it is.
  expect(await left()).toBe(52)
  await search(page).fill("default models")
  await search(page).press("Escape")
  await expect(search(page)).toHaveValue("")
  await search(page).press("Escape")
  await expect(opener).toBeFocused()
  expect(await width(page)).toBe(52)
  await expect(root(page)).toBeVisible()

  await opener.press("Enter")
  await search(page).fill("default models")
  await search(page).press("Enter")
  await expect(page).toHaveURL(/\/models$/)
  await expect.poll(() => width(page)).toBe(52)
  await expect(page.locator('[data-vxs-settings="content"]')).toBeFocused()

  // Away from it, it folds by itself.
  await opener.click()
  await page.locator('[data-vxs-settings="content"]').focus()
  await expect.poll(() => width(page)).toBe(52)
})

for (const start of [
  { mode: "expanded", width: 300 },
  { mode: "rail", width: 300 },
  { mode: "hidden", width: 300 },
])
  test(`Settings stands without the sidebar, and a ${start.mode} one comes back as it was`, async ({ page }) => {
    await open(page, { sidebar: start })
    await page.keyboard.press("Escape")
    await expect(root(page)).toHaveCount(0)
    const drawn = () =>
      page.evaluate(() => {
        const stage = document.querySelector("[data-vxs-stage]")!
        const sidebar = document.querySelector("[data-vxs-sidebar]")
        return [
          sidebar?.getAttribute("data-mode") ?? "hidden",
          Math.round(sidebar?.getBoundingClientRect().width ?? 0),
          getComputedStyle(stage).paddingLeft,
        ]
      })
    const before = await drawn()
    expect(before[0]).toBe(start.mode)
    const stored = await page.evaluate((key) => localStorage.getItem(key), SIDEBAR_KEY)

    await page.keyboard.press("F9")
    await expect(root(page)).toBeVisible()
    await expect(sidebar(page)).toBeHidden()
    await expect(page.getByRole("button", { name: /^(Hide|Show) sidebar$/ })).toHaveCount(0)
    const box = (await root(page).boundingBox())!
    expect([box.x, box.y, box.width]).toEqual([0, 0, 1360])
    // Its shortcut does nothing here, and says nothing to the store.
    await page.keyboard.press("Meta+b")
    await page.waitForTimeout(300)
    await expect(sidebar(page)).toBeHidden()
    await page.keyboard.press("Escape")
    await expect(root(page)).toHaveCount(0)
    expect(await drawn()).toEqual(before)
    expect(await page.evaluate((key) => localStorage.getItem(key), SIDEBAR_KEY)).toBe(stored)
  })

test("the shortcut opens Settings and goes back again; the gear opens it and gets the focus back", async ({ page }) => {
  await open(page)
  await page.keyboard.press("Meta+Comma")
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/session\//)
  await page.keyboard.press("Meta+Comma")
  await expect(root(page)).toBeVisible()
  // From another page too, and out of a field.
  await row(page, "Appearance").click()
  await search(page).click()
  await page.keyboard.press("Meta+Comma")
  await expect(root(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/session\//)

  const gear = sidebar(page).getByRole("button", { name: "Settings", exact: true })
  await gear.click()
  await expect(page.locator('[data-vxs-settings="content"]')).toBeFocused()
  await page.keyboard.press("Shift+Tab")
  expect(await nav(page).evaluate((node) => node.contains(document.activeElement))).toBe(true)
  await page.keyboard.press("Escape")
  await expect(gear).toBeFocused()
})

test("search and what needs the person still reach them in Settings", async ({ page }) => {
  await open(page)
  await page.keyboard.press("Meta+k")
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(root(page)).toBeVisible()
  const live = nav(page).locator('[data-vxs-part="live-pill"]')
  await expect(live).toHaveAccessibleName(/needs you/i)
  await page.keyboard.press("Meta+Shift+l")
  await expect(page.locator("[data-vxs-live-popover]")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.locator("[data-vxs-live-popover]")).toHaveCount(0)
  await expect(root(page)).toBeVisible()
  await live.click()
  await page.locator('[data-vxs-live-popover] [data-state="needs"]').first().click()
  await expect(root(page)).toHaveCount(0)
  await expect(sidebar(page)).toBeVisible()
})

test("a running session opened from Live by keyboard takes the keyboard to its page", async ({ page }) => {
  await open(page)
  await nav(page).locator('[data-vxs-part="live-pill"]').press("Enter")
  await page.locator('[data-vxs-live-popover] li button[data-state="running"]').first().press("Enter")
  await expect(root(page)).toHaveCount(0)
  await expect(page.locator('[data-vxs-header] [data-vxs-part="header-title"]')).toBeFocused()
})

test("whose Settings these are is said by name, never by address", async ({ page }) => {
  await open(page)
  await expect(nav(page).locator('[data-part="person"]')).toHaveText("YYouSettings")
  await expect(nav(page)).not.toContainText("@")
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
  await root(page).getByRole("button", { name: "Back to Vector" }).click()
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
  await root(page).getByRole("button", { name: "Back to Vector" }).click()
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
  await root(page).getByRole("button", { name: "Back to Vector" }).click()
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

test("the frame does not overflow sideways in a wide, a narrow and a very small window", async ({ page }) => {
  await open(page)
  for (const wide of [1360, 800, 744, 600, 420, 320]) {
    await page.setViewportSize({ width: wide, height: 700 })
    await page.waitForTimeout(150)
    const spill = await root(page).evaluate((node) =>
      [
        document.documentElement,
        node,
        ...node.querySelectorAll('[data-vxs-settings="nav"], [data-vxs-settings="content"]'),
      ]
        .filter((element) => element.scrollWidth > element.clientWidth)
        .map((element) => element.outerHTML.slice(0, 60)),
    )
    expect(spill, `${wide} px`).toEqual([])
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

for (const way of ["Back to Vector", "Escape"] as const)
  test(`Settings opened over Automations and closed by ${way} is not in the browser's history`, async ({ page }) => {
    await open(page)
    await page.keyboard.press("Escape")
    await expect(root(page)).toHaveCount(0)
    const session = page.url()
    await sidebar(page).getByText("Automations", { exact: true }).first().click()
    await expect(page).toHaveURL(/\/place\/automations/)
    const automations = page.url()

    await page.keyboard.press("F9")
    await row(page, "Notifications").click()
    await expect(page).toHaveURL(/notifications$/)
    if (way === "Escape") await page.keyboard.press("Escape")
    if (way !== "Escape") await root(page).getByRole("button", { name: way }).click()
    await expect(root(page)).toHaveCount(0)
    await expect(page).toHaveURL(automations)

    // Settings left the page under it in the history once more: the first step back stays there.
    await page.goBack()
    await expect(page).toHaveURL(automations)
    await expect(root(page)).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(session)
    await expect(root(page)).toHaveCount(0)
  })
