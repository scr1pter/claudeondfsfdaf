// The Signature new session screen and what stands in for Home (U14): "/" leads to a new session in the last project,
// a project is picked by a pill or from the picker by keyboard, the first message starts the session, and a message
// written before there is a project waits for one. Then the first run's card, the offline notice, the branch menu, the
// terminal, a small window and a long project name.
// Run: bunx playwright test e2e/signature/new-session.spec.ts (CI only).
import { expect, test, type Page } from "@playwright/test"
import base, { installScenario } from "../tools/signature-scenarios/base"
import scenario, { HOME, LONG, type NewSessionOptions } from "../tools/signature-scenarios/new-session"
import { seedSignature } from "./flag"

type Sent = { created: string[]; prompts: { url: string; body: string }[] }

async function open(
  page: Page,
  options: NewSessionOptions = {},
  input: {
    path?: string
    size?: [number, number]
    storage?: Record<string, string>
    /** Routes that come before the scenario's own. */
    before?: () => Promise<unknown>
  } = {},
): Promise<Sent> {
  const setup = scenario(options)
  const sent: Sent = { created: [], prompts: [] }
  await page.setViewportSize({ width: input.size?.[0] ?? 1360, height: input.size?.[1] ?? 860 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await input.before?.()
  // The two requests that start a session.
  await page.route(/\/session(?:\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    const directory = new URL(route.request().url()).searchParams.get("directory") ?? setup.directory
    sent.created.push(directory)
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        id: "ses_new",
        slug: "new",
        projectID: "proj_vector",
        directory,
        title: "New session",
        version: "dev",
        time: { created: Date.now(), updated: Date.now() },
      }),
    })
  })
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, (route) => {
    sent.prompts.push({ url: route.request().url(), body: route.request().postData() ?? "" })
    return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" })
  })
  await seedSignature(page, { storage: { ...setup.storage, ...input.storage } })
  await page.goto(input.path ?? setup.paths["new-session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(editor(page)).toBeVisible()
  return sent
}

const editor = (page: Page) => page.locator('[data-vxs-part="new-dock"] [data-component="prompt-input"]')
const chip = (page: Page, name: "project" | "branch" | "model" | "effort" | "host") =>
  page.locator(`[data-vxs-part="new-dock"] [data-component="vxs-chip"][data-chip="${name}"]`)
const pills = (page: Page) => page.locator('[data-vxs-part="new-recents"] [data-component="vxs-new-pill"]')
const picker = (page: Page) => page.getByRole("dialog", { name: "Choose a repository" })
// Which of the two toasts shows depends on the route the app was opened at.
const toast = (page: Page) => page.locator('[data-component="toast"], [data-component="toast-v2"]')
const drafts = (page: Page) =>
  page.evaluate(
    () =>
      Object.entries(localStorage)
        .filter(([key]) => /:tabs$/.test(key))
        .flatMap(([, value]) => value.match(/"type":"draft"/g) ?? []).length,
  )
const card = (page: Page) => page.getByRole("region", { name: "Get set up" })
const step = (page: Page, number: 1 | 2 | 3) =>
  card(page)
    .getByRole("listitem")
    .nth(number - 1)

test("Home leads to a new session in the last project, with the caret in the composer", async ({ page }) => {
  await open(page, {}, { path: "/" })
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What should we build?")
  await expect(editor(page)).toBeFocused()
  await expect(chip(page, "project")).toHaveText("vector")
  await expect(chip(page, "branch")).toHaveText("main")
  await expect(pills(page)).toHaveText([
    "vector",
    "vector-codium",
    "vector-hands",
    "vectordev.ai",
    "Open a folder…",
    "Clone from GitHub…",
  ])
  await expect(pills(page).nth(0)).toHaveAttribute("aria-pressed", "true")
  await expect(card(page)).toHaveCount(0)

  // Home again finds the same draft with its words: there is one, however often the projects were read meanwhile.
  const draft = page.url()
  expect(await drafts(page)).toBe(1)
  await page.keyboard.type("Half a thought")
  await page.evaluate(() => history.pushState(null, "", "/"))
  await page.evaluate(() => window.dispatchEvent(new PopStateEvent("popstate")))
  await expect(page).toHaveURL(draft)
  await expect(editor(page)).toHaveText("Half a thought")
  expect(await drafts(page)).toBe(1)
})

test("Back and Forward pass over Home and over a draft that became a session", async ({ page }) => {
  const back = page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Back" })
  const forward = page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Forward" })
  await open(page, {}, { path: "/" })
  await expect(back).toBeDisabled()
  await page.locator("[data-vxs-sidebar]").getByText("Release 1.99.114 checklist").click()
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(0)
  const first = page.url()
  await page.keyboard.press("Meta+[")
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type("Warn when a finding has no evidence")
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/ses_new/)
  // The sent draft was the first page, so nothing is behind its session.
  await expect(back).toBeDisabled()
  await page.locator("[data-vxs-sidebar]").getByText("Release 1.99.114 checklist").click()
  await expect(page).toHaveURL(first)
  await back.click()
  await expect(page).toHaveURL(/ses_new/)
  await expect(back).toBeDisabled()
  await forward.click()
  await expect(page).toHaveURL(first)
  await expect(forward).toBeDisabled()
})

