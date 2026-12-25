// Who has the keyboard when a dialog of today's app opens above one of the new design's, and when a menu's row opens
// something (U53). Run: bunx playwright test e2e/signature/dialog-keyboard.spec.ts (CI only).
import { expect, test, type Locator, type Page } from "@playwright/test"
import { installScenario, projects } from "../tools/signature-scenarios/base"
import runsScenario from "../tools/signature-scenarios/workflow-runs"
import reviewScenario from "../tools/signature-scenarios/workflow-review"
import { keyboardAt } from "../utils/app"
import { tabReachesBack } from "../utils/provider-dialogs"
import { seedSignature } from "./flag"
import { typeBehind } from "./type-behind"

type Setup = ReturnType<typeof runsScenario> | ReturnType<typeof reviewScenario>

async function start(page: Page, setup: Setup, settings?: Record<string, unknown>) {
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { settings, storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
}

const add = (page: Page) => page.locator('[data-vxs-part="tree-host"]').getByRole("button", { name: /^New session on/ })
const launcherOf = (page: Page) => page.getByRole("dialog", { name: "New isolated agent" })

const holds = (panel: Locator) =>
  expect.poll(() => panel.evaluate((element) => element.contains(document.activeElement))).toBe(true)

/** Around the whole dialog once and further, both ways. */
async function keepsTab(page: Page, panel: Locator) {
  const stops = await panel.locator("button, input, a[href], textarea, [tabindex='0']").count()
  for (const key of ["Tab", "Shift+Tab"])
    for (const _ of Array.from({ length: Math.min(stops, 12) + 2 })) {
      await page.keyboard.press(key)
      expect(await panel.evaluate((element) => element.contains(document.activeElement))).toBe(true)
    }
}

/** In today's dialog: what is typed goes into its focused box, and Tab stays in the dialog. */
async function types(page: Page, panel: Locator, field: Locator, words: string) {
  await expect(field).toBeFocused()
  await page.keyboard.type(words)
  await expect(field).toHaveValue(words)
  await keepsTab(page, panel)
  await field.focus()
}

test("a provider can be connected by keyboard above the agent launcher, and Escape closes only that", async ({
  page,
}) => {
  // One the person has not connected yet, for today's list to offer.
  const setup = runsScenario({})
  const given = setup.mock.provider as { all: object[] }
  const anthropic = { id: "anthropic", name: "Anthropic", source: "api", models: {} }
  await start(page, { ...setup, mock: { ...setup.mock, provider: { ...given, all: [...given.all, anthropic] } } })
  await add(page).click()
  await page.getByRole("menuitem", { name: /^New workspace…/ }).click()
  const launcher = launcherOf(page)
  await expect(launcher.getByLabel("Agent instructions")).toBeFocused()
  await page.keyboard.type("Fix the focus order.")
  const model = launcher.getByRole("button", { name: /^Model: / })
  await model.click()
  await page.getByRole("button", { name: "Connect a provider…" }).click()

  const list = page.getByRole("dialog", { name: "Connect provider", exact: true })
  await types(page, list, list.getByPlaceholder("Search providers"), "anthropic")
  await page.keyboard.press("Enter")
  const form = page.getByRole("dialog").filter({ hasText: "Connect Anthropic" })
  // Today's form starts on itself, a Tab before its box.
  await holds(form)
  const key = form.getByRole("textbox", { name: "Anthropic API key" })
  await key.click()
  await types(page, form, key, "not a real key")

  await page.keyboard.press("Escape")
  await expect(form).toHaveCount(0)
  await expect(launcher).toBeVisible()
  await holds(launcher)
  await expect(launcher.getByLabel("Agent instructions")).toHaveValue("Fix the focus order.")
  await keepsTab(page, launcher)

  await page.keyboard.press("Escape")
  await expect(launcher).toHaveCount(0)
  await expect(add(page)).toBeFocused()
})

for (const reducedMotion of ["no-preference", "reduce"] as const)
  test(`a dialog opened from a menu gives the keyboard back to the menu's button, motion: ${reducedMotion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion })
    await start(page, runsScenario({}))
    await add(page).focus()
    await page.keyboard.press("Enter")
    const item = page.getByRole("menuitem", { name: /^New workspace…/ })
    await item.focus()
    await page.keyboard.press("Enter")
    await expect(launcherOf(page).getByLabel("Agent instructions")).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(launcherOf(page)).toHaveCount(0)
    await expect(add(page)).toBeFocused()
  })

for (const [which, index] of [
  ["the open repository", 0],
  ["another repository", 1],
] as const)
  for (const reducedMotion of ["no-preference", "reduce"] as const)
    test(`the agent launcher opened from the menu of ${which} gives the keyboard back to that menu's button, motion: ${reducedMotion}`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion })
      await start(page, runsScenario({}))
      const row = page.locator('[data-vxs-part="tree-project"]').nth(index)
      const more = row.getByRole("button", { name: /^More for / })
      await row.locator('[data-component="vxs-tree-project"]').hover()
      await more.focus()
      await page.keyboard.press("Enter")
      await page.getByRole("menuitem", { name: /^New workspace/ }).focus()
      await page.keyboard.press("Enter")
      const launcher = launcherOf(page)
      await expect(launcher.getByLabel("Agent instructions")).toBeFocused()
      await page.keyboard.type("Fix the focus order.")
      await expect(launcher.getByLabel("Agent instructions")).toHaveValue("Fix the focus order.")
      // The row's buttons show while the pointer is on the row or the keyboard in it.
      await page.mouse.move(1500, 880)
      await page.keyboard.press("Escape")
      await expect(launcher).toHaveCount(0)
      await expect(more).toBeFocused()
    })

