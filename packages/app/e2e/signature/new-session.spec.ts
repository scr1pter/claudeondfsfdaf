// The Signature new session screen and what stands in for Home (U14): "/" leads to a new session in the last project,
// a project is picked by a pill or from the picker by keyboard, the first message starts the session, and a message
// written before there is a project waits for one. Then the first run's card, the offline notice, the branch menu, the
// terminal, a small window and a long project name.
// Run: bunx playwright test e2e/signature/new-session.spec.ts (CI only).
import { base64Encode } from "@vectordevai/core/util/encode"
import { expect, test, type Page, type Route } from "@playwright/test"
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
    /** What the message box needs is held back, so it does not show yet. */
    reading?: boolean
  } = {},
): Promise<Sent> {
  const setup = scenario(options)
  const sent: Sent = { created: [], prompts: [] }
  await page.setViewportSize({ width: input.size?.[0] ?? 1360, height: input.size?.[1] ?? 860 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await input.before?.()
  let made: object | undefined
  // The two requests that start a session.
  await page.route(/\/session(?:\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    const directory = new URL(route.request().url()).searchParams.get("directory") ?? setup.directory
    sent.created.push(directory)
    made = {
      id: "ses_new",
      slug: "new",
      projectID: "proj_vector",
      directory,
      title: "New session",
      version: "dev",
      time: { created: Date.now(), updated: Date.now() },
    }
    return route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: made })
  })
  // The engine knows it from then on.
  await page.route(/\/session\/ses_new(?:\?|$)/, (route) =>
    made && route.request().method() === "GET"
      ? route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: made })
      : route.fallback(),
  )
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, (route) => {
    sent.prompts.push({ url: route.request().url(), body: route.request().postData() ?? "" })
    return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" }, body: "" })
  })
  await seedSignature(page, { storage: { ...setup.storage, ...input.storage } })
  await page.goto(input.path ?? setup.paths["new-session"])
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  if (!input.reading) await expect(editor(page)).toBeVisible()
  return sent
}

const editor = (page: Page) => page.locator('[data-vxs-part="new-dock"] [data-component="prompt-input"]')
const chip = (page: Page, name: "project" | "branch" | "model" | "effort" | "host") =>
  page.locator(`[data-vxs-part="new-dock"] [data-component="vxs-chip"][data-chip="${name}"]`)
const pills = (page: Page) => page.locator('[data-vxs-part="new-recents"] [data-component="vxs-new-pill"]')
const picker = (page: Page) => page.getByRole("dialog", { name: "Choose a repository" })
// Which of the two toasts shows depends on the route the app was opened at.
const toast = (page: Page) => page.locator('[data-component="toast"], [data-component="toast-v2"], [data-vxs="toast"]')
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
  const search = picker(page).getByRole("combobox")
  const marked = picker(page).locator("[data-active]")
  await expect(search).toBeFocused()
  await expect(picker(page).getByText("~/vector-hands")).toBeVisible()
  // The keyboard stays in the field, which names the row Enter takes; the arrow keys mark another one and go round.
  await expect(marked).toHaveCount(0)
  await page.keyboard.press("ArrowDown")
  await expect(marked).toHaveText(/^vector-codium/)
  await expect(search).toHaveAttribute("aria-activedescendant", (await marked.getAttribute("id")) ?? "")
  await expect(search).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(marked).toHaveText(/^vector\W*~/)
  await page.keyboard.press("ArrowUp")
  await expect(marked).toHaveText(/Clone from GitHub/)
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

test("an arrow key pressed as soon as the picker opens counts", async ({ page }) => {
  await open(page)
  // Every focus the field takes: a second one, later, takes the keyboard back from the row it had reached.
  await page.evaluate(() => {
    const focus = HTMLElement.prototype.focus
    const seen: number[] = []
    Object.assign(window, { searchFocused: seen })
    HTMLElement.prototype.focus = function (options) {
      if (this.matches('[data-vxs-chips="projects"] [data-slot="search"]')) seen.push(performance.now())
      return focus.call(this, options)
    }
  })
  const focused = () => page.evaluate(() => (window as unknown as { searchFocused: number[] }).searchFocused.splice(0))
  const marked = picker(page).locator("[data-active]")
  for (const _ of Array.from({ length: 30 })) {
    await chip(page, "project").focus()
    await page.keyboard.press("Enter")
    await picker(page).waitFor()
    await page.keyboard.press("ArrowDown")
    await expect(marked).toHaveText(/^vector-codium/)
    // Longer than anything the picker still does after it opened.
    await page.evaluate(() => new Promise((resolve) => setTimeout(() => requestAnimationFrame(resolve), 30)))
    await expect(marked).toHaveText(/^vector-codium/)
    await expect(picker(page).getByRole("combobox")).toBeFocused()
    expect(await focused()).toHaveLength(1)
    await page.keyboard.press("Escape")
    await expect(picker(page)).toHaveCount(0)
  }
})

test("the picker shortens each server's folders with that server's own home", async ({ page }) => {
  const other = "http://127.0.0.1:4097"
  const setup = scenario({})
  const stored = JSON.parse(setup.storage!["vector.global.dat:server"]!)
  await open(
    page,
    {},
    {
      storage: {
        "vector.global.dat:server": JSON.stringify({
          ...stored,
          list: [{ type: "http", http: { url: other }, displayName: "Pat's box" }],
          projects: { ...stored.projects, [other]: [{ worktree: "/home/pat/tools", expanded: true }] },
        }),
      },
      before: () =>
        page.route(/127\.0\.0\.1:4097\/path(?:\?|$)/, (route) =>
          route.fulfill({
            json: { home: "/home/pat", state: "", config: "", worktree: "/home/pat", directory: "/home/pat" },
            headers: { "access-control-allow-origin": "*" },
          }),
        ),
    },
  )
  await chip(page, "project").click()
  await expect(picker(page).getByText("~/tools")).toBeVisible()
  await expect(picker(page).getByText("~/vector-hands")).toBeVisible()
})