test("a pill picks the project: the words stay, the pills keep their order and the caret is back", async ({ page }) => {
  await open(page)
  await page.keyboard.type("Rename the sync helpers")
  await pills(page).filter({ hasText: "vector-codium" }).click()
  await expect(chip(page, "project")).toHaveText("vector-codium")
  await expect(chip(page, "branch")).toHaveText("codium")
  await expect(editor(page)).toHaveText("Rename the sync helpers")
  await expect(editor(page)).toBeFocused()
  await expect(pills(page).nth(1)).toHaveAttribute("aria-pressed", "true")
  await expect(pills(page).nth(0)).toHaveAttribute("aria-pressed", "false")
  await expect(pills(page).nth(0)).toHaveText("vector")
})

test("the project picker works from the keyboard: search, arrow keys, Enter, Escape", async ({ page }) => {
  await open(page)
  await chip(page, "project").focus()
  await page.keyboard.press("Enter")
  const search = picker(page).getByRole("searchbox")
  await expect(search).toBeFocused()
  await expect(picker(page).getByText("~/vector-hands")).toBeVisible()
  await page.keyboard.press("ArrowDown")
  await expect(picker(page).getByRole("button", { name: /^vector ~/ })).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(search).toBeFocused()
  await page.keyboard.type("hands")
  await expect(picker(page).locator('[data-slot="row"]')).toHaveCount(1)
  await page.keyboard.press("Enter")
  await expect(picker(page)).toHaveCount(0)
  await expect(chip(page, "project")).toHaveText("vector-hands")

  await chip(page, "project").focus()
  await page.keyboard.press("Enter")
  await expect(picker(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(picker(page)).toHaveCount(0)
  await expect(chip(page, "project")).toBeFocused()
})

test("Enter sends the first message and the draft becomes the session", async ({ page }) => {
  const sent = await open(page)
  await page.keyboard.press("Enter")
  await page.keyboard.type("Warn when a finding has no evidence")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.prompts.length).toBe(1)
  expect(sent.created).toEqual([`${HOME}/vector`])
  expect(sent.prompts[0]!.body).toContain("Warn when a finding has no evidence")
  expect(sent.prompts[0]!.body).toContain('"variant":"medium"')
  await expect(page).toHaveURL(/ses_new/)
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(0)
})

test("a message written before there is a project waits in the picker and goes out once one is chosen", async ({
  page,
}) => {
  const sent = await open(page, { home: true })
  await expect(chip(page, "project")).toHaveText("Choose a repository")
  await expect(chip(page, "branch")).toHaveCount(0)
  await page.keyboard.type("Explain the release script")
  await page.keyboard.press("Enter")
  await expect(picker(page)).toBeVisible()
  // Put away, the message stays where it is and nothing is sent, also when a project is chosen later.
  await page.keyboard.press("Escape")
  await expect(picker(page)).toHaveCount(0)
  await expect(editor(page)).toHaveText("Explain the release script")
  await editor(page).click()
  await page.keyboard.press("Enter")
  await expect(picker(page)).toBeVisible()
  await page.keyboard.type("codium")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.prompts.length).toBe(1)
  expect(sent.created).toEqual([`${HOME}/vector-codium`])
  expect(sent.prompts[0]!.body).toContain("Explain the release script")
})