// Another repository brings its own page with it, whose message box must not take what is meant for the launcher.
for (const [when, early] of [
  ["right behind the press", true],
  ["once the launcher is there", false],
] as const)
  test(`words typed ${when} stay in the launcher, however late another repository answers`, async ({ page }) => {
    const other = projects[1]!.directory
    const late: string[] = []
    await start(page, runsScenario({}))
    await page.route(
      (url) => url.port !== new URL(page.url()).port || !url.pathname.startsWith("/assets"),
      async (route) => {
        const request = route.request()
        const asked = decodeURIComponent(`${request.url()} ${request.headers()["x-vector-directory"] ?? ""}`)
        if (!asked.includes(other)) return route.fallback()
        await new Promise((resolve) => setTimeout(resolve, 1_500))
        late.push(request.url())
        return route.fallback()
      },
    )
    const devtools = await page.context().newCDPSession(page)
    await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 })
    const row = page.locator('[data-vxs-part="tree-project"]').nth(1)
    await row.locator('[data-component="vxs-tree-project"]').hover()
    await row.getByRole("button", { name: /^More for / }).focus()
    await page.keyboard.press("Enter")
    const item = page.getByRole("menuitem", { name: /^New workspace/ })
    await item.focus()
    const words = "Fix the focus order."
    const field = launcherOf(page).getByLabel("Agent instructions")
    if (early) await typeBehind(page, item, "Enter", words)
    if (!early) {
      await page.keyboard.press("Enter")
      await expect(field).toBeFocused()
      await page.keyboard.type(words)
    }
    await expect(field).toHaveValue(words)
    // Longer than the page behind looks for its message box, and than its answers take.
    await page.waitForTimeout(3_500)
    expect(late.length).toBeGreaterThan(0)
    await expect(field).toHaveValue(words)
    await expect(field).toBeFocused()
    await expect(page.locator('[data-component="prompt-input"]')).toHaveText("")
  })

