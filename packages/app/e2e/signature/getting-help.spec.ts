// Getting started, the Help drawer, Send feedback, release notes and the restart-to-update question (U36): every
// control by mouse and by keyboard, where the focus goes and comes back to, and the first start against the quick tour.
// Nothing leaves this machine: reports and questions are answered here, and every other host is refused.
// Run: bunx playwright test e2e/signature/getting-help.spec.ts (CI only).
import { expect, test, type Locator, type Page, type Route } from "@playwright/test"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
import { installScenario, WARN_ID, WARN_TITLE } from "../tools/signature-scenarios/base"
import browserScenario from "../tools/signature-scenarios/browser"
import scenario, { NOTES, routeNotes } from "../tools/signature-scenarios/getting-help"
import newSession from "../tools/signature-scenarios/new-session"
import { seedSignature } from "./flag"

const FLAGS_KEY = "vector.onboarding.v1"
const SAMPLE_KEY = "vector.signature.sample.v1"
const NOTES_KEY = "highlights.v1"
const TASK = "Look through this repository and explain how it is organised. Don’t change any files."

type Input = {
  on?: boolean
  route?: "session" | "home"
  /** Onboarding flags as saved. The model step and the open repository are done, the first task is not. */
  flags?: Record<string, unknown>
  /** An update waits, with this many agents at work. */
  agents?: 0 | 3
  /** The release notes the changelog has, for a window that an older version opened last. */
  notes?: readonly Record<string, unknown>[]
  /** The changelog answers once this has settled. */
  answer?: Promise<unknown>
  /** A computer where nothing was ever connected or opened. */
  first?: boolean
  /** The engine has zero data retention, and answers GET /zdr this way. */
  zdr?: (route: Route) => Promise<unknown>
  before?: (page: Page) => Promise<unknown>
  /** A second server in the app's list, with the same repository. */
  other?: { url: string; name: string }
  /** Shortcuts the person changed, or freed with "none". */
  keys?: Record<string, string>
  /** Vector drives its browser, beside the chat. */
  driving?: boolean
  /** Events the engine sends: what is put in goes out once. */
  events?: unknown[]
}

const SERVER_KEY = "vector.global.dat:server"
function withServer(saved: string, other: { url: string; name: string }) {
  const value = JSON.parse(saved) as { projects: Record<string, unknown[]> }
  return JSON.stringify({
    ...value,
    list: [{ type: "http", http: { url: other.url }, displayName: other.name }],
    projects: { ...value.projects, [other.url]: value.projects.local!.slice(0, 1) },
  })
}

async function open(page: Page, input: Input = {}) {
  const setup = input.first
    ? newSession({ first: true })
    : input.driving
      ? browserScenario({ browser: "driving" })
      : scenario(input.agents === 3 ? { agents: 3 } : {})
  await page.setViewportSize({ width: 1520, height: 900 })
  await page.context().route(
    (url) => !["127.0.0.1", "localhost"].includes(url.hostname),
    (route) => route.abort(),
  )
  await installScenario(
    page,
    {
      ...setup,
      mock: {
        ...setup.mock,
        ...(input.agents === 0 ? { sessionStatus: {} } : {}),
        // An engine that says nothing of its flags holds every question for the help assistant.
        capabilities: { backgroundSubagents: false, zeroDataRetention: Boolean(input.zdr) },
        ...(input.events ? { events: () => input.events!.splice(0), eventRetry: 100, permissions: [] } : {}),
      },
    },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  if (input.zdr) await page.route(/\/zdr(?:\?|$)/, input.zdr)
  if (input.notes) await routeNotes(page, input.notes, () => input.answer ?? Promise.resolve())
  await input.before?.(page)
  await seedSignature(page, {
    on: input.on ?? true,
    // The flags below say for each test what is known of the tour.
    tour: true,
    settings: { keybinds: input.keys ?? {} },
    storage: {
      ...setup.storage,
      ...(input.other ? { [SERVER_KEY]: withServer(setup.storage[SERVER_KEY]!, input.other) } : {}),
      ...(input.notes ? { [NOTES_KEY]: JSON.stringify({ version: "0.0.1" }) } : {}),
      ...(input.agents === undefined ? {} : { [SAMPLE_KEY]: JSON.stringify({ update: { version: "2.0.1" } }) }),
      [FLAGS_KEY]: JSON.stringify(input.flags ?? { tour: true, providerVerified: true }),
    },
  })
  await page.goto(setup.paths[input.route ?? "session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(
    page.locator(input.on === false ? "[data-vector-shell]" : '[data-vxs-part="sidebar-footer"]'),
  ).toBeVisible()
}

const verbs = (page: Page) => page.locator('[data-vxs-part="sidebar-verbs"]')
const moreButton = (page: Page) => verbs(page).getByRole("button", { name: "More" })
const helpButton = (page: Page) =>
  page.locator("[data-vector-nav-footer]").getByRole("button", { name: "Help", exact: true })
const starting = (page: Page) => page.getByRole("dialog", { name: "Getting started" })
const help = (page: Page) => page.getByRole("complementary", { name: "Help", exact: true })
const feedback = (page: Page) => page.locator('[data-vxs-dialog="feedback"]')
const notes = (page: Page) => page.locator('[data-vxs-dialog="release-notes"]')
const update = (page: Page) => page.locator('[data-vxs-dialog="update"]')
const tour = (page: Page) => page.locator('[data-vxs-tour="welcome"]')
const withoutModels = (page: Page) =>
  page.route(/\/provider(?:\?|$)/, (route) =>
    route.fulfill({
      json: { all: [], connected: [], default: {} },
      headers: { "access-control-allow-origin": "*" },
    }),
  )
const prompt = (page: Page) => page.locator('[data-vxs-prompt] [data-component="prompt-input"]')
const press = (page: Page, key: string, times = 1) =>
  Array.from({ length: times }).reduce<Promise<void>>(
    (last) => last.then(() => page.keyboard.press(key)),
    Promise.resolve(),
  )
const flags = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), FLAGS_KEY)
const inside = (surface: Locator) => surface.evaluate((node) => node.contains(document.activeElement))
const mod = (page: Page) => page.evaluate(() => (/(Mac|iPhone|iPad)/.test(navigator.platform) ? "Meta" : "Control"))

async function openStarting(page: Page) {
  await moreButton(page).click()
  await page.getByRole("menuitem", { name: /^Getting started/ }).click()
  await expect(starting(page)).toBeVisible()
}

async function fromHelp(page: Page, name: string) {
  await helpButton(page).click()
  await page.getByRole("menuitem", { name, exact: true }).click()
}

async function openHelp(page: Page) {
  await fromHelp(page, "Docs")
  await expect(help(page).getByRole("textbox", { name: "Ask about Vector" })).toBeFocused()
}

/** Loads the page again with what the app saved: the seed would write the first values once more. */
async function reload(page: Page) {
  const kept = await page.evaluate(
    (keys) => keys.map((key) => [key, localStorage.getItem(key)] as const),
    [FLAGS_KEY, NOTES_KEY, "settings.v3"],
  )
  await page.addInitScript((list) => list.forEach(([key, value]) => value && localStorage.setItem(key, value)), kept)
  await page.reload()
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page.locator('[data-vxs-part="sidebar-footer"]')).toBeVisible()
}

/** Long enough for something that should not come: today's checklist waits 600 ms, the notes 500. */
const wait = (page: Page) => page.waitForTimeout(1_500)