test("Enter in the picker keeps the repository that is chosen", async ({ page }) => {
  await open(page)
  await pills(page).filter({ hasText: "vector-hands" }).click()
  await expect(chip(page, "project")).toHaveText("vector-hands")
  await chip(page, "project").click()
  await expect(picker(page).getByRole("combobox")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(picker(page)).toHaveCount(0)
  await expect(chip(page, "project")).toHaveText("vector-hands")
  // Also after a search that was taken back.
  await chip(page, "project").click()
  await expect(picker(page).getByRole("combobox")).toBeFocused()
  await page.keyboard.type("v")
  await page.keyboard.press("Backspace")
  await expect(picker(page).locator("[data-active]")).toHaveCount(0)
  await page.keyboard.press("Enter")
  await expect(picker(page)).toHaveCount(0)
  await expect(chip(page, "project")).toHaveText("vector-hands")
})

test("with no repository chosen Enter in the picker takes only a marked row", async ({ page }) => {
  await open(page, { home: true })
  await chip(page, "project").click()
  await expect(picker(page).getByRole("combobox")).toBeFocused()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  await expect(picker(page)).toBeVisible()
  await expect(chip(page, "project")).toHaveText("Choose a repository")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(chip(page, "project")).toHaveText("vector")
})

test("a message that waited and is a command runs as one, with the access its chips showed", async ({ page }) => {
  const headers = { "access-control-allow-origin": "*" }
  const told: string[] = []
  // An engine that keeps each session's mode, as today's does.
  const sent = await open(
    page,
    { home: true },
    {
      before: () =>
        page.route(/\/experimental\/capabilities(?:\?|$)/, (route) =>
          route.fulfill({ json: { permissionMode: true }, headers }),
        ),
    },
  )
  await page.route(/\/session\/ses_new\/mode(?:\?|$)/, (route) => {
    if (route.request().method() === "OPTIONS") return route.fallback()
    const mode = route.request().postDataJSON().mode
    told.push(mode)
    const time = { created: Date.now(), updated: Date.now() }
    const session = { id: "ses_new", slug: "new", projectID: "proj_vector", title: "New session", version: "dev", time }
    const metadata = { "vector.mode": { mode, by: "this window" } }
    return route.fulfill({ json: { ...session, directory: `${HOME}/vector-codium`, metadata }, headers })
  })
  const shells: string[] = []
  await page.route(/\/session\/[^/]+\/shell(?:\?|$)/, (route) => {
    shells.push(route.request().postData() ?? "")
    return route.fulfill({ json: {}, headers: { "access-control-allow-origin": "*" } })
  })
  const more = (name: string) =>
    page.locator(`[data-vxs-part="new-dock"] [data-component="vxs-chip"][data-chip="${name}"]`)
  await more("mode").click()
  await page.getByRole("menuitemradio", { name: /Full access/ }).click()
  await editor(page).click()
  await page.keyboard.type("!")
  await page.keyboard.type("git status")
  await page.keyboard.press("Enter")
  await expect(picker(page).getByRole("combobox")).toBeFocused()
  await page.keyboard.type("codium")
  await page.keyboard.press("Enter")
  await expect.poll(() => shells.length).toBe(1)
  expect(shells[0]).toContain("git status")
  expect(sent.prompts).toEqual([])
  expect(sent.created).toEqual([`${HOME}/vector-codium`])
  expect(told).toEqual(["full"])
  await expect(page.locator('[data-chip="mode"]')).toHaveText(/Full access/)
  // For its own session only: another one in that repository still asks.
  const folders = await page.evaluate(() =>
    Object.entries(localStorage).flatMap(([key, value]) => (key.includes("permission") ? [value] : [])),
  )
  expect(folders.join()).toContain("autoAccept")
  expect(
    folders.flatMap((value) => Object.keys(JSON.parse(value).autoAccept ?? {})).filter((key) => /\*$/.test(key)),
  ).toHaveLength(1)
})

test("a second Enter before the waiting command goes out does not send it as a message", async ({ page }) => {
  const sent = await open(page, { home: true })
  const shells: string[] = []
  await page.route(/\/session\/[^/]+\/shell(?:\?|$)/, (route) => {
    shells.push(route.request().postData() ?? "")
    return route.fulfill({ json: {}, headers: { "access-control-allow-origin": "*" } })
  })
  const gate = Promise.withResolvers<void>()
  await page.route(/\/config\/trust(?:\?|$)/, async (route) => {
    await gate.promise
    return route.fallback()
  })
  await page.keyboard.type("!")
  await page.keyboard.type("git status")
  await page.keyboard.press("Enter")
  await expect(picker(page).getByRole("combobox")).toBeFocused()
  await page.keyboard.type("codium")
  await page.keyboard.press("Enter")
  await expect(chip(page, "project")).toHaveText("vector-codium")
  await editor(page).click()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  gate.resolve()
  await expect.poll(() => shells.length).toBe(1)
  await page.waitForTimeout(500)
  expect(shells).toHaveLength(1)
  expect(sent.prompts).toEqual([])
  expect(sent.created).toEqual([`${HOME}/vector-codium`])
})

test("where the models cannot be read, the waiting command stays as one and Send works again", async ({ page }) => {
  const sent = await open(page, { home: true, unread: true })
  await page.keyboard.type("!")
  await page.keyboard.type("git status")
  await page.keyboard.press("Enter")
  await expect(picker(page).getByRole("combobox")).toBeFocused()
  await page.keyboard.type("codium")
  await page.keyboard.press("Enter")
  await expect(toast(page).filter({ hasText: "Your message was not sent" })).toBeVisible({ timeout: 30_000 })
  await expect(editor(page)).toHaveText("git status")
  const button = page.locator('[data-vxs-part="new-dock"] [data-action="prompt-submit"]')
  await expect(button).toBeEnabled()
  await expect(button).toHaveAccessibleName(/Run/)
  expect(sent.prompts).toEqual([])
})

/** Holds what the engine says about one repository's agents and models, as a slow disk does. */
async function slow(page: Page, name: string, status = 200) {
  const gate = Promise.withResolvers<void>()
  const asked = { count: 0 }
  const state = { status }
  await page.route(/\/(agent|provider)(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url())
    if (!url.searchParams.get("directory")?.endsWith(name)) return route.fallback()
    asked.count++
    await gate.promise
    if (state.status === 200 || !url.pathname.endsWith("/agent")) return route.fallback()
    return route.fulfill({ status: state.status, json: {}, headers: { "access-control-allow-origin": "*" } })
  })
  return { release: () => gate.resolve(), recover: () => (state.status = 200), asked }
}
// Not the model the app starts with.
const OWN_MODEL = "vector-plan/claude-sonnet-5-5"
const sendButton = (page: Page) => page.locator('[data-vxs-part="new-dock"] [data-action="prompt-submit"]')

test("a folder that is no repository never opens the whole disk as one", async ({ page }) => {
  const asked: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    const header = request.headers()["x-vector-directory"]
    if (url.searchParams.get("directory") === "/" || (header && decodeURIComponent(header) === "/"))
      asked.push(url.pathname)
  })
  await open(page, { home: true })
  await expect(chip(page, "project")).toHaveText("Choose a repository")
  await page.waitForTimeout(1000)
  expect(asked).toEqual([])
})

for (const path of [undefined, "/"])
  test(`a repository picked while its agents are still read shows at once, and Enter sends once when they are there${path ? ", from Home" : ""}`, async ({
    page,
  }) => {
    const sent = await open(page, {}, { path })
    const engine = await slow(page, "vector-codium")
    await editor(page).click()
    await page.keyboard.type("Explain the script")
    for (const _ of "script") await page.keyboard.press("ArrowLeft")
    await pills(page).filter({ hasText: "vector-codium" }).click()
    await expect(chip(page, "project")).toHaveText("vector-codium", { timeout: 1500 })
    await expect(editor(page)).toBeFocused()
    // The caret is where it was.
    await page.keyboard.type("release ")
    await expect(editor(page)).toHaveText("Explain the release script")
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await expect(sendButton(page)).toBeDisabled()
    expect(engine.asked.count).toBeGreaterThan(0)
    await page.waitForTimeout(500)
    await expect(toast(page)).toHaveCount(0)
    expect(sent.created).toEqual([])
    engine.release()
    await expect.poll(() => sent.prompts.length).toBe(1)
    await page.waitForTimeout(500)
    expect(sent.prompts).toHaveLength(1)
    expect(sent.created).toEqual([`${HOME}/vector-codium`])
    expect(sent.prompts[0]!.body).toContain("Explain the release script")
  })

test("a fresh start: open a folder, type at once, Enter, and it goes to that folder once", async ({ page }) => {
  const sent = await open(page, { home: true, setup: true })
  const engine = await slow(page, "/fresh")
  await expect(card(page)).toBeVisible()
  await card(page).getByRole("button", { name: "Open a folder…" }).click()
  const dialog = page.getByRole("dialog", { name: "Open a folder" })
  await dialog.getByLabel("Folder", { exact: true }).fill("~/fresh")
  await dialog.getByRole("button", { name: "Open", exact: true }).click()
  await expect(chip(page, "project")).toHaveText("fresh", { timeout: 1500 })
  await expect(card(page)).toContainText("fresh · ~/fresh")
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type("What is in here?")
  await page.keyboard.press("Enter")
  await expect(sendButton(page)).toBeDisabled()
  expect(sent.created).toEqual([])
  engine.release()
  // The card's own step is done now; a second Enter must not press its button.
  await expect.poll(() => sent.prompts.length).toBe(1)
  expect(sent.created).toEqual([`${HOME}/fresh`])
  expect(sent.prompts[0]!.body).toContain("What is in here?")
})

test("the setup card leaves the keyboard in the message box when a step is done", async ({ page }) => {
  await open(page, { home: true, setup: true })
  const engine = await slow(page, "vector-codium")
  await chip(page, "project").click()
  await expect(picker(page).getByRole("combobox")).toBeFocused()
  await page.keyboard.type("codium")
  await page.keyboard.press("Enter")
  await expect(chip(page, "project")).toHaveText("vector-codium")
  await expect(editor(page)).toBeFocused()
  await editor(page).evaluate((element) => (element as HTMLElement).blur())
  engine.release()
  await expect(card(page).getByRole("button", { name: "Try it" })).toBeEnabled()
  await page.waitForTimeout(300)
  await expect(card(page).getByRole("button", { name: "Try it" })).not.toBeFocused()
})