test("the waiting message goes out after the project's trust question, not before", async ({ page }) => {
  const sent = await open(page, { home: true })
  await page.route(/\/config\/trust(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        workspace: new URL(route.request().url()).searchParams.get("directory"),
        trusted: false,
        ignored: true,
        settings: true,
        approvable: true,
      }),
    }),
  )
  await page.keyboard.type("Explain the release script")
  await page.keyboard.press("Enter")
  await expect(picker(page)).toBeVisible()
  await page.keyboard.type("codium")
  await page.keyboard.press("Enter")
  const later = page.getByRole("dialog").getByRole("button", { name: "Not now" })
  await expect(later).toBeVisible()
  await page.waitForTimeout(500)
  expect(sent.prompts).toEqual([])
  await later.click()
  await expect.poll(() => sent.prompts.length).toBe(1)
  expect(sent.created).toEqual([`${HOME}/vector-codium`])
})

test("a project chosen without Send leaves the message in the composer", async ({ page }) => {
  const sent = await open(page, { home: true })
  await page.keyboard.type("Explain the release script")
  await page.keyboard.press("Enter")
  await expect(picker(page)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(picker(page)).toHaveCount(0)
  await pills(page).filter({ hasText: "vector-hands" }).click()
  await expect(chip(page, "project")).toHaveText("vector-hands")
  await expect(editor(page)).toHaveText("Explain the release script")
  await page.waitForTimeout(500)
  expect(sent.prompts).toEqual([])
})

test("the first run shows the card, and every button in it leads somewhere", async ({ page }) => {
  await open(page, { first: true })
  await expect(card(page)).toBeVisible()
  await expect(card(page).getByText("0 of 3")).toBeVisible()
  await expect(page.locator('[data-vxs-part="new-recents"]')).toHaveCount(0)
  await expect(chip(page, "project")).toHaveText("Choose a repository")
  await expect(chip(page, "model")).toHaveText("Choose a model")
  await expect(chip(page, "effort")).toHaveText("Balanced")
  await expect(step(page, 1)).toHaveAttribute("data-state", "now")
  await expect(step(page, 2)).toHaveAttribute("data-state", "later")
  await expect(step(page, 3)).toHaveAttribute("data-state", "locked")
  await expect(step(page, 3).getByRole("button")).toHaveCount(0)

  // Signing in and cloning need the desktop app; on the web build each says so.
  await step(page, 1).getByRole("button", { name: "Sign in to Vector" }).click()
  await expect(toast(page).filter({ hasText: "Sign in to Vector" })).toBeVisible()
  await step(page, 2).getByRole("button", { name: "Clone from GitHub…" }).click()
  await expect(toast(page).filter({ hasText: "Clone from GitHub" })).toBeVisible()

  // Each dialog gives the keyboard back to the button that opened it.
  const opens = async (number: 1 | 2, name: string) => {
    const button = step(page, number).getByRole("button", { name })
    await button.focus()
    await page.keyboard.press("Enter")
    await expect(page.getByRole("dialog")).toBeVisible()
    if (number === 2) await expect(page.getByText("No folders found")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await expect(button).toBeFocused()
  }
  await opens(1, "Use my own API key")
  await opens(1, "Models I host")
  await opens(2, "Open a folder…")
  // The old checklist stays away: the card is the first run.
  await page.waitForTimeout(800)
  await expect(page.locator(".vprogress")).toHaveCount(0)
  await expect(card(page)).toBeVisible()
  await expect(editor(page)).toBeVisible()
})

test("with a model and a project the card offers the safe first task and puts it in the composer", async ({ page }) => {
  const sent = await open(page, { setup: true })
  await expect(card(page).getByText("2 of 3")).toBeVisible()
  await expect(step(page, 1)).toHaveAttribute("data-state", "done")
  await expect(step(page, 1)).toContainText("Codium Auto")
  await expect(step(page, 2)).toHaveAttribute("data-state", "done")
  await expect(step(page, 2)).toContainText("vector · ~/vector")
  await step(page, 3).getByRole("button", { name: "Try it" }).click()
  await expect(editor(page)).not.toHaveText("")
  await expect(editor(page)).toBeFocused()
  const task = await editor(page).innerText()
  expect(sent.prompts).toEqual([])

  // Words of one's own are never replaced: the task opens a session beside them.
  const draft = page.url()
  await page.keyboard.type(" And list the scripts.")
  await step(page, 3).getByRole("button", { name: "Try it" }).click()
  await expect(page).not.toHaveURL(draft)
  await expect(editor(page)).toHaveText(task)
})

test("the engine offline: the notice says so, Reconnect asks again, and nothing is sent", async ({ page }) => {
  const sent = await open(page, { offline: true })
  const notice = page.locator('[data-vxs-part="new-offline"]')
  await expect(notice).toContainText("Vector runtime is offline")
  await expect(notice).toContainText("Sessions start once it reconnects.")
  await editor(page).click()
  await page.keyboard.type("Check the update channel")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(500)
  expect(sent.prompts).toEqual([])
  await expect(editor(page)).toHaveText("Check the update channel")

  await notice.getByRole("button", { name: "Reconnect" }).click()
  await expect(notice).toContainText("Still offline")
  await page.unroute(/\/global\/health(?:\?|$)/)
  await page.route(/\/global\/health(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ healthy: true, version: "dev" }),
    }),
  )
  await expect(async () => {
    if (await notice.count()) await notice.getByRole("button", { name: "Reconnect" }).click({ timeout: 500 })
    await expect(notice).toHaveCount(0, { timeout: 500 })
  }).toPass()
  await editor(page).click()
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.prompts.length).toBe(1)
})