test.describe("Getting started", () => {
  test("shows the steps as they stand and where things are", async ({ page }) => {
    await open(page)
    await moreButton(page).click()
    await expect(page.getByRole("menuitem", { name: /^Getting started/ })).toContainText("2/3")
    await page.keyboard.press("Escape")
    await openStarting(page)
    const dialog = starting(page)
    await expect(dialog).toHaveAttribute("aria-modal", "true")
    await expect(dialog).toContainText("2 of 3 first steps. Vector checks these off as you do them.")
    await expect(dialog.getByRole("progressbar", { name: "First steps done" })).toHaveAttribute(
      "aria-valuetext",
      "2 of 3",
    )
    const steps = dialog.getByRole("list", { name: "First steps" }).getByRole("listitem")
    await expect(steps).toHaveCount(3)
    await expect(steps.nth(0)).toContainText("Done: Connect a model")
    await expect(steps.nth(1)).toContainText("Done: Open a repository")
    await expect(steps.nth(1)).toContainText("vector is open.")
    await expect(steps.nth(2)).toContainText("To do: Try a safe first task")
    const places = dialog.getByRole("list", { name: "Where things are" }).getByRole("listitem")
    await expect(places).toHaveCount(11)
    await expect(places.filter({ hasText: "Scheduled runs" })).toContainText("Sidebar › Automations")
    // Places the redesign retired, and words the app does not use.
    await expect(dialog).not.toContainText(/deploy|vector cloud|\bprojects?\b|\bteam\b/i)
  })

  test("names the Panels menu, the push and where several agents start as they are", async ({ page }) => {
    await open(page)
    await openStarting(page)
    const place = (name: string) =>
      starting(page).getByRole("list", { name: "Where things are" }).getByRole("listitem").filter({ hasText: name })
    await expect(place("Browser, plan and artifacts")).toContainText("The Panels button next to Terminal")
    const words = await place("Several agents at once").locator('[data-part="place"]').innerText()
    expect(words).toMatch(/^Repository … › New workspace, or (?:⇧⌘W|Ctrl\+Shift\+W)$/)
    await page.keyboard.press("Escape")
    const panels = page.locator('[data-vxs-tool="panels"]')
    await panels.click()
    const menu = page.getByRole("menu")
    for (const pane of ["Browser", "Plan", "Artifacts"])
      await expect(menu.getByRole("menuitemradio", { name: new RegExp(`^${pane}`) })).toBeVisible()
    await page.keyboard.press("Escape")
    // The menu hands the focus back as it goes.
    await expect(menu).toHaveCount(0)
    await expect(panels).toBeFocused()

    await page.locator('[data-vxs-part="session-menu-trigger"]').click()
    await expect(menu.getByRole("menuitem", { name: "Push to GitHub…" })).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(menu).toHaveCount(0)

    const launcher = page.getByRole("dialog", { name: "New isolated agent" })
    await page.keyboard.press(words.endsWith("⇧⌘W") ? "Meta+Shift+KeyW" : "Control+Shift+KeyW")
    await expect(launcher).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(launcher).toHaveCount(0)
    const repository = page.locator('[data-vxs-part="tree-project"]').first()
    await repository.hover()
    await repository.locator("[aria-haspopup]").click()
    await page.getByRole("menuitem", { name: "New workspace…" }).click()
    await expect(launcher).toBeVisible()
  })

  test("the guide, the documentation and the tour name the person's own keys", async ({ page }) => {
    const keys = {
      "workspace.new": "mod+shift+u",
      "terminal.toggle": "none",
      "settings.open": "mod+j",
      "file.open": "mod+i",
      // The default of New session, given to another command.
      "model.choose": "mod+n",
    }
    await open(page, { keys })
    await openStarting(page)
    const place = (name: string) =>
      starting(page)
        .getByRole("listitem")
        .filter({ has: page.locator('[data-part="what"]').getByText(name, { exact: true }) })
        .locator('[data-part="place"]')
    await expect(place("Several agents at once")).toHaveText(
      /^Repository … › New workspace, or (?:⇧⌘U|Ctrl\+Shift\+U)$/,
    )
    await expect(place("Terminal")).toHaveText("Terminal in the header")
    await expect(place("New session")).toHaveText("Sidebar › New session")
    await expect(place("Review changes")).toHaveText(/^Changes in the header, or (?:⇧⌘R|Ctrl\+Shift\+R)$/)
    await page.keyboard.press("Escape")

    await openHelp(page)
    await help(page).getByRole("tab", { name: "Documentation" }).click()
    await help(page)
      .getByRole("button", { name: /^Settings/ })
      .click()
    await expect(help(page)).toContainText(/The gear at the foot of the sidebar, or (?:⌘J|Ctrl\+J)/)
    await page.keyboard.press("Escape")

    await openStarting(page)
    await starting(page).getByRole("button", { name: "Take the tour" }).click()
    for (const step of ["Start", "Next", "Next", "Next"])
      await page.getByRole("dialog", { name: /^Tour/ }).getByRole("button", { name: step, exact: true }).click()
    await expect(page.getByRole("dialog", { name: "Tour, step 4 of 4" })).toContainText(
      /Press (?:⌘I|Ctrl\+I) to search/,
    )
  })

  test("Close, Escape and the scrim leave it, and the focus goes back to More", async ({ page }) => {
    await open(page)
    for (const leave of [
      () => starting(page).getByRole("button", { name: "Close Getting started" }).click(),
      () => page.keyboard.press("Escape"),
      () => page.mouse.click(20, 450),
    ]) {
      await openStarting(page)
      await expect(starting(page)).toBeFocused()
      await leave()
      await expect(starting(page)).toHaveCount(0)
      await expect(moreButton(page)).toBeFocused()
    }
  })

  test("the keyboard opens it, stays inside, and no shortcut of the app works behind it", async ({ page }) => {
    await open(page)
    await moreButton(page).focus()
    await page.keyboard.press("Enter")
    // An open menu takes the focus a moment after it is drawn.
    await expect(page.getByRole("menuitem").first()).toBeFocused()
    await page.keyboard.press("End")
    await expect(page.getByRole("menuitem", { name: /^Getting started/ })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(starting(page)).toBeFocused()
    await press(page, "Tab")
    await expect(starting(page).getByRole("button", { name: "Close Getting started" })).toBeFocused()
    await press(page, "Tab")
    await expect(starting(page).getByRole("button", { name: "Try it" })).toBeFocused()
    await press(page, "Tab")
    await expect(starting(page).getByRole("button", { name: "Take the tour" })).toBeFocused()
    await press(page, "Tab")
    await expect(starting(page).getByRole("button", { name: "Hide Getting started" })).toBeFocused()
    for (const key of ["Tab", "Tab", "Shift+Tab", "Shift+Tab"]) {
      await press(page, key)
      expect(await inside(starting(page))).toBe(true)
    }
    await page.keyboard.press(`${await mod(page)}+k`)
    await page.keyboard.type("hello")
    await expect(page.getByRole("dialog")).toHaveCount(1)
    await page.keyboard.press("Escape")
    await expect(starting(page)).toHaveCount(0)
    await expect(prompt(page)).toHaveText("")
    // And they work again.
    await page.keyboard.press(`${await mod(page)}+k`)
    await expect(page.getByPlaceholder("Search files, commands, and sessions")).toBeVisible()
  })

  test("Try it puts the first task in a new message box and leaves an unsent message alone", async ({ page }) => {
    await open(page)
    const before = page.url()
    await prompt(page).click()
    await page.keyboard.type("half a thought")
    await openStarting(page)
    await starting(page).getByRole("button", { name: "Try it" }).click()
    await expect(starting(page)).toHaveCount(0)
    await expect(page).toHaveURL(/\/new-session/)
    await expect(prompt(page)).toHaveText(TASK)
    await expect(prompt(page)).toBeFocused()
    await page.goBack()
    await expect(page).toHaveURL(before)
    await expect(prompt(page)).toHaveText("half a thought")
  })

  test("Take the tour starts the redesign's tour from its first card", async ({ page }) => {
    await open(page)
    await openStarting(page)
    await starting(page).getByRole("button", { name: "Take the tour" }).focus()
    await page.keyboard.press("Enter")
    await expect(tour(page)).toBeVisible()
    await expect(starting(page)).toHaveCount(0)
    await expect(page.locator(".vtour, [data-vector-tour]")).toHaveCount(0)
    await expect(tour(page).getByRole("button", { name: "Start" })).toBeFocused()
    // It counts as the one offer: the tour does not come by itself after the first reply.
    expect(await flags(page)).not.toHaveProperty("tour-signature")
    await tour(page).getByRole("button", { name: "Skip" }).click()
    await expect(tour(page)).toHaveCount(0)
    expect(await flags(page)).toMatchObject({ "tour-signature": true })
    await expect(starting(page)).toHaveCount(0)
  })

  test("the tour from the Help menu leaves the offer after the first reply as it was", async ({ page }) => {
    await open(page)
    await fromHelp(page, "Take the tour")
    await tour(page).getByRole("button", { name: "Skip" }).click()
    await expect(tour(page)).toHaveCount(0)
    expect(await flags(page)).not.toHaveProperty("tour-signature")
  })

  test("Help has the focus again whatever was opened from its menu, and however it is left", async ({ page }) => {
    await open(page)
    const click = (surface: Locator, name: string) => surface.getByRole("button", { name, exact: true }).first().click()
    const escape = () => page.keyboard.press("Escape")
    const done = async () => {
      for (const name of ["Start", "Next", "Next", "Next", "Done"])
        await click(page.getByRole("dialog", { name: /tour/i }), name)
    }
    for (const [row, surface, leave] of [
      ["Take the tour", tour(page), escape],
      ["Take the tour", tour(page), () => click(tour(page), "Skip")],
      ["Take the tour", tour(page), done],
      ["Send feedback", feedback(page), escape],
      ["Send feedback", feedback(page), () => click(feedback(page), "Cancel")],
      ["Docs", help(page), escape],
      ["Docs", help(page), () => click(help(page), "Close help")],
    ] as const) {
      await fromHelp(page, row)
      await expect.poll(() => inside(surface), row).toBe(true)
      await leave()
      await expect(page.locator('[role="dialog"], [role="alertdialog"]'), row).toHaveCount(0)
      await expect(help(page), row).toHaveCount(0)
      await expect(helpButton(page), row).toBeFocused()
    }
  })

  test("a step that finishes hands its focus to the next one, and the last to the dialog", async ({ page }) => {
    await open(page, {
      flags: { tour: true },
      before: (target) =>
        target.route(/\/provider(?:\?|$)/, (route) =>
          route.fulfill({
            json: { all: [], connected: [], default: {} },
            headers: { "access-control-allow-origin": "*" },
          }),
        ),
    })
    /** What the app does when a turn of any session ends well. */
    const finish = (flag: string) =>
      page.evaluate(
        ([key, name]) => {
          const saved = JSON.parse(localStorage.getItem(key) ?? "{}")
          localStorage.setItem(key, JSON.stringify({ ...saved, [name]: true }))
          window.dispatchEvent(new CustomEvent("vector:onboarding-updated"))
        },
        [FLAGS_KEY, flag] as const,
      )
    await openStarting(page)
    await starting(page).getByRole("button", { name: "Use my own API key" }).focus()
    await finish("providerVerified")
    await expect(starting(page).getByRole("button", { name: "Use my own API key" })).toHaveCount(0)
    await expect(starting(page).getByRole("button", { name: "Try it" })).toBeFocused()
    await finish("taskCompleted")
    await expect(starting(page)).toContainText("All first steps are done.")
    await expect(starting(page)).toBeFocused()
  })

  test("Hide takes it out of More for good and says how to get the tour back", async ({ page }) => {
    await open(page)
    await openStarting(page)
    await starting(page).getByRole("button", { name: "Hide Getting started" }).click()
    await expect(starting(page)).toHaveCount(0)
    await expect(page.locator('[data-vxs="toast"][data-variant="line"]')).toHaveText(
      "Getting started is hidden. Help › Take the tour still works.",
    )
    expect(await flags(page)).toMatchObject({ dismissed: true })
    await reload(page)
    await moreButton(page).click()
    await expect(page.getByRole("menu")).toBeVisible()
    await expect(page.getByRole("menuitem", { name: /^Getting started/ })).toHaveCount(0)
  })

  test("a finished first task leaves nothing to do", async ({ page }) => {
    await open(page, { flags: { tour: true, providerVerified: true, taskCompleted: true } })
    await moreButton(page).click()
    await expect(page.getByRole("menu")).toBeVisible()
    await expect(page.getByRole("menuitem", { name: /^Getting started/ })).toHaveCount(0)
  })

  test("without a repository the second step opens one", async ({ page }) => {
    await open(page, { route: "home", first: true, flags: { tour: true, providerVerified: true } })
    // The message box stands in the engine's own folder: neither the card nor the checklist takes that for a repository.
    await expect(page.locator('[data-vxs-part="setup"]')).toContainText("0 of 3")
    await moreButton(page).click()
    await expect(page.getByRole("menuitem", { name: /^Getting started/ })).toContainText("1/3")
    await page.keyboard.press("Escape")
    await openStarting(page)
    const steps = starting(page).getByRole("list", { name: "First steps" }).getByRole("listitem")
    await expect(steps.nth(1)).toContainText("To do: Open a repository")
    // The task needs a repository to run in.
    await expect(steps.nth(2).getByRole("button")).toHaveCount(0)
    await steps.nth(1).getByRole("button", { name: "Open a folder…" }).click()
    await expect(starting(page)).toHaveCount(0)
    await expect(page.getByRole("dialog")).toBeVisible()
  })

  test("without a model the first step leads to the providers, and to models you host", async ({ page }) => {
    await open(page, { flags: { tour: true }, before: withoutModels })
    await openStarting(page)
    const steps = starting(page).getByRole("list", { name: "First steps" }).getByRole("listitem")
    await expect(steps.nth(0)).toContainText("To do: Connect a model")
    await steps.nth(1).getByRole("button", { name: "Set up" }).click()
    await expect(starting(page)).toHaveCount(0)
    const wizard = page.getByRole("dialog")
    await expect(wizard).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(wizard).toHaveCount(0)
    await openStarting(page)
    await steps.nth(0).getByRole("button", { name: "Use my own API key" }).click()
    await expect(starting(page)).toHaveCount(0)
    await expect(page.getByText("Providers", { exact: true }).first()).toBeVisible()
  })

  test("on a page without a message box, the focus is back on More after the tour and after Set up", async ({
    page,
  }) => {
    await open(page, { flags: { tour: true }, before: withoutModels })
    await page.goto("/place/connections")
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    // For its first 600 ms Connections takes the focus a menu gives back.
    await wait(page)
    await openStarting(page)
    await starting(page).getByRole("button", { name: "Take the tour" }).click()
    await expect(tour(page)).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(tour(page)).toHaveCount(0)
    await expect(moreButton(page)).toBeFocused()
    await openStarting(page)
    await starting(page).getByRole("button", { name: "Set up" }).click()
    await expect(starting(page)).toHaveCount(0)
    await expect(page.getByRole("dialog")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(moreButton(page)).toBeFocused()
  })
})

// New session's "Get set up" card is what a first start sees (U14): Getting started never opens by itself beside it.
test.describe("a first start", () => {
  test("has the Get set up card alone, and Getting started waits in More", async ({ page }) => {
    await open(page, { route: "home", first: true, flags: {} })
    await expect(page).toHaveURL(/\/new-session\?draftId=/)
    await expect(page.locator('[data-vxs-part="setup"]')).toContainText("0 of 3")
    await wait(page)
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(await flags(page)).toEqual({})
    await openStarting(page)
    await expect(starting(page)).toContainText("0 of 3 first steps")
    await page.keyboard.press("Escape")
    await expect(starting(page)).toHaveCount(0)
    await expect(page.locator('[data-vxs-part="setup"]')).toBeVisible()
  })

  test("the tour taken by hand is followed by nothing", async ({ page }) => {
    await open(page, { route: "home", flags: { providerVerified: true } })
    await fromHelp(page, "Take the tour")
    await expect(tour(page)).toBeVisible()
    await wait(page)
    await expect(page.getByRole("dialog")).toHaveCount(1)
    await tour(page).getByRole("button", { name: "Skip" }).click()
    await wait(page)
    await expect(page.getByRole("dialog")).toHaveCount(0)
  })
})

// The repository's trust question stands for all that open by themselves: they ask whether a dialog is open.
test.describe("a question that comes by itself", () => {
  const trust = (page: Page) => page.getByRole("dialog", { name: "Trust this repository?" })
  const late = async (page: Page, input: Input = {}) => {
    const gate = Promise.withResolvers<void>()
    await open(page, {
      ...input,
      before: async (page) => {
        await page.route(
          (url) => url.pathname === "/config/trust",
          async (route) => {
            await gate.promise
            const workspace = new URL(route.request().url()).searchParams.get("directory") ?? "/Users/you/code/vector"
            await route.fulfill({
              json: { workspace, trusted: false, ignored: true, settings: true, approvable: true },
              headers: { "access-control-allow-origin": "*" },
            })
          },
        )
        await input.before?.(page)
      },
    })
    return async () => {
      const answered = page.waitForResponse((response) => new URL(response.url()).pathname === "/config/trust")
      gate.resolve()
      await answered
      await wait(page)
    }
  }
  const alone = async (page: Page, dialog: Locator) => {
    await expect(dialog).toBeVisible()
    await expect(trust(page)).toHaveCount(0)
    expect(await inside(dialog)).toBe(true)
  }
  const asked = async (page: Page) => {
    await expect(trust(page)).toBeVisible()
    await expect.poll(() => inside(trust(page))).toBe(true)
  }

  test("waits until Getting started is closed", async ({ page }) => {
    const answer = await late(page)
    await openStarting(page)
    await answer()
    await alone(page, starting(page))
    await page.keyboard.press("Escape")
    await expect(starting(page)).toHaveCount(0)
    await asked(page)
  })

  test("waits until the tour that Getting started began is over", async ({ page }) => {
    const answer = await late(page)
    await openStarting(page)
    await answer()
    await starting(page).getByRole("button", { name: "Take the tour" }).click()
    await expect(tour(page)).toBeVisible()
    await wait(page)
    await alone(page, tour(page))
    await tour(page).getByRole("button", { name: "Start" }).click()
    const stop = page.getByRole("dialog", { name: "Tour, step 1 of 4" })
    await expect(stop).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(stop).toHaveCount(0)
    await asked(page)
  })

  // Shown for a moment, a question counts as asked, and the dialog that replaced it would be its end.
  test("does not come up for a moment before the dialog that Set up opens", async ({ page }) => {
    const answer = await late(page, { flags: { tour: true }, before: withoutModels })
    await openStarting(page)
    await answer()
    await page.evaluate(() => {
      const shown = { names: [] as string[] }
      Object.assign(window, { shown })
      new MutationObserver(() => {
        const names = Array.from(document.querySelectorAll('[role="dialog"]')).map((item) => item.textContent ?? "")
        shown.names.push(...names.filter((text) => text.includes("Trust this repository?")))
      }).observe(document.body, { childList: true, subtree: true })
    })
    await starting(page).getByRole("button", { name: "Set up" }).click()
    await expect(starting(page)).toHaveCount(0)
    const next = page.getByRole("dialog", { name: "Set up Vector Local" })
    await expect(next).toBeVisible()
    await wait(page)
    await expect(next).toBeVisible()
    expect(await page.evaluate(() => (window as unknown as { shown: { names: string[] } }).shown.names)).toEqual([])
    await page.keyboard.press("Escape")
    await expect(next).toHaveCount(0)
    await asked(page)
  })

  test("waits until the bug report is closed, whose text goes on and stays", async ({ page }) => {
    const answer = await late(page)
    await fromHelp(page, "Send feedback")
    await expect(page.getByRole("menu")).toHaveCount(0)
    await expect(feedback(page).getByRole("textbox")).toBeFocused()
    await page.keyboard.type("The panel ")
    await answer()
    await alone(page, feedback(page))
    await page.keyboard.type("jumps")
    await expect(feedback(page).getByRole("textbox")).toHaveValue("The panel jumps")
    await page.keyboard.press("Escape")
    await expect(feedback(page)).toHaveCount(0)
    await asked(page)
    await trust(page).getByRole("button", { name: "Not now" }).click()
    await expect(trust(page)).toHaveCount(0)
    await fromHelp(page, "Send feedback")
    await expect(feedback(page).getByRole("textbox")).toHaveValue("The panel jumps")
  })

  test("waits until the restart question is answered", async ({ page }) => {
    const answer = await late(page, { agents: 3 })
    await page.locator("[data-vector-update]").click()
    await expect(update(page)).toBeVisible()
    await answer()
    await alone(page, update(page))
    await update(page).getByRole("button", { name: "Later" }).click()
    await expect(update(page)).toHaveCount(0)
    await asked(page)
  })
})

test.describe("the Help drawer", () => {
  test("opens beside the session, keeps the app in use, and gives the focus back", async ({ page }) => {
    await open(page)
    await openHelp(page)
    await expect(help(page)).toContainText("Answers only from Vector’s documentation")
    await expect(page.locator('[data-vxs="scrim"]')).toHaveCount(0)
    await prompt(page).click({ position: { x: 20, y: 8 } })
    await page.keyboard.type("still here")
    await expect(prompt(page)).toHaveText("still here")
    await expect(help(page)).toBeVisible()
    await help(page).getByRole("button", { name: "Close help" }).click()
    await expect(help(page)).toHaveCount(0)
    await expect(prompt(page)).toBeFocused()

    await openHelp(page)
    await page.keyboard.press("Escape")
    await expect(help(page)).toHaveCount(0)
    await expect(helpButton(page)).toBeFocused()
  })

  test("asks the assistant with what the documentation says, by keyboard and by a suggestion", async ({ page }) => {
    const asked: { messages: { role: string; content: string }[]; context: string }[] = []
    await page.route("**/api/help/chat", async (route) => {
      asked.push(route.request().postDataJSON())
      await route.fulfill({ json: { reply: `Answer ${asked.length}` } })
    })
    await open(page)
    await openHelp(page)
    const field = help(page).getByRole("textbox", { name: "Ask about Vector" })
    const send = help(page).getByRole("button", { name: "Ask", exact: true })
    await expect(send).toBeDisabled()
    await page.keyboard.press("Enter")
    expect(asked).toHaveLength(0)
    await help(page).getByRole("button", { name: "Where is the code editor?" }).click()
    const log = help(page).getByRole("log", { name: "Conversation" })
    await expect(log).toContainText("Where is the code editor?")
    await expect(log).toContainText("Answer 1")
    await expect(field).toBeFocused()
    // The place as this version draws it, not as today's window does.
    expect(asked[0]!.context).toContain("The Agent | Editor switch at the top of the sidebar")
    expect(asked[0]!.context).not.toMatch(/deploy|vector cloud/i)
    await page.keyboard.type("And the terminal?")
    await page.keyboard.press("Shift+Enter")
    expect(asked).toHaveLength(1)
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Enter")
    await expect(log).toContainText("Answer 2")
    await expect(field).toHaveValue("")
    expect(asked[1]!.messages).toEqual([
      { role: "user", content: "Where is the code editor?" },
      { role: "assistant", content: "Answer 1" },
      { role: "user", content: "And the terminal?" },
    ])
    await field.fill("One more")
    await send.click()
    await expect(log).toContainText("Answer 3")

    // The conversation is still there the next time.
    await page.keyboard.press("Escape")
    await expect(help(page)).toHaveCount(0)
    await openHelp(page)
    await expect(log).toContainText("Answer 3")
  })

  // Zero data retention: the assistant is a model no agreement covers, so nothing may leave before the engine has said
  // that it is off.
  const CORS = { "access-control-allow-origin": "*" }
  const status = (enabled: boolean): ZdrStatus => ({
    enabled,
    web: false,
    attested: [],
    forced: false,
    locked: false,
    held: [],
    problems: [],
    unreadable: [],
    legacy: [],
    review: { privacy: "standard", attested: [] },
    log: { directory: "/home/someone/.local/share/vector/local", retain_days: 30 },
    models: [],
  })
  const noteQuestions = async (page: Page) => {
    const asked: { messages: { content: string }[] }[] = []
    await page.route("**/api/help/chat", (route) => {
      asked.push(route.request().postDataJSON())
      return route.fulfill({ json: { reply: `Answer ${asked.length}` } })
    })
    return asked
  }
  const field = (page: Page) => help(page).getByRole("textbox", { name: "Ask about Vector" })

  test("a question waits until the engine has said that zero data retention is off", async ({ page }) => {
    const gate = Promise.withResolvers<void>()
    const asked = await noteQuestions(page)
    await open(page, {
      zdr: async (route) => {
        await gate.promise
        await route.fulfill({ json: status(false), headers: CORS })
      },
    })
    await openHelp(page)
    const read = page.waitForRequest(/\/zdr(?:\?|$)/)
    await page.keyboard.type("Where is Settings?")
    await page.keyboard.press("Enter")
    await read
    await wait(page)
    expect(asked).toHaveLength(0)
    await expect(help(page).getByRole("log")).toContainText("Thinking…")
    gate.resolve()
    await expect(help(page).getByRole("log")).toContainText("Answer 1")
    expect(asked).toHaveLength(1)
  })

  test("nothing is sent while zero data retention is on, however fast the question comes", async ({ page }) => {
    const engine = { enabled: true, slow: Promise.withResolvers<void>() }
    const asked = await noteQuestions(page)
    await open(page, {
      zdr: async (route) => {
        await engine.slow.promise
        await route.fulfill({ json: status(engine.enabled), headers: CORS })
      },
    })
    await openHelp(page)
    await help(page).getByRole("button", { name: "Where is the code editor?" }).click()
    engine.slow.resolve()
    await expect(help(page).getByRole("alert")).toContainText("off while zero data retention is on")
    expect(asked).toHaveLength(0)
    // The question is back in the box, and not in the conversation that goes with the next one.
    await expect(field(page)).toHaveValue("Where is the code editor?")
    await expect(help(page).getByRole("log")).not.toContainText("code editor")
    await field(page).fill("Where is Settings?")
    engine.enabled = false
    await page.keyboard.press("Enter")
    await expect(help(page).getByRole("log")).toContainText("Answer 1")
    expect(asked.map((item) => item.messages.map((message) => message.content))).toEqual([["Where is Settings?"]])
  })

  test("zero data retention turned on while a question stands in the box keeps it there", async ({ page }) => {
    const engine = { enabled: false }
    const asked = await noteQuestions(page)
    await open(page, { zdr: (route) => route.fulfill({ json: status(engine.enabled), headers: CORS }) })
    await openHelp(page)
    await page.keyboard.type("Where is Settings?")
    await page.keyboard.press("Enter")
    await expect(help(page).getByRole("log")).toContainText("Answer 1")
    await page.keyboard.type("And the terminal?")
    engine.enabled = true
    await page.keyboard.press("Enter")
    await expect(help(page).getByRole("alert")).toContainText("off while zero data retention is on")
    await expect(field(page)).toHaveValue("And the terminal?")
    await expect(help(page).getByRole("log")).toContainText("Answer 1")
    expect(asked).toHaveLength(1)
  })

  test("nothing is sent when the engine does not say whether zero data retention is on", async ({ page }) => {
    const engine = { fails: true }
    const asked = await noteQuestions(page)
    await open(page, {
      zdr: (route) =>
        engine.fails
          ? route.fulfill({ status: 500, json: { name: "UnknownError", data: {} }, headers: CORS })
          : route.fulfill({ json: status(false), headers: CORS }),
    })
    await openHelp(page)
    await page.keyboard.type("Where is Settings?")
    await page.keyboard.press("Enter")
    const alert = help(page).getByRole("alert")
    await expect(alert).toContainText(
      "Your question was not sent. Vector could not check whether zero data retention is on",
    )
    await expect(field(page)).toHaveValue("Where is Settings?")
    expect(asked).toHaveLength(0)
    engine.fails = false
    await page.keyboard.press("Enter")
    await expect(help(page).getByRole("log")).toContainText("Answer 1")
    await expect(alert).toHaveCount(0)
    expect(asked).toHaveLength(1)
  })

  test("today's panel holds a question too while zero data retention is on or not known", async ({ page }) => {
    const engine = { says: "nothing" as "nothing" | "on" | "off" }
    const asked = await noteQuestions(page)
    await open(page, {
      on: false,
      zdr: (route) =>
        engine.says === "nothing"
          ? route.fulfill({ status: 500, json: { name: "UnknownError", data: {} }, headers: CORS })
          : route.fulfill({ json: status(engine.says === "on"), headers: CORS }),
    })
    await page.getByRole("button", { name: "Help", exact: true }).click()
    await page.getByRole("dialog", { name: "Vector help" }).getByRole("button", { name: "Diagnostics" }).click()
    const panel = page.getByRole("complementary", { name: "Vector Help AI Assistant" })
    const box = panel.getByRole("textbox")
    await box.fill("Where is Settings?")
    await box.press("Enter")
    await expect(panel).toContainText(
      "Vector can't tell whether zero data retention is on. The help assistant stays off until it can",
    )
    await expect(box).toHaveValue("Where is Settings?")
    expect(asked).toHaveLength(0)
    engine.says = "on"
    await box.press("Enter")
    await expect(panel).toContainText("off while zero data retention is on, because")
    await expect(box).toHaveValue("Where is Settings?")
    expect(asked).toHaveLength(0)
    // The one that is sent takes along none that was held.
    engine.says = "off"
    await box.fill("And the terminal?")
    await box.press("Enter")
    await expect(panel).toContainText("Answer 1")
    expect(asked.map((item) => item.messages.map((message) => message.content))).toEqual([["And the terminal?"]])
  })

  // The flags say whether the engine has zero data retention at all; the app reads them for itself as it starts, so they
  // change here once it runs.
  const FLAGS_URL = /\/experimental\/capabilities(?:\?|$)/
  const flagsAnswer = (page: Page, answer: Parameters<Route["fulfill"]>[0] | "none") =>
    page.route(FLAGS_URL, (route) =>
      answer === "none" ? route.abort() : route.fulfill({ contentType: "application/json", headers: CORS, ...answer }),
    )
  const enter = async (page: Page) => {
    const read = page.waitForRequest(FLAGS_URL)
    await page.keyboard.press("Enter")
    await read
  }

  test("nothing is sent when the engine's answer does not say what it has", async ({ page }) => {
    const asked = await noteQuestions(page)
    await open(page)
    await openHelp(page)
    await page.keyboard.type("Where is Settings?")
    const alert = help(page).getByRole("alert")
    for (const answer of [
      { status: 200, body: "" },
      { status: 204 },
      { json: {} },
      { json: null },
      { json: ["zeroDataRetention"] },
      { json: "ok" },
      { json: { zeroDataRetention: "no" } },
      { json: { workflows: true, zeroDataRetention: "true" } },
      { status: 200, contentType: "text/html", body: "<!doctype html><title>Vector</title>" },
      { status: 404, json: { error: "Not found" } },
      { status: 500, json: { zeroDataRetention: false } },
      "none" as const,
    ]) {
      await flagsAnswer(page, answer)
      await enter(page)
      await expect(alert, JSON.stringify(answer)).toContainText("Your question was not sent.")
      await expect(field(page)).toHaveValue("Where is Settings?")
      expect(asked, JSON.stringify(answer)).toHaveLength(0)
    }
    // Its flags without it: an engine from before zero data retention.
    await flagsAnswer(page, { json: { backgroundSubagents: false, workflows: true } })
    await enter(page)
    await expect(help(page).getByRole("log")).toContainText("Answer 1")
    expect(asked).toHaveLength(1)
  })

  test.describe("two servers, the other one with zero data retention on", () => {
    // The app's own server is at the other of the two addresses.
    const loopback = { url: "http://localhost:4096", name: "Build server" }
    const retention = /\/zdr(?:\?|$)/
    const start = async (page: Page, other = loopback) => {
      const isOther = (url: string) => url.startsWith(other.url)
      const engine = { gate: Promise.resolve(), on: true }
      const asked = await noteQuestions(page)
      await open(page, {
        other,
        zdr: async (route) => {
          const on = engine.on && isOther(route.request().url())
          if (!isOther(route.request().url())) await engine.gate
          await route.fulfill({ json: status(on), headers: CORS })
        },
      })
      const own = page.url()
      const go = async () => {
        await page
          .locator('[data-vxs-part="tree-host"]')
          .filter({ hasText: other.name })
          .locator('[data-component="vxs-tree-row"]')
          .filter({ hasText: "Recheck keyboard" })
          .first()
          .click()
        await expect(page).not.toHaveURL(own)
      }
      const back = async () => {
        await page.goBack()
        await expect(page).toHaveURL(own)
      }
      const send = async (question: string) => {
        await field(page).fill(question)
        await field(page).press("Enter")
      }
      return { asked, engine, go, back, send }
    }
    const held = (page: Page) =>
      expect(help(page).getByRole("alert")).toContainText("off while zero data retention is on")

    test("its session on screen has its say, also when it comes up during the question", async ({ page }) => {
      const { asked, engine, go, back, send } = await start(page)
      await go()
      await openHelp(page)
      await send("Where is Settings?")
      await held(page)

      // The app's own server says off, but the other one's session is there before it has said so.
      await back()
      await field(page).fill("")
      const gate = Promise.withResolvers<void>()
      engine.gate = gate.promise
      const read = page.waitForRequest(
        (request) => retention.test(request.url()) && !request.url().startsWith(loopback.url),
      )
      await send("Where is the terminal?")
      await read
      await expect(help(page).getByRole("alert")).toHaveCount(0)
      await go()
      gate.resolve()
      await held(page)
      await expect(field(page)).toHaveValue("Where is the terminal?")
      expect(asked).toHaveLength(0)

      await back()
      await field(page).fill("")
      await send("Where is Settings?")
      await expect(help(page).getByRole("log")).toContainText("Answer 1")
      expect(asked).toHaveLength(1)
    })

    test("a page that covers its session holds the question too", async ({ page }) => {
      const { asked, go, send } = await start(page)
      await go()
      await openHelp(page)
      await send("Where is Settings?")
      await held(page)
      await page.keyboard.press("Escape")
      await verbs(page)
        .getByRole("button", { name: /^Artifacts/ })
        .click()
      await expect(page).toHaveURL(/\/place\/artifacts/)
      await openHelp(page)
      await expect(field(page)).toHaveValue("Where is Settings?")
      await field(page).press("Enter")
      await held(page)
      await field(page).fill("")
      await send("A new question over Artifacts")
      await held(page)
      expect(asked).toHaveLength(0)
    })

    test("what was written beside its session is not sent from another one", async ({ page }) => {
      const { asked, go, back, send } = await start(page)
      await go()
      await openHelp(page)
      await field(page).fill("Where is Settings?")
      await back()
      await field(page).press("Enter")
      await expect(help(page).getByRole("alert")).toContainText("Empty the box to ask something else here.")
      await expect(field(page)).toHaveValue("Where is Settings?")
      expect(asked).toHaveLength(0)
      // A suggestion has nothing of that session, and goes out beside the text.
      await help(page).getByRole("button", { name: "Where is the code editor?" }).click()
      await expect(help(page).getByRole("log")).toContainText("Answer 1")
      await expect(field(page)).toHaveValue("Where is Settings?")
      await field(page).press("Enter")
      await expect(help(page).getByRole("alert")).toContainText("Empty the box to ask something else here.")
      expect(asked).toHaveLength(1)
      await field(page).fill("")
      await send("Where is the terminal?")
      await expect(help(page).getByRole("log")).toContainText("Answer 2")
      expect(asked).toHaveLength(2)
    })

    test("typing during the check does not free what was written beside its session", async ({ page }) => {
      const { asked, engine, go, back } = await start(page)
      await go()
      await openHelp(page)
      await field(page).fill("Where is Settings?")
      await back()
      const gate = Promise.withResolvers<void>()
      engine.gate = gate.promise
      const read = page.waitForRequest((request) => retention.test(request.url()))
      await field(page).press("Enter")
      await read
      await field(page).pressSequentially("x")
      await field(page).press("Backspace")
      await expect(field(page)).toHaveValue("")
      gate.resolve()
      const elsewhere = help(page).getByRole("alert").filter({ hasText: "Empty the box to ask something else here." })
      await expect(elsewhere).toBeVisible()
      const again = page.waitForResponse((response) => retention.test(response.url()))
      await field(page).press("Enter")
      await again
      await expect(help(page).getByRole("log")).not.toContainText("Thinking…")
      await expect(elsewhere).toBeVisible()
      expect(asked).toHaveLength(0)
    })

    test("its session counts no more once its server is removed", async ({ page }) => {
      // Only a remote server can be left from the sidebar. The fake engine answers for any name on this port.
      const remote = { url: "https://build-server.test:4096", name: "Build server" }
      const { asked, engine, go, send } = await start(page, remote)
      engine.on = false
      await go()
      // A place with the sidebar beside it, which holds the server's own menu.
      await verbs(page)
        .getByRole("button", { name: /^Artifacts/ })
        .click()
      await expect(page).toHaveURL(/\/place\/artifacts/)
      const host = page.locator('[data-vxs-part="tree-host"]').filter({ hasText: remote.name })
      await host.locator('[data-vxs-part="tree-host-head"]').hover()
      await host.locator('[data-component="vxs-tree-view"]').click()
      await page.getByRole("menuitem", { name: "Disconnect" }).click()
      const servers = page.getByRole("dialog")
      const options = servers.locator('[data-slot="list-item"]').filter({ hasText: remote.name }).getByRole("button")
      await options.click()
      await page.getByRole("menuitem", { name: "Delete" }).click()
      await expect(host).toHaveCount(0)
      await page.keyboard.press("Escape")
      await expect(servers).toHaveCount(0)
      await expect(page).toHaveURL(/\/place\/artifacts/)
      await openHelp(page)
      await send("Where is Settings?")
      await expect(help(page).getByRole("log")).toContainText("Answer 1")
      expect(asked).toHaveLength(1)
    })
  })

  test("a suggestion leaves a held question in the box", async ({ page }) => {
    const engine = { enabled: true }
    const asked = await noteQuestions(page)
    await open(page, { zdr: (route) => route.fulfill({ json: status(engine.enabled), headers: CORS }) })
    await openHelp(page)
    await page.keyboard.type("My own question")
    await page.keyboard.press("Enter")
    await expect(help(page).getByRole("alert")).toContainText("off while zero data retention is on")
    const suggestion = help(page).getByRole("button", { name: "Where is the code editor?" })
    await suggestion.click()
    await expect(help(page).getByRole("alert")).toContainText("off while zero data retention is on")
    await expect(field(page)).toHaveValue("My own question")
    engine.enabled = false
    await suggestion.click()
    await expect(help(page).getByRole("log")).toContainText("Answer 1")
    await expect(field(page)).toHaveValue("My own question")
    expect(asked.map((item) => item.messages.map((message) => message.content))).toEqual([
      ["Where is the code editor?"],
    ])
  })

  test("Escape on a half-written word of an input method closes nothing", async ({ page }) => {
    await open(page)
    const changes = page.locator('[data-vxs-tool="changes"]')
    await changes.click()
    await expect(changes).toHaveAttribute("aria-pressed", "true")
    await openHelp(page)
    const session = await page.context().newCDPSession(page)
    await session.send("Input.imeSetComposition", { text: "にほ", selectionStart: 2, selectionEnd: 2 })
    await expect(field(page)).toHaveValue("にほ")
    await page.keyboard.press("Escape")
    await wait(page)
    await expect(help(page)).toBeVisible()
    await expect(changes).toHaveAttribute("aria-pressed", "true")
  })

  test("Escape on a line of the drawer closes it, and the run in Vector's browser goes on", async ({ page }) => {
    const stopped: string[] = []
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/abort")) stopped.push(request.url())
    })
    await open(page, { driving: true })
    await page.locator('[data-vxs-tool="panels"]').click()
    await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Browser" }).click()
    const browser = page.locator("#review-panel [data-vxs-browser]")
    await expect(browser).toHaveAttribute("data-phase", "driving")
    await openHelp(page)
    await help(page).getByRole("tab", { name: "Documentation" }).click()
    await help(page)
      .getByRole("button", { name: /^Terminal/ })
      .focus()
    await page.keyboard.press("Escape")
    await expect(help(page)).toHaveCount(0)
    await wait(page)
    await expect(browser).toHaveAttribute("data-phase", "driving")
    expect(stopped).toHaveLength(0)
  })

  test("a permission question leaves the focus in the drawer, on a line and in the box", async ({ page }) => {
    const events: unknown[] = []
    await open(page, { events })
    const ask = (id: string) =>
      events.push({
        directory: "/Users/you/vector",
        payload: {
          type: "permission.asked",
          properties: { id, sessionID: WARN_ID, permission: "bash", patterns: [id], always: [], metadata: {} },
        },
      })
    const dock = page.locator('[data-vxs-composer="permission"]')
    await openHelp(page)
    await help(page).getByRole("tab", { name: "Documentation" }).click()
    const line = help(page).getByRole("button", { name: /^Terminal/ })
    await line.focus()
    ask("per_line")
    await expect(dock).toBeVisible()
    await wait(page)
    await expect(line).toBeFocused()

    events.push({
      directory: "/Users/you/vector",
      payload: { type: "permission.replied", properties: { sessionID: WARN_ID, requestID: "per_line", reply: "once" } },
    })
    await expect(dock).toHaveCount(0)
    await help(page).getByRole("tab", { name: "Assistant" }).click()
    await field(page).focus()
    ask("per_box")
    await expect(dock).toBeVisible()
    await wait(page)
    await expect(field(page)).toBeFocused()
  })

  test("Escape still works beside it: in the Changes panel and in a full view", async ({ page }) => {
    await open(page)
    const changes = page.locator('[data-vxs-tool="changes"]')
    await changes.click()
    await expect(changes).toHaveAttribute("aria-pressed", "true")
    await openHelp(page)
    // Inside the drawer it closes the drawer alone.
    await page.keyboard.press("Escape")
    await expect(help(page)).toHaveCount(0)
    await expect(changes).toHaveAttribute("aria-pressed", "true")
    await openHelp(page)
    await prompt(page).click({ position: { x: 20, y: 8 } })
    await page.keyboard.press("Escape")
    await expect(changes).toHaveAttribute("aria-pressed", "false")
    await expect(help(page)).toBeVisible()

    // Settings has the whole window, without the sidebar and its Help: any other full view has both.
    await verbs(page)
      .getByRole("button", { name: /^Artifacts/ })
      .click()
    await expect(page).toHaveURL(/\/place\/artifacts/)
    await openHelp(page)
    await page.keyboard.press("Escape")
    await expect(help(page)).toHaveCount(0)
    await expect(page).toHaveURL(/\/place\/artifacts/)
    await openHelp(page)
    await page.locator('[data-vxs-place="artifacts"]').click({ position: { x: 40, y: 20 } })
    await page.keyboard.press("Escape")
    await expect(page).not.toHaveURL(/\/place\/artifacts/)
  })

  test("the conversation stays where it was while the documentation shows", async ({ page }) => {
    await page.route("**/api/help/chat", (route) =>
      route.fulfill({ json: { reply: Array.from({ length: 60 }, (_, line) => `Line ${line}`).join("\n") } }),
    )
    await open(page)
    await openHelp(page)
    await page.keyboard.type("Where is Settings?")
    await page.keyboard.press("Enter")
    await expect(help(page).getByRole("log")).toContainText("Line 59")
    const scroll = help(page).getByRole("tabpanel").locator('[data-part="scroll"]')
    const top = () => scroll.evaluate((node) => Math.round(node.scrollTop))
    const bottom = await scroll.evaluate((node) => node.scrollHeight - node.clientHeight)
    expect(bottom).toBeGreaterThan(300)
    await expect.poll(top).toBe(bottom)
    await scroll.evaluate((node) => node.scrollTo({ top: 240 }))
    await expect.poll(top).toBe(240)
    await help(page).getByRole("tab", { name: "Documentation" }).click()
    await expect(help(page).getByRole("button", { name: /^New session/ })).toBeVisible()
    await help(page).getByRole("tab", { name: "Assistant" }).click()
    await expect(help(page).getByRole("log")).toContainText("Line 59")
    await expect.poll(top).toBe(240)
  })

  test("says that questions leave this computer", async ({ page }) => {
    await open(page)
    await openHelp(page)
    await expect(help(page)).toContainText("Sent to Vector’s servers.")
  })

  test("says why a question has no answer", async ({ page }) => {
    await page.route("**/api/help/chat", (route) =>
      route.fulfill({ status: 503, json: { error: { message: "The assistant is resting." } } }),
    )
    await open(page)
    await openHelp(page)
    await page.keyboard.type("Where is Settings?")
    await page.keyboard.press("Enter")
    await expect(help(page).getByRole("alert")).toHaveText("The assistant is resting.")
    await expect(help(page).getByRole("log")).toContainText("Where is Settings?")
  })

  test("the documentation opens by keyboard, one entry at a time, and links to the site", async ({ page }) => {
    // Notes the address in place of opening it: no test reaches a real site.
    await open(page, {
      before: (target) =>
        target.addInitScript(() => {
          const opened: string[] = []
          Object.assign(window, { opened, open: (url: string) => void opened.push(url) })
        }),
    })
    await openHelp(page)
    await help(page).getByRole("tab", { name: "Assistant" }).focus()
    await page.keyboard.press("ArrowRight")
    await expect(help(page).getByRole("tab", { name: "Documentation" })).toHaveAttribute("aria-selected", "true")
    const entry = (name: RegExp) => help(page).getByRole("button", { name })
    await entry(/^New session/).focus()
    await page.keyboard.press("Enter")
    await expect(entry(/^New session/)).toHaveAttribute("aria-expanded", "true")
    await expect(help(page)).toContainText("Sidebar › New session, or ⌘N")
    await entry(/^Terminal/).click()
    await expect(entry(/^Terminal/)).toHaveAttribute("aria-expanded", "true")
    await expect(entry(/^New session/)).toHaveAttribute("aria-expanded", "false")
    await entry(/^Terminal/).click()
    await expect(entry(/^Terminal/)).toHaveAttribute("aria-expanded", "false")
    await expect(help(page).getByRole("button", { name: /Deploy|Vector Cloud/ })).toHaveCount(0)
    await entry(/^Push to GitHub/).click()
    await expect(help(page)).toContainText("Session … › Push to GitHub…")
    await entry(/^Scheduled runs/).click()
    await expect(help(page)).toContainText("Sidebar › Automations")
    await help(page).getByRole("button", { name: "Open the docs site" }).click()
    expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([
      "https://vectordev.ai/docs",
    ])
  })

  test("Withdraw takes the free-model acceptance back", async ({ page }) => {
    await open(page)
    const sent: unknown[] = []
    await page.route(/\/provider\/free-models\/consent(?:\?|$)/, (route) => {
      if (route.request().method() === "GET") return route.fallback()
      if (route.request().method() !== "OPTIONS") sent.push(route.request().postDataJSON())
      return route.fallback()
    })
    await openHelp(page)
    const card = help(page).getByRole("region", { name: "Free models inside of Vector" })
    await expect(card).toContainText("Training notice accepted")
    await card.getByRole("button", { name: "Withdraw" }).focus()
    await page.keyboard.press("Enter")
    await expect(card).toContainText("Vector asks again before a model that may train gets your prompts.")
    await expect(card.getByRole("button", { name: "Withdraw" })).toHaveCount(0)
    expect(sent).toEqual([{ training: false }])
    expect(await inside(help(page))).toBe(true)
  })
})