for (const change of ["words", "repository"] as const)
  test(`a message that waits for the agents stays when the ${change} change`, async ({ page }) => {
    const sent = await open(page)
    const engine = await slow(page, "vector-codium")
    await pills(page).filter({ hasText: "vector-codium" }).click()
    await expect(chip(page, "project")).toHaveText("vector-codium")
    await expect(editor(page)).toBeFocused()
    await page.keyboard.type("Explain the release script")
    await page.keyboard.press("Enter")
    await expect(sendButton(page)).toBeDisabled()
    if (change === "words") {
      await page.keyboard.type(" and more")
      await expect(toast(page).filter({ hasText: "Your message was not sent" })).toBeVisible()
      await expect(sendButton(page)).toBeEnabled()
    }
    if (change === "repository") {
      await pills(page).filter({ hasText: "vector-hands" }).click()
      await expect(chip(page, "project")).toHaveText("vector-hands")
    }
    engine.release()
    await expect(sendButton(page)).toBeEnabled()
    await page.waitForTimeout(700)
    expect(sent.created).toEqual([])
    await expect(editor(page)).toContainText("Explain the release script")
  })

test("a message that waits goes out when a PDF in it gets its page count meanwhile", async ({ page }) => {
  // Only the desktop's own engine counts pages. Here the count comes in the way the chat card writes the draft, which
  // makes a new prompt just the same.
  await page.addInitScript(() => {
    const held = { value: "", listen: (_value: string) => {} }
    const sync = (_storage: unknown, key: string) =>
      key.endsWith("prompt")
        ? [
            (listen: (data: { key: string; newValue: string }) => void) =>
              (held.listen = (newValue) => listen({ key, newValue })),
            (_key: string, value: string) => (held.value = value),
          ]
        : undefined
    Object.defineProperty(Object.prototype, "syncStore", {
      configurable: true,
      get() {
        return this && this.platform === "web" && typeof this.openLink === "function" ? sync : undefined
      },
    })
    window.addEventListener("counted", () => {
      const value = JSON.parse(held.value)
      const files = value.prompt.filter((part: { type: string }) => part.type === "image")
      files.forEach((part: { probe?: object }) => (part.probe = { pages: 3, tokens: 900, suggest: "none" }))
      document.documentElement.dataset.counted = String(files.length)
      held.listen(JSON.stringify(value))
    })
  })
  const sent = await open(page)
  const engine = await slow(page, "vector-codium")
  await pills(page).filter({ hasText: "vector-codium" }).click()
  await expect(chip(page, "project")).toHaveText("vector-codium")
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type("What does it say?")
  await page
    .locator('[data-vxs-part="new-dock"] input[type="file"]')
    .first()
    .setInputFiles({ name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") })
  await expect(page.locator('[data-vxs-part="new-dock"]').getByText("notes.pdf").first()).toBeVisible()
  await editor(page).click()
  await page.keyboard.press("Enter")
  await expect(sendButton(page)).toBeDisabled()
  await page.evaluate(() => window.dispatchEvent(new Event("counted")))
  await expect(page.locator("html")).toHaveAttribute("data-counted", "1")
  await expect(sendButton(page)).toBeDisabled()
  engine.release()
  await expect.poll(() => sent.prompts.length).toBe(1)
  expect(sent.prompts[0]!.body).toContain("notes.pdf")
  await expect(toast(page).filter({ hasText: "Your message was not sent" })).toHaveCount(0)
})

test("a message corrected while it waits goes out once with a second Enter, as it is then", async ({ page }) => {
  const sent = await open(page)
  const engine = await slow(page, "vector-codium")
  await pills(page).filter({ hasText: "vector-codium" }).click()
  await expect(chip(page, "project")).toHaveText("vector-codium")
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type("Explain the relese")
  await page.keyboard.press("Enter")
  await expect(sendButton(page)).toBeDisabled()
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await page.keyboard.type("ase script")
  await page.keyboard.press("Enter")
  await expect(sendButton(page)).toBeDisabled()
  engine.release()
  await expect.poll(() => sent.prompts.length).toBe(1)
  await page.waitForTimeout(500)
  expect(sent.prompts).toHaveLength(1)
  expect(sent.prompts[0]!.body).toContain("Explain the release script")
})

test("a new session left before its message could go says where the message is", async ({ page }) => {
  const sent = await open(page, {}, { path: "/" })
  const engine = await slow(page, "vector-codium")
  await pills(page).filter({ hasText: "vector-codium" }).click()
  await expect(chip(page, "project")).toHaveText("vector-codium")
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type("Say where I am")
  await page.keyboard.press("Enter")
  await expect(sendButton(page)).toBeDisabled()
  const draft = page.url()
  await page.locator("[data-vxs-sidebar]").getByText("Release 1.99.114 checklist").click()
  await expect(page).not.toHaveURL(draft)
  await expect(
    page.getByText("You went to another page before it was sent. It is still in its message box."),
  ).toHaveCount(1)
  engine.release()
  await page.waitForTimeout(500)
  expect(sent.prompts).toEqual([])
  await page.goBack()
  await expect(page).toHaveURL(draft)
  await expect(editor(page)).toHaveText("Say where I am")
})

test("a message sent at once waits for the model the repository's own config names", async ({ page }) => {
  const sent = await open(page, { home: true })
  const engine = await slow(page, "/fresh")
  const config = Promise.withResolvers<void>()
  await page.route(/\/config(?:\?|$)/, async (route) => {
    if (!new URL(route.request().url()).searchParams.get("directory")?.endsWith("/fresh")) return route.fallback()
    await config.promise
    return route.fulfill({ json: { model: OWN_MODEL }, headers: { "access-control-allow-origin": "*" } })
  })
  // A folder nothing on the page has read before.
  await page.getByRole("button", { name: "Open a folder…" }).click()
  const dialog = page.getByRole("dialog", { name: "Open a folder" })
  await dialog.getByLabel("Folder", { exact: true }).fill("~/fresh")
  await dialog.getByRole("button", { name: "Open", exact: true }).click()
  await expect(chip(page, "project")).toHaveText("fresh")
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type("Explain the release script")
  await page.keyboard.press("Enter")
  // Longer than the config alone is waited for: that time starts when the agents and models are there.
  await page.waitForTimeout(5_500)
  engine.release()
  await page.waitForTimeout(700)
  await expect(sendButton(page)).toBeDisabled()
  expect(sent.created).toEqual([])
  config.resolve()
  await expect.poll(() => sent.prompts.length).toBe(1)
  const model = JSON.parse(sent.prompts[0]!.body).model
  expect(`${model.providerID}/${model.modelID}`).toBe(OWN_MODEL)
})

test("a handed-over message says why it stayed when the agents cannot be read, and does not leave later by itself", async ({
  page,
}) => {
  const sent = await open(page)
  await expect(page).toHaveURL(/draftId=/)
  const engine = await slow(page, "/vector", 500)
  engine.release()
  await page.goto(`${page.url()}&prompt=${encodeURIComponent("Fix this deploy")}&send=1`)
  await expect(toast(page).filter({ hasText: "could not read this repository’s agents" })).toBeVisible({
    timeout: 60_000,
  })
  await expect(editor(page)).toHaveText("Fix this deploy")
  engine.recover()
  await page.waitForTimeout(1_500)
  expect(sent.created).toEqual([])
})

test("agents that could not be read are read again by the next Send", async ({ page }) => {
  const sent = await open(page)
  const engine = await slow(page, "vector-codium", 500)
  await pills(page).filter({ hasText: "vector-codium" }).click()
  await expect(chip(page, "project")).toHaveText("vector-codium")
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type("Explain the release script")
  await page.keyboard.press("Enter")
  engine.release()
  await expect(toast(page).filter({ hasText: "could not read this repository’s agents" })).toBeVisible({
    timeout: 40_000,
  })
  engine.recover()
  await editor(page).click()
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.prompts.length).toBe(1)
  expect(sent.created).toEqual([`${HOME}/vector-codium`])
})

test("agents that cannot be read keep the message and say so", async ({ page }) => {
  const sent = await open(page)
  const engine = await slow(page, "vector-codium", 500)
  await pills(page).filter({ hasText: "vector-codium" }).click()
  await expect(chip(page, "project")).toHaveText("vector-codium")
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type("Explain the release script")
  await page.keyboard.press("Enter")
  engine.release()
  await expect(toast(page).filter({ hasText: "could not read this repository’s agents" })).toBeVisible({
    timeout: 40_000,
  })
  await expect(sendButton(page)).toBeEnabled()
  await expect(editor(page)).toHaveText("Explain the release script")
  expect(sent.created).toEqual([])
})

test("access taken back after a send that failed stays taken back on the way back to the draft", async ({ page }) => {
  await open(page, { home: true })
  let tries = 0
  await page.route(/\/session(?:\?|$)/, (route) => {
    if (route.request().method() !== "POST") return route.fallback()
    tries++
    return route.fulfill({
      status: 500,
      json: { name: "UnknownError", data: { message: "No" } },
      headers: { "access-control-allow-origin": "*" },
    })
  })
  const mode = page.locator('[data-vxs-part="new-dock"] [data-component="vxs-chip"][data-chip="mode"]')
  await mode.click()
  await page.getByRole("menuitemradio", { name: /^Full access/ }).click()
  await editor(page).click()
  await page.keyboard.type("Explain the release script")
  await page.keyboard.press("Enter")
  await expect(picker(page).getByRole("combobox")).toBeFocused()
  await page.keyboard.type("codium")
  await page.keyboard.press("Enter")
  await expect.poll(() => tries).toBe(1)
  await expect(mode).toHaveText(/Full access/)
  await expect(editor(page)).toHaveText("Explain the release script")
  await mode.click()
  await page.getByRole("menuitemradio", { name: /^Manual/ }).click()
  await expect(mode).toHaveText(/Manual/)
  await page.getByRole("button", { name: /^Review Fix Codium P8 CI/ }).click()
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(0)
  await page.goBack()
  await expect(editor(page)).toHaveText("Explain the release script")
  await expect(mode).toHaveText(/Manual/)
  await page.waitForTimeout(500)
  await expect(mode).toHaveText(/Manual/)
  expect(tries).toBe(1)
})

for (const [access, left] of [
  ["Full access", false],
  ["Manual", false],
  ["Full access", true],
  ["Manual", true],
] as const)
  test(`${access} chosen before the repository goes with the draft into the session the Editor makes${left ? ", also when its page is left meanwhile" : ""}`, async ({
    page,
  }) => {
    // The folder's own setting is the other one.
    const folder = `${base64Encode(`${HOME}/vector-codium`)}/*`
    await open(
      page,
      { home: true },
      {
        storage: { "vector.global.dat:permission": JSON.stringify({ autoAccept: { [folder]: access === "Manual" } }) },
        // An engine that keeps each session's mode, which every page of its server reads.
        before: () =>
          page.route(/\/experimental\/capabilities(?:\?|$)/, (route) =>
            route.fulfill({ json: { permissionMode: true }, headers: { "access-control-allow-origin": "*" } }),
          ),
      },
    )
    const told: string[] = []
    page.on("request", (request) => {
      if (request.method() !== "OPTIONS" && /\/session\/ses_new\/mode/.test(request.url()))
        told.push(request.postDataJSON().mode)
    })
    const failing = { on: true, asked: 0 }
    const gate = Promise.withResolvers<void>()
    await page.route(/\/session(?:\?|$)/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      failing.asked++
      if (!failing.on && left) await gate.promise
      if (!failing.on) return route.fallback()
      failing.on = false
      return route.fulfill({
        status: 500,
        json: { name: "UnknownError", data: { message: "No" } },
        headers: { "access-control-allow-origin": "*" },
      })
    })
    const mode = page.locator('[data-chip="mode"]:visible').first()
    await mode.click()
    await page.getByRole("menuitemradio", { name: /^Full access/ }).click()
    if (access === "Manual") {
      await mode.click()
      await page.getByRole("menuitemradio", { name: /^Manual/ }).click()
    }
    await editor(page).click()
    await page.keyboard.type("Explain the release script")
    await page.keyboard.press("Enter")
    await expect(picker(page).getByRole("combobox")).toBeFocused()
    await page.keyboard.type("codium")
    await page.keyboard.press("Enter")
    await expect.poll(() => failing.on).toBe(false)
    await expect(mode).toHaveAccessibleName(new RegExp(access))
    await page.locator('[data-vxs-part="mode-switch"]').getByRole("button", { name: "Editor" }).click()
    if (left) {
      await expect.poll(() => failing.asked).toBe(2)
      await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
      await expect(page).toHaveURL(/\/place\/settings/)
      gate.resolve()
    }
    await expect(page).toHaveURL(/ses_new/)
    await expect(mode).toHaveAccessibleName(new RegExp(access))
    if (left) await expect.poll(() => told).toEqual([access === "Manual" ? "manual" : "full"])
  })