test("the branch menu switches the branch or starts in a new worktree", async ({ page }) => {
  const switched: string[] = []
  await open(page)
  await page.route(/\/vcs\/switch(?:\?|$)/, (route) => {
    switched.push(route.request().postDataJSON().branch)
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ branch: route.request().postDataJSON().branch }),
    })
  })
  await chip(page, "branch").focus()
  await page.keyboard.press("Enter")
  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitemradio", { name: "main", exact: true })).toHaveAttribute("aria-checked", "true")
  await expect(menu.getByRole("menuitemradio", { name: "scope-evidence" })).toBeVisible()
  await expect(menu.getByRole("menuitemradio", { name: "New worktree…" })).toHaveAttribute("aria-checked", "false")
  await menu.getByRole("menuitemradio", { name: "New worktree…" }).click()
  await expect(menu).toHaveCount(0)
  await chip(page, "branch").click()
  await expect(menu.getByRole("menuitemradio", { name: "New worktree…" })).toHaveAttribute("aria-checked", "true")
  expect(switched).toEqual([])
  await menu.getByRole("menuitemradio", { name: "scope-evidence" }).click()
  await expect.poll(() => switched).toEqual(["scope-evidence"])
  await expect(toast(page).filter({ hasText: "scope-evidence" })).toBeVisible()
})

test("a draft that asks for a new worktree starts with it chosen", async ({ page }) => {
  const draft = {
    type: "draft",
    draftID: "from-the-tree",
    server: "http://127.0.0.1:4096",
    directory: `${HOME}/vector`,
  }
  await open(
    page,
    {},
    {
      path: `/new-session?draftId=${draft.draftID}`,
      storage: { "vector.window.browser.dat:tabs": JSON.stringify([{ ...draft, worktree: "create" }]) },
    },
  )
  await chip(page, "branch").click()
  const place = page.getByRole("menu").getByRole("menuitemradio", { name: "New worktree…" })
  await expect(place).toHaveAttribute("aria-checked", "true")
  await page.getByRole("menu").getByRole("menuitemradio", { name: "Local checkout" }).click()
  await chip(page, "branch").click()
  await expect(place).toHaveAttribute("aria-checked", "false")
  await page.keyboard.press("Escape")
  // That answer holds when the repository changes.
  await pills(page).filter({ hasText: "vector-codium" }).click()
  await expect(chip(page, "branch")).toHaveText("codium")
  await chip(page, "branch").click()
  await expect(place).toHaveAttribute("aria-checked", "false")
})