test("a menu opened again while it closes has the keyboard", async ({ page }) => {
  await start(page, runsScenario({}))
  await add(page).click()
  await page.keyboard.press("Escape")
  await add(page).click()
  const menu = page.getByRole("menu")
  await expect(menu).toBeVisible()
  await holds(menu)
  await page.keyboard.press("End")
  await expect(menu.getByRole("menuitem").last()).toBeFocused()
})

for (const by of ["Enter", "Space, held down", "ArrowUp"] as const)
  test(`a menu opened by ${by} takes the letter pressed at once`, async ({ page }) => {
    await start(page, runsScenario({}))
    await add(page).focus()
    // Every press goes out before the page has answered the one before it.
    const presses =
      by === "Space, held down"
        ? [...[1, 2, 3, 4].map(() => page.keyboard.down("Space")), page.keyboard.up("Space")]
        : [page.keyboard.press(by)]
    await Promise.all([...presses, page.keyboard.press("o")])
    const rows = page.getByRole("menu").getByRole("menuitem")
    await expect(rows.filter({ hasText: "Open a folder" })).toBeFocused()
    await page.keyboard.press("ArrowDown")
    await expect(rows.filter({ hasText: "Clone from GitHub" })).toBeFocused()
  })

for (const [by, later] of [
  ["Enter", 0],
  ["Enter", 20],
  ["click", 0],
] as const)
  test(`a row that has the focus while its menu still opens, by ${by}${later ? ", a moment later" : ""}, is the one a key acts on`, async ({
    page,
  }) => {
    await start(page, runsScenario({}))
    // The last row takes the focus in the turn that draws it, before the menu gives its own first focus, or between
    // the two times it gives it: within the press, and in a timer.
    await page.evaluate((later) => {
      const observer = new MutationObserver(async () => {
        const row = [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].at(-1)
        if (!row) return
        observer.disconnect()
        for (const _ of Array.from({ length: later })) await Promise.resolve()
        row.focus()
      })
      observer.observe(document.body, { childList: true, subtree: true })
    }, later)
    await add(page).focus()
    if (by === "Enter") await page.keyboard.press("Enter")
    if (by === "click") await add(page).click()
    const rows = page.getByRole("menu").getByRole("menuitem")
    // The menu's own first focus has come and gone by the time it stands still.
    for (const _ of [1, 2, 3])
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done))))
    await expect(rows.last()).toBeFocused()
    await page.keyboard.press("ArrowUp")
    await expect(rows.nth(-2)).toBeFocused()
  })

test("a shortcut opens nothing above the review sheet, which keeps the keyboard", async ({ page }) => {
  const setup = reviewScenario({})
  await start(page, setup, { keybinds: { "session.fork": "mod+shift+y" } })
  const fork = page.getByRole("dialog", { name: /fork/i })
  // The session's own commands are there once its messages are.
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+Shift+y")
    await expect(fork).toBeVisible({ timeout: 1000 })
  }).toPass()
  await page.keyboard.press("Escape")
  await expect(fork).toHaveCount(0)

  await page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: /^More/ }).click()
  await page.getByRole("menuitem", { name: /^Coordinated runs/ }).click()
  await page.getByRole("button", { name: "Review and merge Swarm worker 2" }).click()
  const sheet = page.getByRole("dialog", { name: "Review Swarm worker 2" })
  await expect(sheet).toBeFocused()
  await page.keyboard.press("Tab")
  const name = await sheet.locator(":focus").textContent()

  // The fork dialog, and a new session, which would take the sheet away with what was looked at in it.
  await page.keyboard.press("ControlOrMeta+Shift+y")
  await page.keyboard.press("ControlOrMeta+n")
  // Longer than the dialog took to open above.
  await page.waitForTimeout(500)
  await expect(fork).toHaveCount(0)
  await expect(sheet).toBeVisible()
  await expect(sheet.locator(":focus")).toHaveText(name!)
  await keepsTab(page, sheet)
})