const dock = (page: Page) => page.locator('[data-vxs-part="new-dock"]')
/** Without a pick, the model is the one the repository's config names. */
const configModel = (page: Page) =>
  page.route(/\/config(?:\?|$)/, (route) =>
    route.request().resourceType() === "document" || new URL(route.request().url()).pathname !== "/config"
      ? route.fallback()
      : route.fulfill({
          headers: { "access-control-allow-origin": "*" },
          json: { model: "vector-plan/claude-haiku-5-5" },
        }),
  )
/** Settings is a page of its own here: opened and closed again. */
const settingsAndBack = async (page: Page) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await expect(page).toHaveURL(/\/place\/settings/)
  await page.getByRole("button", { name: "Back to Vector", exact: true }).click()
}

test("Settings opened from a new session leaves its model, effort, speed and mode as they were picked", async ({
  page,
}) => {
  const sent = await open(page, {}, { before: () => configModel(page) })
  await expect(chip(page, "model")).toHaveText("Claude Haiku 5.5")
  await chip(page, "model").click()
  const models = page.getByRole("dialog", { name: "Choose model" })
  await models.getByRole("textbox", { name: "Search models" }).fill("Sonnet 5.5")
  await models.getByRole("button", { name: /^Claude Sonnet 5\.5/ }).click()
  await chip(page, "effort").click()
  await page.getByRole("radio", { name: "Extra" }).click()
  await page.keyboard.press("Escape")
  await page.locator('[data-vxs-part="new-dock"] [data-chip="speed"]').click()
  await page.getByRole("menuitemradio", { name: /^Fast/ }).click()
  await page.locator('[data-vxs-part="new-dock"] [data-chip="mode"]').click()
  await page.getByRole("menuitemradio", { name: /^Plan/ }).click()
  const row = page.locator('[data-vxs-part="new-dock"] [data-component="vxs-chip"]')
  const picked = async () => (await row.allInnerTexts()).map((text) => text.trim())
  await expect(chip(page, "model")).toHaveText(/Sonnet 5\.5/)
  await expect(chip(page, "effort")).toHaveText(/Extra/)
  const before = await picked()
  expect(before).toEqual(expect.arrayContaining(["Plan", "Fast", "Extra"]))

  // Search opens over the page.
  await page
    .locator("[data-vxs-sidebar]")
    .getByRole("button", { name: /^Search/ })
    .first()
    .click()
  await expect(page.getByRole("combobox").last()).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(row.first()).toBeVisible()
  expect(await picked()).toEqual(before)

  await settingsAndBack(page)
  await expect(page).toHaveURL(/\/new-session/)
  await expect.poll(picked).toEqual(before)

  await editor(page).click()
  await page.keyboard.type("Tidy the changelog")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.prompts.length).toBe(1)
  expect(JSON.parse(sent.prompts[0]!.body)).toMatchObject({ model: { modelID: expect.stringContaining("sonnet") } })

  // The same in the conversation it became, and the next new session starts afresh.
  await expect(page).toHaveURL(/ses_new/)
  const inChat = (name: string) => page.locator(`[data-component="vxs-chip"][data-chip="${name}"]`)
  await expect(inChat("mode")).toHaveText("Plan")
  await expect(inChat("speed")).toHaveText("Fast")
  await settingsAndBack(page)
  await expect(page).toHaveURL(/ses_new/)
  await expect(inChat("mode")).toHaveText("Plan")
  await expect(inChat("speed")).toHaveText("Fast")
  await page
    .locator("[data-vxs-sidebar]")
    .getByRole("button", { name: /^New session/ })
    .first()
    .click()
  await expect(page).toHaveURL(/\/new-session/)
  await expect(inChat("mode")).toHaveText("Manual")
  await expect(inChat("speed")).toHaveText("Normal")
})