test("the first message makes one worktree, however often it is sent; after a failure the next send uses it", async ({
  page,
}) => {
  const made = `${HOME}/vector-worktrees/calm-river`
  const worktrees: string[] = []
  const gate = Promise.withResolvers<void>()
  const failing = { on: true }
  const headers = { "access-control-allow-origin": "*" }
  const sent = await open(page)
  await page.route(/\/experimental\/worktree(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    worktrees.push(new URL(route.request().url()).searchParams.get("directory") ?? "")
    await gate.promise
    return route.fulfill({ json: { name: "calm-river", branch: "calm-river", directory: made }, headers })
  })
  await page.route(/\/session(?:\?|$)/, (route) => {
    if (route.request().method() !== "POST" || !failing.on) return route.fallback()
    return route.fulfill({ status: 500, json: { name: "UnknownError", data: { message: "No room" } }, headers })
  })
  await chip(page, "branch").click()
  await page.getByRole("menu").getByRole("menuitemradio", { name: "New worktree…" }).click()
  await editor(page).click()
  await page.keyboard.type("Rename the sync helpers")
  const button = page.locator('[data-vxs-part="new-dock"] [data-action="prompt-submit"]')
  await expect(button).toBeEnabled()
  await page.keyboard.press("Enter")
  await expect(button).toHaveAttribute("aria-busy", "true")
  await expect(button).toBeDisabled()
  await page.keyboard.press("Enter")
  gate.resolve()
  await expect(toast(page).filter({ hasText: "No room" })).toBeVisible()
  await expect(button).toBeEnabled()
  expect(sent.created).toEqual([])
  await expect(editor(page)).toHaveText("Rename the sync helpers")

  failing.on = false
  await editor(page).click()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/ses_new/)
  expect(worktrees).toEqual([`${HOME}/vector`])
  expect(sent.created).toEqual([made])
})

test("a draft moved to another repository during a failed start does not take the worktree that was made", async ({
  page,
}) => {
  const gate = Promise.withResolvers<void>()
  const failing = { on: true }
  const headers = { "access-control-allow-origin": "*" }
  const sent = await open(page, {}, { path: "/" })
  await page.route(/\/experimental\/worktree(?:\?|$)/, async (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    await gate.promise
    return route.fulfill({ json: { name: "calm-river", directory: `${HOME}/vector-worktrees/calm-river` }, headers })
  })
  await page.route(/\/session(?:\?|$)/, (route) => {
    if (route.request().method() !== "POST" || !failing.on) return route.fallback()
    return route.fulfill({ status: 500, json: { name: "UnknownError", data: { message: "No room" } }, headers })
  })
  await chip(page, "branch").click()
  const place = (name: string) => page.getByRole("menu").getByRole("menuitemradio", { name })
  await place("New worktree…").click()
  await editor(page).click()
  await page.keyboard.type("Rename the sync helpers")
  await page.keyboard.press("Enter")
  const button = page.locator('[data-vxs-part="new-dock"] [data-action="prompt-submit"]')
  await expect(button).toHaveAttribute("aria-busy", "true")
  await pills(page).filter({ hasText: "vector-codium" }).click()
  await expect(chip(page, "branch")).toHaveText("codium")
  // It is the same message, so it is still on its way.
  await expect(button).toBeDisabled()
  gate.resolve()
  await expect(toast(page).filter({ hasText: "No room" })).toBeVisible()
  await expect(button).toBeEnabled()
  await chip(page, "branch").click()
  await expect(place("New worktree…")).toHaveAttribute("aria-checked", "true")
  await place("Local checkout").click()
  failing.on = false
  await editor(page).click()
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.created).toEqual([`${HOME}/vector-codium`])
})

test("the choice of a new worktree is still there after another page", async ({ page }) => {
  await open(page, {}, { path: "/" })
  await chip(page, "branch").click()
  const place = page.getByRole("menu").getByRole("menuitemradio", { name: "New worktree…" })
  await place.click()
  await page.locator("[data-vxs-sidebar]").getByText("Release 1.99.114 checklist").click()
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(0)
  await page.goBack()
  await expect(editor(page)).toBeVisible()
  await chip(page, "branch").click()
  await expect(place).toHaveAttribute("aria-checked", "true")
})

test("the terminal opens under the screen from the header and from the keyboard", async ({ page }) => {
  await open(page)
  const button = page.locator("[data-vxs-header]").getByRole("button", { name: "Terminal" })
  await expect(button).toHaveAttribute("aria-pressed", "false")
  await button.click()
  await expect(button).toHaveAttribute("aria-pressed", "true")
  await expect(page.locator("[data-vxs-new-session][data-terminal]")).toHaveCount(1)
  // The headline moves up to make room; the composer stays whole.
  await expect.poll(async () => (await page.locator('[data-vxs-part="new-tile"]').boundingBox())?.y).toBeLessThan(120)
  await page.keyboard.press("Control+`")
  await expect(button).toHaveAttribute("aria-pressed", "false")
})