test("a dialog opened after the last button used is off gives the keyboard to the message box", async ({ page }) => {
  const setup = runsScenario({})
  const connected = { "vector.signature.sample.v1": JSON.stringify({ more: { connected: true } }) }
  await start(page, { ...setup, storage: { ...setup.storage, ...connected } })
  const sidebar = page.locator("[data-vxs-sidebar]")
  await sidebar.getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Connected tools/ }).click()
  await expect(page).toHaveURL(/\/place\/connections/)
  const box = page.locator('[data-component="prompt-input"]')
  await sidebar.locator('[data-vxs-part="tree-row"] [data-component="vxs-tree-row"]').first().click()
  await expect(box).toBeVisible()
  await sidebar.getByRole("button", { name: /^Back/ }).click()
  await expect(page).toHaveURL(/\/place\/connections/)
  const forward = sidebar.getByRole("button", { name: /^Forward/ })
  await forward.click()
  await expect(box).toBeVisible()
  // Nothing is ahead any more, so the button that was pressed cannot take the keyboard back.
  await expect(forward).toBeDisabled()
  await page.keyboard.press("Control+o")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect.poll(() => keyboardAt(page)).toBe('prompt-input "Message Vector"')
  await expect(box).toBeFocused()
})

/**
 * The sidebar's menus: what opens each, the row, and the field that row brings. The other menus with such a row have
 * theirs in artifacts, brain, session-dialogs, session-tools and settings-servers.
 */
const fields = [
  {
    name: "New workspace, the instructions",
    open: (page: Page) => add(page).click(),
    row: /^New workspace…/,
    field: (page: Page) => launcherOf(page).getByLabel("Agent instructions"),
  },
  {
    name: "Edit repository, the name",
    open: async (page: Page) => {
      const repository = page.locator('[data-vxs-part="tree-project"]').first()
      await repository.hover()
      await repository.locator("[aria-haspopup]").click()
    },
    row: "Edit repository…",
    field: (page: Page) => page.getByRole("dialog", { name: "Edit repository" }).getByRole("textbox").first(),
  },
  {
    name: "Rename on a session's row, the name",
    open: async (page: Page) => {
      const row = page.locator('[data-vxs-part="tree-host"] [data-vxs-part="tree-row"]').first()
      await row.hover()
      await row.locator("[aria-haspopup]").click()
    },
    row: "Rename",
    field: (page: Page) => page.getByRole("dialog").getByRole("textbox"),
  },
  {
    name: "Send feedback in Help, the description",
    open: (page: Page) => page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Help" }).click(),
    row: /feedback/i,
    field: (page: Page) => page.getByRole("dialog").getByRole("textbox").first(),
  },
]

for (const how of ["Enter", "click"] as const)
  for (const place of fields)
    test(`letters typed right behind a menu's row are in what it opens, by ${how}: ${place.name}`, async ({ page }) => {
      await start(page, runsScenario({}))
      await place.open(page)
      await typeBehind(page, page.getByRole("menuitem", { name: place.row }), how, "Pin Down it")
      const field = place.field(page)
      await expect(field).toBeFocused()
      const words = () => field.evaluate((element: HTMLInputElement) => element.value ?? element.textContent)
      await expect.poll(words).toContain("Pin Down it")
      await expect(page.getByRole("menu")).toHaveCount(0)
    })

test("Tab reaches Back and the link in the forms that connect a provider", async ({ page }) => {
  const setup = runsScenario({})
  const given = setup.mock.provider as { all: object[] }
  const anthropic = { id: "anthropic", name: "Anthropic", source: "api", models: {} }
  await start(page, { ...setup, mock: { ...setup.mock, provider: { ...given, all: [...given.all, anthropic] } } })
  await add(page).click()
  await page.getByRole("menuitem", { name: /^New workspace…/ }).click()
  await launcherOf(page)
    .getByRole("button", { name: /^Model: / })
    .click()
  await page.getByRole("button", { name: "Connect a provider…" }).click()
  await tabReachesBack(page, { row: "Anthropic", form: "Connect Anthropic" })
})