test("two new sessions each keep their own picks, by Back and Forward, and a reload mixes nothing", async ({
  page,
}) => {
  await open(page, {}, { before: () => configModel(page) })
  const pick = async (model: string, speed: string, mode: string) => {
    await chip(page, "model").click()
    const models = page.getByRole("dialog", { name: "Choose model" })
    await models.getByRole("textbox", { name: "Search models" }).fill(model)
    await models
      .getByRole("button", { name: new RegExp(`^${model}`) })
      .first()
      .click()
    await dock(page).locator('[data-chip="speed"]').click()
    await page.getByRole("menuitemradio", { name: new RegExp(`^${speed}`) }).click()
    await dock(page).locator('[data-chip="mode"]').click()
    await page.getByRole("menuitemradio", { name: new RegExp(`^${mode}`) }).click()
  }
  const shows = async (words: string, ...picks: string[]) => {
    await expect(editor(page)).toHaveText(words)
    for (const [index, name] of ["model", "speed", "mode"].entries())
      await expect(dock(page).locator(`[data-chip="${name}"]`)).toHaveText(picks[index]!)
  }
  await expect(chip(page, "model")).toHaveText("Claude Haiku 5.5")
  await pick("Claude Sonnet 5.5", "Fast", "Plan")
  await editor(page).click()
  await page.keyboard.type("First")
  await page
    .locator("[data-vxs-sidebar]")
    .getByRole("button", { name: /^New session/ })
    .first()
    .click()
  await shows("", "Claude Haiku 5.5", "Normal", "Manual")
  await pick("GPT-6 Luna", "Quick", "Manual")
  await editor(page).click()
  await page.keyboard.type("Second")
  await page.goBack()
  await shows("First", "Claude Sonnet 5.5", "Fast", "Plan")
  await page.goForward()
  await shows("Second", "GPT-6 Luna", "Quick", "Manual")
  await page.goBack()
  await shows("First", "Claude Sonnet 5.5", "Fast", "Plan")

  // The words are saved, the picks last as long as the window.
  await page.reload()
  await shows("First", "Claude Haiku 5.5", "Normal", "Manual")
  await page.goForward()
  await shows("Second", "Claude Haiku 5.5", "Normal", "Manual")
})

test("Plan picked in a new session is not on in a chat opened from the sidebar, and is there again after it", async ({
  page,
}) => {
  await open(page)
  const mode = page.locator('[data-component="vxs-chip"][data-chip="mode"]')
  await mode.click()
  await page.getByRole("menuitemradio", { name: /^Plan/ }).click()
  await expect(mode).toHaveText("Plan")
  await editor(page).click()
  await page.keyboard.type("Plan the next release")
  await page
    .locator("[data-vxs-sidebar]")
    .getByRole("button", { name: /^Recheck keyboard focus/ })
    .click()
  await expect(page).toHaveURL(/\/session\//)
  await expect(page.locator('[data-vxs-part="new-dock"]')).toHaveCount(0)
  await expect(mode).toHaveText("Manual")
  await page.goBack()
  await expect(page).toHaveURL(/\/new-session/)
  await expect(mode).toHaveText("Plan")
})

// Every full page. Those without a button in the sidebar are opened by a command or another page.
for (const [place, verb] of [
  ["artifacts", "Artifacts"],
  ["automations", "Automations"],
  ["settings", "Settings"],
  ["connections", undefined],
  ["vectorscope", undefined],
  ["agent-dashboard", undefined],
] as const) {
  test(`the page ${place} opened from a new session gives back its words, files and picks, by Escape, Close and Back`, async ({
    page,
  }) => {
    const sent = await open(page, {}, { before: () => configModel(page) })
    await expect(chip(page, "model")).toHaveText("Claude Haiku 5.5")
    await chip(page, "model").click()
    const models = page.getByRole("dialog", { name: "Choose model" })
    await models.getByRole("textbox", { name: "Search models" }).fill("Sonnet 5.5")
    await models.getByRole("button", { name: /^Claude Sonnet 5\.5/ }).click()
    await chip(page, "effort").click()
    await page.getByRole("radio", { name: "Extra" }).click()
    await page.keyboard.press("Escape")
    await dock(page).locator('[data-chip="speed"]').click()
    await page.getByRole("menuitemradio", { name: /^Fast/ }).click()
    await dock(page).locator('[data-chip="mode"]').click()
    await page.getByRole("menuitemradio", { name: /^Plan/ }).click()
    await editor(page).click()
    await page.keyboard.type("Plan the next release")
    await dock(page)
      .locator('input[type="file"]')
      .setInputFiles(
        ["one.txt", "two.txt"].map((name) => ({ name, mimeType: "text/plain", buffer: Buffer.from(name) })),
      )
    const files = dock(page).getByRole("button", { name: /^Remove (one|two)\.txt$/ })
    await expect(files).toHaveCount(2)
    const picked = async () =>
      (await dock(page).locator('[data-component="vxs-chip"]').allInnerTexts()).map((text) => text.trim())
    const before = await picked()
    expect(before).toEqual(expect.arrayContaining(["Claude Sonnet 5.5", "Plan", "Fast", "Extra"]))

    const close = page
      .locator('[data-vxs="route-close"], [data-vxs="cover-back"]')
      .or(page.getByRole("button", { name: "Close Connected tools" }))
    for (const back of [() => page.keyboard.press("Escape"), () => close.click(), () => page.goBack()]) {
      if (verb)
        await page
          .locator("[data-vxs-sidebar]")
          .getByRole("button", { name: new RegExp(`^${verb}`) })
          .first()
          .click()
      if (!verb)
        await page.evaluate((path) => {
          history.pushState(null, "", path)
          dispatchEvent(new PopStateEvent("popstate"))
        }, `/place/${place}`)
      await expect(page).toHaveURL(new RegExp(`/place/${place}`))
      await expect(close).toBeVisible()
      await back()
      await expect(page).toHaveURL(/\/new-session/)
      await expect.poll(picked).toEqual(before)
      await expect(editor(page)).toHaveText("Plan the next release")
      await expect(files).toHaveCount(2)
    }

    await editor(page).click()
    await page.keyboard.press("Enter")
    await expect.poll(() => sent.prompts.length).toBe(1)
    const body = JSON.parse(sent.prompts[0]!.body)
    expect(body).toMatchObject({
      agent: "plan",
      model: { modelID: "claude-sonnet-5-5" },
      variant: "high",
      executionMode: "fast",
      parts: [{ text: "Plan the next release" }, { filename: "one.txt" }, { filename: "two.txt" }],
    })
  })
}

test("a message that waited keeps its model, effort and speed", async ({ page }) => {
  const sent = await open(page, { home: true })
  await chip(page, "model").click()
  const models = page.getByRole("dialog", { name: "Choose model" })
  await models.getByRole("textbox", { name: "Search models" }).fill("Sonnet 5.5")
  await models.getByRole("button", { name: /^Claude Sonnet 5\.5/ }).click()
  await expect(chip(page, "model")).toHaveText(/Sonnet 5\.5/)
  await chip(page, "effort").click()
  await page.getByRole("radio", { name: "Extra" }).click()
  await page.keyboard.press("Escape")
  await page.locator('[data-vxs-part="new-dock"] [data-chip="speed"]').click()
  await page.getByRole("menuitemradio", { name: /^Fast/ }).click()
  await editor(page).click()
  await page.keyboard.type("Explain the release script")
  await page.keyboard.press("Enter")
  await expect(picker(page).getByRole("combobox")).toBeFocused()
  await page.keyboard.type("codium")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.prompts.length).toBe(1)
  const body = JSON.parse(sent.prompts[0]!.body)
  expect(body.model.modelID).toContain("claude-sonnet-5-5")
  expect(body.variant).toBe("high")
  expect(body.executionMode).toBe("fast")
})

for (const noResearch of [false, true])
  test(`a message that waited ${noResearch ? "stays in the box where Deep research cannot run" : "keeps Deep research"}`, async ({
    page,
  }) => {
    const sent = await open(page, { home: true, noResearch })
    await page.locator('[data-vxs-part="new-dock"] [data-component="vxs-chip"][data-chip="speed"]').click()
    await page.getByRole("menuitemradio", { name: /^Deep research/ }).click()
    await editor(page).click()
    await page.keyboard.type("Explain the release script")
    await page.keyboard.press("Enter")
    await expect(picker(page).getByRole("combobox")).toBeFocused()
    await page.keyboard.type("codium")
    await page.keyboard.press("Enter")
    if (!noResearch) {
      await expect.poll(() => sent.prompts.length).toBe(1)
      expect(sent.prompts[0]!.body).toContain('"agent":"research"')
      return
    }
    await expect(toast(page).filter({ hasText: "Your message was not sent" })).toBeVisible()
    await expect(editor(page)).toHaveText("Explain the release script")
    expect(sent.prompts).toEqual([])
  })