test("a small window scrolls as one and every pill can be reached; a long name is cut, not the row", async ({
  page,
}) => {
  await open(
    page,
    { long: true },
    {
      size: [560, 420],
      storage: { "vector.global.dat:shell.sidebar": JSON.stringify({ mode: "hidden", width: 383 }) },
    },
  )
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  expect(width).toBeLessThanOrEqual(560)
  await pills(page).filter({ hasText: "Clone from GitHub…" }).focus()
  await expect(pills(page).filter({ hasText: "Clone from GitHub…" })).toBeInViewport()
  const long = pills(page).filter({ hasText: LONG })
  await expect(long).toHaveAttribute("title", new RegExp(LONG))
  expect((await long.boundingBox())!.width).toBeLessThanOrEqual(240)
  // The chips under the composer stay inside it.
  const outside = await page.locator('[data-vxs-part="new-dock"]').evaluate((dock) => {
    const box = dock.getBoundingClientRect()
    return [...dock.querySelectorAll('[data-component="vxs-chip"]')].filter(
      (item) => item.getBoundingClientRect().right > box.right + 0.5,
    ).length
  })
  expect(outside).toBe(0)
})

test("flag off: Home and the old new session view are unchanged", async ({ page }) => {
  const setup = scenario()
  await page.setViewportSize({ width: 1360, height: 860 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: false, storage: setup.storage })
  await page.goto("/")
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(page).toHaveURL(/\/$/)
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(0)
  await page.goto(setup.paths["new-session"])
  await expect(page.locator('[data-component="session-new-composer"]')).toBeVisible()
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(0)
})

// A project's own settings can close a provider, so the app's list never stands in for the project's while it loads.
test("a project that closes a provider never offers it, not for one frame, and a message waits for its models", async ({
  page,
}) => {
  const asked: string[] = []
  const held = Promise.withResolvers<void>()
  const sent = await open(
    page,
    {},
    {
      before: () =>
        page.route(/\/provider(?:\?|$)/, async (route) => {
          const directory = new URL(route.request().url()).searchParams.get("directory") ?? ""
          asked.push(directory)
          if (!directory.endsWith("vector-codium")) return route.fallback()
          await held.promise
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: { "access-control-allow-origin": "*" },
            body: JSON.stringify({
              all: [
                {
                  id: "anthropic",
                  name: "Anthropic",
                  source: "api",
                  env: [],
                  options: {},
                  models: {
                    own: {
                      id: "own",
                      providerID: "anthropic",
                      name: "Own Model",
                      limit: { context: 200_000, output: 32_000 },
                      cost: { input: 1, output: 2 },
                      capabilities: { reasoning: false, toolcall: true },
                      variants: {},
                    },
                  },
                },
              ],
              connected: ["anthropic"],
              default: { anthropic: "own" },
            }),
          })
        }),
    },
  )
  await expect(chip(page, "model")).toContainText("Codium Auto")
  const own = () => asked.filter((directory) => directory.endsWith("vector-codium")).length
  // A project that is only a row in the sidebar is not asked for its models.
  expect(own()).toBe(0)

  // From the moment the project is chosen, every frame is read for the provider it closes.
  await page.evaluate(() => {
    const seen: string[] = []
    Object.assign(window, { closedSeen: seen })
    const read = () => {
      const dock = document.querySelector<HTMLElement>('[data-vxs-part="new-dock"]')
      const chosen = dock?.querySelector<HTMLElement>('[data-chip="project"]')?.innerText.trim()
      const text = [...document.querySelectorAll<HTMLElement>('[data-chip="model"], [data-slot="picker"]')]
        .map((item) => item.innerText)
        .join(" ")
      if (chosen === "vector-codium" && /Codium Auto/.test(text)) seen.push(text)
      requestAnimationFrame(read)
    }
    read()
  })
  await pills(page).filter({ hasText: "vector-codium" }).click()
  await expect(chip(page, "project")).toHaveText("vector-codium")
  await expect.poll(own).toBe(1)
  await expect(chip(page, "model")).toHaveCount(0)

  await page.keyboard.type("Rename the sync helpers")
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(500)
  expect(sent.created).toEqual([])
  await expect(editor(page)).toHaveText("Rename the sync helpers")
  await expect(page.locator('[data-vxs-part="new-dock"] [aria-busy="true"]')).toBeVisible()
  // Corrected while it waits: Send is free again, and only the corrected words go out.
  await page.keyboard.type(" today")
  await expect(page.locator('[data-vxs-part="new-dock"] [aria-busy="true"]')).toHaveCount(0)
  await page.keyboard.press("Enter")

  held.resolve()
  await expect.poll(() => sent.prompts.length).toBe(1)
  expect(JSON.parse(sent.prompts[0]!.body)).toMatchObject({ model: { providerID: "anthropic", modelID: "own" } })
  expect(sent.prompts[0]!.body).toContain("Rename the sync helpers today")
  expect(sent.created).toHaveLength(1)
  expect(await page.evaluate(() => (window as unknown as { closedSeen: string[] }).closedSeen)).toEqual([])
})