test.describe("Send feedback", () => {
  test("sends the text alone, says so, and gives the focus back", async ({ page }) => {
    const reports: unknown[] = []
    await page.route("**/api/support/bug-report", (route) => {
      reports.push(route.request().postDataJSON())
      return route.fulfill({ json: { delivered: true } })
    })
    await open(page)
    await fromHelp(page, "Send feedback")
    const field = feedback(page).getByRole("textbox", { name: "Bug report" })
    const send = feedback(page).getByRole("button", { name: "Send report" })
    await expect(field).toBeFocused()
    await expect(feedback(page)).toHaveAccessibleName("Report a bug")
    // This build adds nothing and keeps no number, so it does not say that it does.
    await expect(feedback(page)).not.toContainText(/version|Settings › Account/)
    await expect(send).toBeDisabled()
    await page.keyboard.type("  The list jumps.  ")
    await press(page, "Tab", 2)
    await expect(send).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(feedback(page)).toContainText("Thanks — report sent")
    expect(reports).toEqual([{ message: "The list jumps." }])
    await expect(feedback(page).getByRole("button", { name: "Done" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(feedback(page)).toHaveCount(0)
    await expect(helpButton(page)).toBeFocused()
    expect(reports).toHaveLength(1)
  })

  test("Cancel and Close give the focus back to Help, by mouse and by keyboard", async ({ page }) => {
    await open(page)
    for (const name of ["Cancel", "Close Report a bug"]) {
      await fromHelp(page, "Send feedback")
      await feedback(page).getByRole("button", { name, exact: true }).click()
      await expect(feedback(page)).toHaveCount(0)
      await expect(helpButton(page)).toBeFocused()
      await fromHelp(page, "Send feedback")
      await feedback(page).getByRole("button", { name, exact: true }).press("Enter")
      await expect(feedback(page)).toHaveCount(0)
      await expect(helpButton(page)).toBeFocused()
    }
  })

  test("keeps the text when the report could not go, and waits for the answer", async ({ page }) => {
    const gate = Promise.withResolvers<void>()
    const reports: unknown[] = []
    await page.route("**/api/support/bug-report", async (route) => {
      reports.push(route.request().postDataJSON())
      if (reports.length > 1) return route.fulfill({ json: { delivered: true } })
      await gate.promise
      return route.fulfill({ status: 503, json: { error: { message: "Support is away." } } })
    })
    await open(page)
    await fromHelp(page, "Send feedback")
    const field = feedback(page).getByRole("textbox", { name: "Bug report" })
    await field.fill("It broke")
    await feedback(page).getByRole("button", { name: "Send report" }).click()
    await expect(feedback(page).getByRole("button", { name: "Sending…" })).toBeDisabled()
    // What is typed meanwhile goes nowhere, least of all to the agent behind the dialog.
    const agent: string[] = []
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/session\/[^/]+\/(?:prompt|message|command)/.test(request.url()))
        agent.push(request.url())
    })
    expect(await inside(feedback(page))).toBe(true)
    await page.keyboard.type("hello")
    await page.keyboard.press("Enter")
    await page.keyboard.press("Escape")
    await expect(feedback(page)).toBeVisible()
    expect(await inside(feedback(page))).toBe(true)
    await expect(prompt(page)).toHaveText("")
    expect(agent).toEqual([])
    gate.resolve()
    await expect(feedback(page).getByRole("alert")).toHaveText("Support is away.")
    await expect(field).toHaveValue("It broke")
    await expect(field).toBeFocused()
    await feedback(page).getByRole("button", { name: "Send report" }).click()
    await expect(feedback(page)).toContainText("Thanks — report sent")
    expect(reports).toEqual([{ message: "It broke" }, { message: "It broke" }])
  })

  test("the desktop app sends it its own way and says what it adds", async ({ page }) => {
    const web: string[] = []
    await page.route("**/api/support/bug-report", (route) => {
      web.push(route.request().url())
      return route.abort()
    })
    await open(page, {
      before: (target) =>
        target.addInitScript(() => {
          const reports: unknown[] = []
          const reportBug = async (input: unknown) => {
            reports.push(input)
            return { delivered: true, tracked: true }
          }
          Object.assign(window, { reports, api: { reportBug } })
        }),
    })
    await fromHelp(page, "Send feedback")
    await expect(feedback(page)).toContainText(
      "Vector adds its version, channel, system, processor type and, if signed in, your account.",
    )
    await expect(feedback(page)).toContainText("Settings › Account shows what becomes of your report.")
    await feedback(page).getByRole("textbox", { name: "Bug report" }).fill("From the desktop")
    await feedback(page).getByRole("button", { name: "Send report" }).click()
    await expect(feedback(page)).toContainText("Settings › Account shows what becomes of it.")
    expect(await page.evaluate(() => (window as unknown as { reports: unknown[] }).reports)).toEqual([
      { message: "From the desktop" },
    ])
    expect(web).toEqual([])
  })

  test("Cancel, Close, Escape and the dimmed window send nothing and keep the text until it is sent", async ({
    page,
  }) => {
    const reports: unknown[] = []
    await page.route("**/api/support/bug-report", (route) => {
      reports.push(route.request().postDataJSON())
      return route.fulfill({ json: { delivered: true } })
    })
    await open(page)
    const field = feedback(page).getByRole("textbox", { name: "Bug report" })
    await fromHelp(page, "Send feedback")
    await expect(field).toHaveValue("")
    await page.keyboard.type("The list jumps")
    for (const leave of [
      () => feedback(page).getByRole("button", { name: "Cancel" }).click(),
      () => feedback(page).getByRole("button", { name: "Close Report a bug" }).click(),
      () => page.keyboard.press("Escape"),
      async () => {
        // The dialog minds a press beside it from the turn after it opened: one that opened it is not to close it.
        await page.evaluate(() => new Promise((done) => setTimeout(done)))
        await page.mouse.click(20, 450)
      },
    ]) {
      await leave()
      await expect(feedback(page)).toHaveCount(0)
      await expect(helpButton(page)).toBeFocused()
      await fromHelp(page, "Send feedback")
      await expect(field).toHaveValue("The list jumps")
      await expect(field).toBeFocused()
    }
    expect(reports).toEqual([])
    await page.keyboard.type(" on start.")
    await feedback(page).getByRole("button", { name: "Send report" }).click()
    await expect(feedback(page)).toContainText("Thanks — report sent")
    await page.keyboard.press("Enter")
    await expect(feedback(page)).toHaveCount(0)
    expect(reports).toEqual([{ message: "The list jumps on start." }])
    await fromHelp(page, "Send feedback")
    await expect(field).toHaveValue("")
  })
})