test("the speed picked for a new session holds for its second message too", async ({ page }) => {
  const sent = await open(page)
  await page.locator('[data-vxs-part="new-dock"] [data-component="vxs-chip"][data-chip="speed"]').click()
  await page.getByRole("menuitemradio", { name: /^Fast/ }).click()
  await editor(page).click()
  await page.keyboard.type("Where is the release script?")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.prompts.length).toBe(1)
  expect(JSON.parse(sent.prompts[0]!.body).executionMode).toBe("fast")
  await expect(page).toHaveURL(/ses_new/)
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(0)
  await expect(page.locator('[data-component="vxs-chip"][data-chip="speed"]')).toHaveText(/Fast/)
})

test("Enter sends the first message and the draft becomes the session", async ({ page }) => {
  const sent = await open(page)
  await page.keyboard.press("Enter")
  await page.keyboard.type("Warn when a finding has no evidence")
  // What an empty session says is never on the screen on the way there.
  await page.evaluate(() => {
    const look = () => {
      const greeting = document.querySelector("[data-vector-session-empty]")
      if (greeting && getComputedStyle(greeting).opacity !== "0") document.documentElement.dataset.greeted = ""
      requestAnimationFrame(look)
    }
    look()
  })
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.prompts.length).toBe(1)
  expect(sent.created).toEqual([`${HOME}/vector`])
  expect(sent.prompts[0]!.body).toContain("Warn when a finding has no evidence")
  expect(sent.prompts[0]!.body).toContain('"variant":"medium"')
  await expect(page).toHaveURL(/ses_new/)
  await expect(page.locator("[data-vxs-new-session]")).toHaveCount(0)
  await expect(page.locator("html")).not.toHaveAttribute("data-greeted")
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
  await expect(picker(page).getByRole("combobox")).toBeFocused()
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
  await expect(picker(page).getByRole("combobox")).toBeFocused()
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

test("the keyboard moves through every level of Effort, and the branches' menu keeps it when the list arrives", async ({
  page,
}) => {
  // The list comes when the menu is open and its first row has the focus, with another branch before the current one.
  const list = Promise.withResolvers<void>()
  await open(
    page,
    {},
    {
      before: () =>
        page.route(/\/vcs\/branches(?:\?|$)/, async (route) => {
          await list.promise
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: { "access-control-allow-origin": "*" },
            body: JSON.stringify({
              branches: ["scope-evidence", "main", "codium"].map((name) => ({ name, current: name === "main" })),
            }),
          })
        }),
    },
  )
  await expect(editor(page)).toBeFocused()
  await chip(page, "effort").focus()
  await page.keyboard.press("Enter")
  const levels = page.getByRole("dialog", { name: "Effort" }).getByRole("radio")
  await expect(page.getByRole("radio", { name: "Balanced", exact: true })).toBeFocused()
  for (const [key, name] of [
    ["ArrowLeft", "Default"],
    ["ArrowLeft", "Light"],
    ["ArrowRight", "Default"],
    ["ArrowRight", "Balanced"],
    ["ArrowRight", "Extra"],
    ["ArrowRight", "Max"],
  ] as const) {
    await page.keyboard.press(key)
    await expect(levels.and(page.getByRole("radio", { name, exact: true }))).toBeFocused()
    await expect(chip(page, "effort")).toHaveText(name)
  }
  await page.keyboard.press("Escape")
  await expect(chip(page, "effort")).toBeFocused()

  await chip(page, "branch").focus()
  await page.keyboard.press("Enter")
  const rows = page.getByRole("menuitemradio")
  await expect(rows.and(page.locator(":focus"))).toHaveText("main")
  await expect(rows.filter({ hasText: "scope-evidence" })).toHaveCount(0)
  list.resolve()
  await expect(rows.filter({ hasText: "scope-evidence" })).toBeVisible()
  await expect(rows.and(page.locator(":focus"))).toHaveText("main")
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

for (const [name, reason] of [
  ["Vector Local", "off-in-local"],
  ["zero data retention", "not-zdr"],
]) {
  test(`with every connected model kept off by ${name}, the model chip and Send open the picker`, async ({ page }) => {
    const unavailable = [{ id: "anthropic", reason, message: "anthropic: off" }]
    const answer = {
      json: { all: [], connected: [], default: {}, unavailable },
      headers: { "access-control-allow-origin": "*" },
    }
    await open(page, {}, { before: () => page.route(/\/provider(?:\?|$)/, (route) => route.fulfill(answer)) })
    const models = page.getByRole("dialog", { name: "Choose model", exact: true })
    await chip(page, "model").click()
    await expect(models).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(models).toHaveCount(0)
    await editor(page).click()
    await page.keyboard.type("Explain the release script")
    await page.keyboard.press("Enter")
    await expect(models).toBeVisible()
    await expect(editor(page)).toHaveText("Explain the release script")
  })
}

test("a sign-in that fails in the browser says why; an account without models leads to a key", async ({ page }) => {
  await page.addInitScript(() => {
    const listeners = new Set<(status: unknown) => void>()
    const state = { now: { authenticated: false, pending: false } as unknown }
    const change = (next: unknown) => {
      state.now = next
      listeners.forEach((listener) => listener(next))
      return next
    }
    const account = {
      status: async () => state.now,
      start: async () => change({ authenticated: false, pending: true }),
      cancel: async () => change({ authenticated: false, pending: false }),
      onChange: (listener: (status: unknown) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
    Object.defineProperty(Object.prototype, "vectorAccount", {
      configurable: true,
      get() {
        return this && this.platform === "web" && typeof this.openLink === "function" ? account : undefined
      },
      set(value) {
        Object.defineProperty(this, "vectorAccount", { configurable: true, enumerable: true, writable: true, value })
      },
    })
    Object.assign(window, { signInEnds: change })
  })
  const ends = (status: object) =>
    page.evaluate((next) => (window as unknown as { signInEnds: (status: object) => void }).signInEnds(next), status)
  await open(page, { first: true })
  await step(page, 1).getByRole("button", { name: "Sign in to Vector" }).click()
  await expect(step(page, 1)).toContainText("Finish signing in in your browser")
  await ends({ authenticated: false, pending: false, error: "The link may have expired; start sign-in again." })
  await expect(step(page, 1)).toContainText("The link may have expired; start sign-in again.")
  await expect(step(page, 1).getByRole("button").first()).toHaveText("Sign in to Vector")

  await ends({ authenticated: true, pending: false, name: "You" })
  await expect(step(page, 1)).toContainText("your account has no models to use here yet")
  await expect(step(page, 1).getByRole("button")).toHaveText(["Use my own API key", "Models I host"])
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

test("the safe first task is for the agent, also in a box that waits for a terminal command", async ({ page }) => {
  await open(page, { setup: true })
  await editor(page).click()
  await page.keyboard.type("!")
  await expect(editor(page)).toHaveAttribute("aria-placeholder", /^Run a terminal command/)
  await step(page, 3).getByRole("button", { name: "Try it" }).click()
  await expect(editor(page)).not.toHaveText("")
  await expect(editor(page)).not.toHaveAttribute("aria-placeholder", /^Run a terminal command/)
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
  await expect(chip(page, "branch")).toHaveText("New worktree")
  await chip(page, "branch").click()
  await expect(menu.getByRole("menuitemradio", { name: "New worktree…" })).toHaveAttribute("aria-checked", "true")
  expect(switched).toEqual([])
  await menu.getByRole("menuitemradio", { name: "scope-evidence" }).click()
  await expect.poll(() => switched).toEqual(["scope-evidence"])
  await expect(toast(page).filter({ hasText: "scope-evidence" })).toBeVisible()
})

test("a new worktree from a draft in another worktree: its list, its switch and its start are that worktree's", async ({
  page,
}) => {
  const opened = `${HOME}/trees/one`
  const draft = { type: "draft", draftID: "in-a-worktree", server: "http://127.0.0.1:4096", directory: opened }
  const headers = { "access-control-allow-origin": "*" }
  const branch = { name: "release-notes" }
  const switched: string[] = []
  const made: string[] = []
  const folder = async (route: Route) =>
    new URL(route.request().url()).searchParams.get("directory") ??
    decodeURIComponent((await route.request().headerValue("x-vector-directory")) ?? "")
  /** Answers a read about the opened worktree; the scenario answers for the repository's own folder. */
  const inWorktree = (path: RegExp, answer: () => unknown) =>
    page.route(path, async (route) =>
      route.request().method() === "GET" && (await folder(route)) === opened
        ? route.fulfill({ json: answer(), headers })
        : route.fallback(),
    )
  const project = {
    id: "proj_vector",
    worktree: `${HOME}/vector`,
    vcs: "git",
    time: { created: 1, updated: 1 },
    sandboxes: [opened],
  }
  await open(
    page,
    {},
    {
      path: `/new-session?draftId=${draft.draftID}`,
      storage: { "vector.window.browser.dat:tabs": JSON.stringify([draft]) },
      before: async () => {
        await inWorktree(/\/project\/current(?:\?|$)/, () => project)
        await page.route(/\/project(?:\?|$)/, (route) =>
          route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())
            ? route.fulfill({ json: [project], headers })
            : route.fallback(),
        )
        await inWorktree(/\/vcs(?:\?|$)/, () => ({ branch: branch.name, default_branch: "main" }))
        await inWorktree(/\/vcs\/branches(?:\?|$)/, () => ({
          branches: ["main", "scope-evidence", "release-notes"].map((name) => ({
            name,
            current: name === branch.name,
          })),
        }))
        await page.route(/\/vcs\/switch(?:\?|$)/, async (route) => {
          if (route.request().method() !== "POST") return route.fallback()
          switched.push(await folder(route))
          return route.fulfill({ json: { branch: route.request().postDataJSON().branch }, headers })
        })
        await page.route(/\/experimental\/worktree(?:\?|$)/, async (route) => {
          if (route.request().method() !== "POST") return route.fallback()
          made.push(await folder(route))
          return route.fulfill({ json: { name: "two", branch: "two", directory: `${HOME}/trees/two` }, headers })
        })
      },
    },
  )
  await expect(chip(page, "branch")).toHaveText("release-notes")
  await chip(page, "branch").click()
  const menu = page.getByRole("menu")
  await menu.getByRole("menuitemradio", { name: "New worktree…" }).click()
  await expect(chip(page, "branch")).toHaveText("New worktree")
  await chip(page, "branch").click()
  await expect(menu.getByRole("menuitemradio", { name: "release-notes" })).toHaveAttribute("aria-checked", "true")
  await menu.getByRole("menuitemradio", { name: "scope-evidence" }).click()
  await expect.poll(() => switched).toEqual([opened])
  await editor(page).click()
  await page.keyboard.type("Rename the sync helpers")
  await page.keyboard.press("Enter")
  await expect.poll(() => made).toEqual([opened])
})

test("a message waits for the branch that is being switched to, and stays when the switch fails", async ({ page }) => {
  const sent = await open(page)
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const asked: string[] = []
  await page.route(/\/vcs\/switch(?:\?|$)/, async (route) => {
    const turn = asked.push(route.request().postDataJSON().branch) - 1
    await gates[turn]!.promise
    const headers = { "access-control-allow-origin": "*" }
    if (turn === 0) return route.fulfill({ status: 409, json: { name: "Conflict", data: { message: "No" } }, headers })
    return route.fulfill({ json: { branch: "scope-evidence" }, headers })
  })
  const button = page.locator('[data-vxs-part="new-dock"] [data-action="prompt-submit"]')
  await page.keyboard.type("Rename the sync helpers")
  const pick = async () => {
    await chip(page, "branch").click()
    await page.getByRole("menu").getByRole("menuitemradio", { name: "scope-evidence" }).click()
    await editor(page).click()
    await page.keyboard.press("Enter")
    await expect(button).toHaveAttribute("aria-busy", "true")
  }
  await pick()
  gates[0]!.resolve()
  await expect(button).toBeEnabled()
  await page.waitForTimeout(300)
  expect(sent.created).toEqual([])
  await expect(editor(page)).toHaveText("Rename the sync helpers")
  await pick()
  await page.waitForTimeout(300)
  expect(sent.created).toEqual([])
  gates[1]!.resolve()
  await expect.poll(() => sent.created).toEqual([`${HOME}/vector`])
  expect(asked).toEqual(["scope-evidence", "scope-evidence"])
})

test("a message waits for the last of two branch switches, each in the folder it was picked for", async ({ page }) => {
  const sent = await open(page)
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const asked: string[] = []
  await page.route(/\/vcs\/switch(?:\?|$)/, async (route) => {
    const branch = route.request().postDataJSON().branch
    const turn = asked.push(branch) - 1
    await gates[turn]!.promise
    return route.fulfill({ json: { branch }, headers: { "access-control-allow-origin": "*" } })
  })
  const pick = async (name: string) => {
    await chip(page, "branch").click()
    await page.getByRole("menu").getByRole("menuitemradio", { name }).click()
  }
  await page.keyboard.type("Rename the sync helpers")
  await pick("scope-evidence")
  await editor(page).click()
  await page.keyboard.press("Enter")
  await pick("hands")
  gates[0]!.resolve()
  await expect.poll(() => asked).toEqual(["scope-evidence", "hands"])
  await page.waitForTimeout(300)
  expect(sent.created).toEqual([])
  gates[1]!.resolve()
  await expect.poll(() => sent.created).toEqual([`${HOME}/vector`])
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
  await expect(chip(page, "branch")).toHaveText("main")
  await chip(page, "branch").click()
  await expect(place).toHaveAttribute("aria-checked", "false")
  await page.keyboard.press("Escape")
  // That answer holds when the repository changes.
  await pills(page).filter({ hasText: "vector-codium" }).click()
  await expect(chip(page, "branch")).toHaveText("codium")
  await chip(page, "branch").click()
  await expect(place).toHaveAttribute("aria-checked", "false")
})

test("a draft that asked for a new worktree starts in a plain folder without one", async ({ page }) => {
  const draft = {
    type: "draft",
    draftID: "to-a-folder",
    server: "http://127.0.0.1:4096",
    directory: HOME,
    worktree: "create",
  }
  const sent = await open(
    page,
    { home: true },
    {
      path: `/new-session?draftId=${draft.draftID}`,
      storage: { "vector.window.browser.dat:tabs": JSON.stringify([draft]) },
    },
  )
  const worktrees: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes("/experimental/worktree")) worktrees.push(request.url())
  })
  // The engine takes its time to say what kind of folder it is, and Enter does not wait for that.
  const known = Promise.withResolvers<void>()
  await page.route(/\/project\/current(?:\?|$)/, async (route) => {
    if (new URL(route.request().url()).searchParams.get("directory") === `${HOME}/fresh`) await known.promise
    return route.fallback()
  })
  await expect(chip(page, "project")).toBeVisible()
  await expect(chip(page, "branch")).toHaveCount(0)
  // A folder that is no repository: nothing offers a worktree, and nothing makes one.
  await page.getByRole("button", { name: "Open a folder…" }).click()
  const dialog = page.getByRole("dialog", { name: "Open a folder" })
  await dialog.getByLabel("Folder", { exact: true }).fill("~/fresh")
  await dialog.getByRole("button", { name: "Open", exact: true }).click()
  await expect(chip(page, "project")).toHaveText("fresh")
  await expect(editor(page)).toBeFocused()
  await page.keyboard.type("Sort these files")
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-vxs-part="new-dock"] [data-action="prompt-submit"]')).toHaveAttribute(
    "aria-busy",
    "true",
  )
  known.resolve()
  await expect.poll(() => [...worktrees.map(() => "worktree"), ...sent.created]).toEqual([`${HOME}/fresh`])
})