test("switching the agent while the models load keeps the session's saved model", async ({ page }) => {
  const held = Promise.withResolvers<void>()
  await page.setViewportSize({ width: 1360, height: 860 })
  const setup = base()
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/\/provider(?:\?|$)/, async (route) => {
    if (new URL(route.request().url()).searchParams.get("directory") === setup.directory) await held.promise
    return route.fallback()
  })
  await page.route(/\/agent(?:\?|$)/, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify([
        { name: "build", mode: "primary" },
        { name: "review", mode: "primary" },
      ]),
    }),
  )
  // The model used last is a free one, which is kept as a choice even when no list names it.
  const model = JSON.stringify({
    user: [],
    recent: [{ providerID: "vector", modelID: "maker/coder:free" }],
    variant: {},
  })
  await seedSignature(page, {
    settings: { general: { showCustomAgents: true } },
    storage: { ...setup.storage, "vector.global.dat:model": model },
  })
  await page.goto(setup.paths.session!)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const box = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
  await box.click()
  await page.waitForTimeout(500)
  await page.keyboard.press("ControlOrMeta+.")
  await expect
    .poll(() => page.evaluate(() => Object.values(localStorage).some((value) => value.includes('"agent":"review"'))))
    .toBe(true)
  held.resolve()
  await expect(page.locator('[data-chip="model"]').filter({ visible: true }).first()).toContainText("Codium Auto")
})

for (const on of [true, false]) {
  test(`${on ? "flag on" : "flag off"}: a project whose models could not be read says so, and keeps the saved model`, async ({
    page,
  }) => {
    const state = { broken: true }
    await page.setViewportSize({ width: 1360, height: 860 })
    const setup = base()
    await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    await page.route(/\/provider(?:\?|$)/, async (route) => {
      const own = new URL(route.request().url()).searchParams.get("directory") === setup.directory
      if (!own || !state.broken) return route.fallback()
      return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, body: "{}" })
    })
    await page.route(/\/agent(?:\?|$)/, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify([
          { name: "build", mode: "primary" },
          { name: "review", mode: "primary" },
        ]),
      }),
    )
    const recent = [{ providerID: "vector", modelID: "maker/coder:free" }]
    await seedSignature(page, {
      on,
      settings: { general: { showCustomAgents: true } },
      storage: { ...setup.storage, "vector.global.dat:model": JSON.stringify({ user: [], recent, variant: {} }) },
    })
    await page.goto(setup.paths.session!)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    const model = page
      .locator(on ? '[data-chip="model"]' : '[data-action="prompt-model"]')
      .filter({ visible: true })
      .first()
    await expect(model).toBeVisible({ timeout: 20_000 })
    await page.locator('[data-component="prompt-input"]').filter({ visible: true }).first().click()
    await page.keyboard.press("ControlOrMeta+.")
    await expect
      .poll(() => page.evaluate(() => Object.values(localStorage).some((value) => value.includes('"agent":"review"'))))
      .toBe(true)
    // Opening the list reads it again. That must not take the list, and what it says, away.
    await model.click()
    const said = page.getByText("Vector could not read this project’s models.")
    await expect(said).toBeVisible({ timeout: 20_000 })
    await page.waitForTimeout(1000)
    await expect(said).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(said).toHaveCount(0)
    state.broken = false
    await model.click()
    await expect(model).toContainText("Codium Auto")
  })
}