test.describe("release notes", () => {
  const seenVersion = (page: Page) =>
    page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").version, NOTES_KEY)

  test("open after an update, page by mouse and arrows, and show once", async ({ page }) => {
    await open(page, { notes: NOTES })
    const dialog = notes(page)
    await expect(dialog).toHaveAccessibleName(NOTES[0]!.title)
    await expect(dialog.getByRole("button", { name: "Next" })).toBeFocused()
    await expect(dialog.getByRole("img", { name: "Release preview: the new sidebar" })).toBeVisible()
    await expect(dialog).toContainText("1 / 3")
    await expect(dialog.getByRole("button", { name: "Back" })).toHaveCount(0)
    await page.keyboard.press("Enter")
    await expect(dialog).toContainText(NOTES[1]!.title)
    await expect(dialog.getByRole("img", { name: "Release preview: the More menu" })).toBeVisible()
    await page.keyboard.press("ArrowRight")
    await expect(dialog).toContainText("3 / 3")
    await expect(dialog.getByRole("img", { name: "Release preview: the Codium ring" })).toBeVisible()
    await page.keyboard.press("ArrowRight")
    await expect(dialog).toContainText("3 / 3")
    await page.keyboard.press("ArrowLeft")
    await dialog.getByRole("button", { name: "Back" }).click()
    await expect(dialog).toContainText("1 / 3")
    await expect(dialog.getByRole("button", { name: "Next" })).toBeFocused()
    await press(page, "Enter", 2)
    await dialog.getByRole("button", { name: "Get started" }).click()
    await expect(dialog).toHaveCount(0)
    await reload(page)
    await wait(page)
    await expect(dialog).toHaveCount(0)
  })

  test("wait for a report half written", async ({ page }) => {
    const gate = Promise.withResolvers<void>()
    await open(page, { notes: NOTES, answer: gate.promise })
    await fromHelp(page, "Send feedback")
    await feedback(page).getByRole("textbox", { name: "Bug report" }).fill("Half a report")
    const answered = page.waitForResponse("https://vectordev.ai/changelog.json")
    gate.resolve()
    await answered
    await wait(page)
    await expect(notes(page)).toHaveCount(0)
    // Not shown yet, so not read: a window closed now has them again the next time.
    expect(await seenVersion(page)).toBe("0.0.1")
    await expect(feedback(page).getByRole("textbox", { name: "Bug report" })).toHaveValue("Half a report")
    // Nothing is drawn over the report, so it stays on its own layer.
    await expect(page.locator('[data-vxs="dialog-frame"]')).toHaveCSS("z-index", "200")
    await feedback(page).getByRole("button", { name: "Cancel" }).click()
    await expect(notes(page)).toBeVisible()
    await expect(notes(page).getByRole("button", { name: "Next" })).toBeFocused()
    await expect.poll(() => seenVersion(page)).not.toBe("0.0.1")
  })

  test("wait for the tour, which goes on", async ({ page }) => {
    const gate = Promise.withResolvers<void>()
    await open(page, { notes: NOTES, answer: gate.promise })
    await fromHelp(page, "Take the tour")
    await expect(tour(page)).toBeVisible()
    const answered = page.waitForResponse("https://vectordev.ai/changelog.json")
    gate.resolve()
    await answered
    await wait(page)
    await expect(tour(page)).toBeVisible()
    await expect(notes(page)).toHaveCount(0)
    await tour(page).getByRole("button", { name: "Skip" }).click()
    await expect(notes(page)).toBeVisible()
  })

  test("a long word stays inside", async ({ page }) => {
    const word = "x".repeat(200)
    await open(page, { notes: [{ title: word, description: `See ${word}.` }] })
    await expect(notes(page)).toContainText(word)
    expect(
      await notes(page)
        .locator('[data-part="text"]')
        .evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBe(0)
  })

  test("Don’t show these in the future is kept", async ({ page }) => {
    await open(page, { notes: NOTES })
    await notes(page).getByRole("button", { name: "Don’t show these in the future" }).click()
    await expect(notes(page)).toHaveCount(0)
    await expect
      .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("settings.v3") ?? "{}").general?.releaseNotes))
      .toBe(false)
  })

  test("Close and Escape leave them, and a note’s own picture fills the band", async ({ page }) => {
    const picture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>')}`
    await open(page, {
      notes: [{ title: "Faster start", description: "Vector opens sooner.", media: { type: "image", src: picture } }],
    })
    await expect(notes(page).getByRole("img", { name: "Faster start" })).toBeVisible()
    await expect(notes(page)).not.toContainText("1 / 1")
    await page.keyboard.press("Escape")
    await expect(notes(page)).toHaveCount(0)
  })
})