test("Local checkout is the folder that was opened, also one inside the repository", async ({ page }) => {
  const inside = `${HOME}/vector/packages/app`
  const draft = { type: "draft", draftID: "inside", server: "http://127.0.0.1:4096", directory: inside }
  const sent = await open(
    page,
    { inside: true },
    {
      path: `/new-session?draftId=${draft.draftID}`,
      storage: { "vector.window.browser.dat:tabs": JSON.stringify([draft]) },
    },
  )
  const place = (name: string) => page.getByRole("menu").getByRole("menuitemradio", { name })
  await chip(page, "branch").click()
  // The folder is no worktree, so it has no row of its own.
  await expect(place("Local checkout")).toHaveAttribute("aria-checked", "true")
  await expect(page.getByRole("menu").getByText("packages/app")).toHaveCount(0)
  await place("New worktree…").click()
  await chip(page, "branch").click()
  await place("Local checkout").click()
  await expect(chip(page, "branch")).toHaveText("main")
  await editor(page).click()
  await page.keyboard.type("Sort these files")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.created).toEqual([inside])
})

test("a git repository on no branch still has its branch menu", async ({ page }) => {
  await open(page, { detached: true })
  await expect(chip(page, "branch")).toHaveText("No branch")
  await chip(page, "branch").click()
  await expect(page.getByRole("menuitemradio", { name: "scope-evidence" })).toBeVisible()
  await page.getByRole("menuitemradio", { name: "New worktree…" }).click()
  await expect(chip(page, "branch")).toHaveText("New worktree")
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

for (const ready of [true, false])
  test(`the first message in a new worktree ${ready ? "goes out as soon as the worktree is ready" : "says at once that the worktree could not be made"}`, async ({
    page,
  }) => {
    const headers = { "access-control-allow-origin": "*" }
    const made = `${HOME}/vector-worktrees/calm-river`
    const report = {
      directory: made,
      payload: ready
        ? { type: "worktree.ready", properties: { name: "calm-river", branch: "calm-river" } }
        : { type: "worktree.failed", properties: { message: "The disk is full" } },
    }
    const engine = { reports: false }
    const sent = await open(
      page,
      {},
      {
        before: async () => {
          await page.route(/\/experimental\/worktree(?:\?|$)/, (route) =>
            route.request().method() === "POST"
              ? route.fulfill({ json: { name: "calm-river", directory: made }, headers })
              : route.fallback(),
          )
          // What the engine tells every window, whatever screen is open.
          await page.route(/\/global\/event(?:\?|$)/, (route) =>
            route.fulfill({
              headers: { ...headers, "content-type": "text/event-stream" },
              body: `retry: 200\n\n${engine.reports ? `data: ${JSON.stringify(report)}\n\n` : ": ok\n\n"}`,
            }),
          )
        },
      },
    )
    await chip(page, "branch").click()
    await page.getByRole("menu").getByRole("menuitemradio", { name: "New worktree…" }).click()
    await editor(page).click()
    await page.keyboard.type("Warn when a finding has no evidence")
    await page.keyboard.press("Enter")
    await expect(page).toHaveURL(/ses_new/)
    expect(sent.created).toEqual([made])
    // Its files are still being written: the message waits.
    await page.waitForTimeout(1_000)
    expect(sent.prompts).toEqual([])
    engine.reports = true
    if (ready) {
      await expect.poll(() => sent.prompts.length).toBe(1)
      expect(new URL(sent.prompts[0]!.url).searchParams.get("directory")).toBe(made)
      expect(sent.prompts[0]!.body).toContain("Warn when a finding has no evidence")
      return
    }
    await expect(page.getByText("The disk is full").first()).toBeVisible()
    await expect(page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()).toHaveText(
      "Warn when a finding has no evidence",
    )
    expect(sent.prompts).toEqual([])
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
  // A short name, so that the branch chip fits the row in every machine's font (else the picker has the choice).
  await pills(page).filter({ hasText: "vectordev.ai" }).click()
  await expect(chip(page, "project")).toHaveText("vectordev.ai")
  await expect(chip(page, "branch")).toHaveText("New worktree")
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
  await expect.poll(() => sent.created).toEqual([`${HOME}/vectordev.ai`])
})

test("a draft whose worktree is gone says which one, and Local checkout can be picked", async ({ page }) => {
  const draft = { type: "draft", draftID: "left-behind", server: "http://127.0.0.1:4096", directory: `${HOME}/vector` }
  const sent = await open(
    page,
    {},
    {
      path: `/new-session?draftId=${draft.draftID}`,
      storage: {
        "vector.window.browser.dat:tabs": JSON.stringify([{ ...draft, worktree: `${HOME}/vector-worktrees/gone` }]),
      },
    },
  )
  await chip(page, "branch").click()
  const place = (name: string) => page.getByRole("menu").getByRole("menuitemradio", { name })
  await expect(place("gone")).toHaveAttribute("aria-checked", "true")
  await place("Local checkout").click()
  await editor(page).click()
  await page.keyboard.type("Rename the sync helpers")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent.created).toEqual([`${HOME}/vector`])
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
    const said = page.getByText("Vector could not read this repository’s models.")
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

for (const on of [true, false])
  test(`${on ? "" : "in today's design, "}a terminal command typed but not sent is still one after a visit to another session and a restart`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1360, height: 860 })
    const setup = base()
    await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    await seedSignature(page, { on, storage: setup.storage })
    await page.goto(setup.paths.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    const box = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
    const ran: string[] = []
    await page.route(/\/session\/[^/]+\/(?:shell|prompt_async)(?:\?|$)/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback()
      const url = new URL(route.request().url())
      const body = route.request().postData() ?? ""
      ran.push(
        `${url.pathname.split("/").at(-1)} ${["npm publish", "Say hello"].find((words) => body.includes(words))}`,
      )
      await route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } })
    })
    // Within the window, as the browser's Back does.
    const go = (path: string) =>
      page.evaluate((to) => {
        history.pushState({}, "", to)
        dispatchEvent(new PopStateEvent("popstate"))
      }, path)
    const first = page.url()
    await box.click()
    await page.keyboard.type("!npm publish")
    await expect(box).toHaveText("npm publish")
    await go(first.replace("ses_warn", "ses_installer"))
    await expect(page).toHaveURL(/ses_installer/)
    await expect(page.locator("main").getByText("Shorten Windows installer progress copy").first()).toBeVisible()
    // The other session's box is a message box.
    await expect(box).toHaveText("")
    await box.click()
    await page.keyboard.type("Say hello")
    await expect(box).toHaveText("Say hello")
    await page.keyboard.press("Enter")
    await expect.poll(() => ran).toEqual(["prompt_async Say hello"])
    await go(first)
    await expect(page).toHaveURL(first)
    await expect(box).toHaveText("npm publish")
    await page.reload()
    await expect(box).toHaveText("npm publish")
    await box.click()
    await page.keyboard.press("Enter")
    await expect.poll(() => ran).toEqual(["prompt_async Say hello", "shell npm publish"])
  })

test("a message waiting for its models is sent once after switching session and back", async ({ page }) => {
  const held = Promise.withResolvers<void>()
  const prompts: string[] = []
  await page.setViewportSize({ width: 1360, height: 860 })
  const setup = base()
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.route(/\/provider(?:\?|$)/, async (route) => {
    if (new URL(route.request().url()).searchParams.get("directory") === setup.directory) await held.promise
    return route.fallback()
  })
  await page.route(/\/session\/[^/]+\/prompt_async(?:\?|$)/, (route) => {
    prompts.push(`${new URL(route.request().url()).pathname} ${route.request().postData()}`)
    return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } })
  })
  await seedSignature(page, { storage: setup.storage })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const box = page.locator('[data-component="prompt-input"]').filter({ visible: true }).first()
  const row = (title: string) => page.locator("[data-vxs-sidebar]").getByText(title, { exact: true }).first()
  await box.click()
  await page.keyboard.type("Say it once")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  await page
    .locator("[data-vxs-sidebar]")
    .getByText(/^Show \d+ more$/)
    .first()
    .click()
  await row("Shorten Windows installer progress copy").click()
  await expect(page).toHaveURL(/ses_installer/)
  await expect(box).toHaveText("")
  await box.click()
  await page.keyboard.type("And this once")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  await row("Warn on review model evidence").click()
  await expect(page).toHaveURL(/ses_warn/)
  await expect(box).toHaveText("Say it once")
  await box.click()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  expect(prompts).toEqual([])
  held.resolve()
  await expect.poll(() => prompts.length).toBeGreaterThan(0)
  await page.waitForTimeout(1500)
  // The message of the session that was left stays in its box.
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toContain("/session/ses_warn/")
  expect(prompts[0]).toContain("Say it once")
  await row("Shorten Windows installer progress copy").click()
  await expect(box).toHaveText("And this once")
})

for (const first of [true, false])
  test(`Settings opens while ${first ? "a first start" : "a repository"} is still being read`, async ({ page }) => {
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(String(error)))
    const held = Promise.withResolvers<void>()
    await open(
      page,
      { first },
      {
        path: first ? "/" : undefined,
        reading: true,
        before: () =>
          page.route(/\/agent(?:\?|$)/, async (route) => {
            if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
            await held.promise
            return route.fallback()
          }),
      },
    )
    await page.getByRole("button", { name: "Settings", exact: true }).click()
    await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
    held.resolve()
    await page.waitForTimeout(300)
    await expect(page.locator('[data-vxs-settings="root"]')).toBeVisible()
    expect(errors).toEqual([])
  })