test.describe("restart to update", () => {
  /** A web build has no updater. The app's platform object inherits this one, which installs nothing and counts. */
  const updater = (page: Page) =>
    page.addInitScript(() => {
      const calls = { installs: 0 }
      const state = { status: "ready", version: "2.0.1" }
      const install = async () => void calls.installs++
      Object.assign(window, { updaterCalls: calls })
      Object.defineProperty(Object.prototype, "updater", {
        value: { state: () => state, check: async () => state, install },
        writable: true,
        configurable: true,
      })
    })
  const installs = (page: Page) =>
    page.evaluate(() => (window as unknown as { updaterCalls: { installs: number } }).updaterCalls.installs)

  test("asks first while agents work; Later keeps them and the focus goes back", async ({ page }) => {
    await open(page, { agents: 3, before: updater })
    const button = page.locator("[data-vector-update]")
    await button.click()
    const dialog = page.getByRole("alertdialog", { name: "Restart to update to Vector 2.0.1?" })
    await expect(dialog).toHaveAccessibleDescription("3 agents in the workspace are still running and will stop.")
    await expect(dialog.getByRole("button", { name: "Later" })).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(dialog).toHaveCount(0)
    await expect(button).toBeFocused()
    await button.click()
    await page.keyboard.press("Escape")
    await expect(dialog).toHaveCount(0)
    await expect(button).toBeFocused()
    await button.click()
    await expect(dialog.getByRole("button", { name: "Later" })).toBeFocused()
    await press(page, "Tab")
    await expect(dialog.getByRole("button", { name: "Restart now" })).toBeFocused()
    expect(await installs(page)).toBe(0)
    await page.keyboard.press("Enter")
    await expect(dialog).toHaveCount(0)
    await expect.poll(() => installs(page)).toBe(1)
    await wait(page)
    expect(await installs(page)).toBe(1)
  })

  test("asked in Settings, its Escape and its Later leave Settings open and give the focus back", async ({ page }) => {
    await open(page, { agents: 3, before: updater })
    // The stand-in for the updater stands on every object, the page's sample as well: that one needs a state of its own.
    await page.evaluate(([key, sample]) => localStorage.setItem(key, sample), [
      SAMPLE_KEY,
      JSON.stringify({ updater: { state: { status: "ready", version: "2.0.1" }, version: "2.0.0" } }),
    ] as const)
    await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
    const place = page.locator('[data-vxs-place="settings"]')
    await place.getByRole("button", { name: "Updates & about", exact: true }).click()
    // The question stands still as it fades out, so what follows always comes in that time.
    await page.emulateMedia({ reducedMotion: "no-preference" })
    await page.addStyleTag({
      content: `html[data-shell="signature"] [data-vxs][data-closed] { animation-play-state: paused !important }`,
    })
    const button = place.getByRole("button", { name: "Restart to update" })
    const dialog = page.getByRole("dialog", { name: /^Restart to update/ })
    const gone = page.locator('[data-vxs="dialog"][data-closed]')
    const ask = async () => {
      await button.press("Enter")
      await expect.poll(() => inside(dialog)).toBe(true)
      // Closed before its first frame it would go without a fade.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
    }
    const finish = async () => {
      await page.evaluate(() => document.getAnimations().forEach((animation) => animation.finish()))
      await expect(page.locator('[data-vxs="dialog"], [data-vxs="scrim"]')).toHaveCount(0)
    }
    for (const leave of [
      () => page.keyboard.press("Escape"),
      () => dialog.getByRole("button", { name: "Later" }).press("Enter"),
      () => dialog.getByRole("button", { name: "Later" }).click(),
    ]) {
      await ask()
      await leave()
      await expect(gone).toHaveCount(1)
      await expect(button).toBeFocused()
      await expect(place).toHaveCount(1)
      await finish()
      await expect(button).toBeFocused()
    }
    // The Escape right behind the question's own is that of Settings.
    await ask()
    await page.keyboard.press("Escape")
    await expect(gone).toHaveCount(1)
    await page.keyboard.press("Escape")
    await expect(place).toHaveCount(0)
    expect(await installs(page)).toBe(0)
  })

  test("a key pressed before the dialog has the focus is the dialog's", async ({ page }) => {
    // Timers for the next turn wait while they are held, as they do behind the keys on a busy computer.
    await page.addInitScript(() => {
      const later = window.setTimeout.bind(window)
      const clear = window.clearTimeout.bind(window)
      const held = { on: false, runs: new Map<number, () => void>() }
      Object.assign(window, { heldTimers: held })
      Object.assign(window, {
        setTimeout: (run: () => void, ms?: number, ...rest: unknown[]) =>
          held.on && !ms && typeof run === "function"
            ? [...held.runs.set(-1 - held.runs.size, run).keys()].at(-1)
            : later(run, ms, ...rest),
        clearTimeout: (id?: number) => (id !== undefined && id < 0 ? void held.runs.set(id, () => {}) : clear(id)),
      })
    })
    const hold = (on: boolean) =>
      page.evaluate((on) => {
        const held = (window as unknown as { heldTimers: { on: boolean; runs: Map<number, () => void> } }).heldTimers
        held.on = on
        if (!on) held.runs.forEach((run) => run())
      }, on)
    await open(page, { agents: 3, before: updater })
    const button = page.locator("[data-vector-update]")
    const restart = update(page).getByRole("button", { name: "Restart now" })
    await hold(true)
    await button.click()
    await page.keyboard.press("Tab")
    await expect(restart).toBeFocused()
    // What was held back leaves the focus where the key put it.
    await hold(false)
    await expect(restart).toBeFocused()
    await page.keyboard.press("Enter")
    await expect.poll(() => installs(page)).toBe(1)
  })

  test("asks nothing with no agent at work: it restarts at once", async ({ page }) => {
    await open(page, { agents: 0, before: updater })
    await page.locator("[data-vector-update]").click()
    await expect.poll(() => installs(page)).toBe(1)
    await wait(page)
    await expect(update(page)).toHaveCount(0)
    expect(await installs(page)).toBe(1)
  })
})

test.describe("with the switch off", () => {
  test("a first start opens today's checklist", async ({ page }) => {
    await open(page, { on: false, route: "home", flags: {} })
    await expect(page.getByRole("button", { name: "Close getting started", exact: true })).toBeVisible()
    await expect(page.locator("[data-vxs-dialog], [data-vxs-help]")).toHaveCount(0)
  })

  test("an update opens today's notes", async ({ page }) => {
    await open(page, { on: false, notes: NOTES })
    await expect(page.getByRole("dialog")).toContainText(NOTES[0]!.title)
    await expect(page.locator("[data-vxs-dialog], [data-vxs-help]")).toHaveCount(0)
  })
})

test("a session behind the drawer keeps its title and its size", async ({ page }) => {
  await open(page)
  const chat = page.locator("[data-vector-session-conversation]")
  const width = await chat.evaluate((node) => (node as HTMLElement).offsetWidth)
  await openHelp(page)
  await expect(page.getByText(WARN_TITLE, { exact: true }).first()).toBeAttached()
  expect(await chat.evaluate((node) => (node as HTMLElement).offsetWidth)).toBe(width)
})
