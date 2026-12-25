// The Browser beside the chat (U20, board Browser A). The page is a native view of the desktop app, so these tests
// drive the panel over a stand-in for the desktop (signature-scenarios/browser.ts): what they prove is which commands
// the panel sends, when it hides the view, and what it shows. No real site is opened.
// Run: bunx playwright test e2e/signature/browser.spec.ts (CI only).
import { expect, test, type Page, type Request } from "@playwright/test"
import { PreviewReport } from "@vectordevai/core/preview-report"
import { base64Encode } from "@vectordevai/core/util/encode"
import { installScenario } from "../tools/signature-scenarios/base"
import scenario, {
  PAGE_ERRORS,
  pageReport,
  REDIRECTS,
  TABLET_ID,
  type BrowserOptions,
  type FakeCommand,
} from "../tools/signature-scenarios/browser"
import workflowReview from "../tools/signature-scenarios/workflow-review"
import { installDoorFixtures } from "./doors-fixture"
import { seedSignature } from "./flag"

type FakeDesktop = {
  sent: FakeCommand[]
  agent(command: FakeCommand): void
  activity(tabs: number): void
  crash(): void
  tell(told: { failed?: { code: number; url: string }; refused?: "download" | "device" }): void
  elsewhere(url: string, busy: boolean): void
  endPicks(): void
  inspect(event: Omit<PreviewReport.Event, "contextId">): void
  view(): { shown: boolean; x: number; y: number; width: number; height: number }
}

const SIDEBAR_KEY = "vector.global.dat:shell.sidebar"

async function open(
  page: Page,
  input: BrowserOptions & {
    on?: boolean
    sidebar?: number
    scale?: number
    larger?: boolean
    pane?: string
    capabilities?: Record<string, unknown>
  } = {},
) {
  const setup = scenario(input)
  if (input.capabilities) setup.mock.capabilities = { ...setup.mock.capabilities, ...input.capabilities }
  const requests: Request[] = []
  page.on("request", (request) => requests.push(request))
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: input.on ?? true,
    settings: { accessibility: { uiScale: input.scale ?? 1, largerClickTargets: input.larger ?? false } },
    storage: {
      ...setup.storage,
      [SIDEBAR_KEY]: JSON.stringify({ mode: "expanded", width: input.sidebar ?? 383 }),
    },
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const posts = (path: RegExp) =>
    requests.filter((request) => request.method() === "POST" && path.test(new URL(request.url()).pathname))
  if (input.on === false) return { posts }
  await page.locator('[data-vxs-tool="panels"]').click()
  await page
    .locator("[data-vxs-panels-menu]")
    .getByRole("menuitemradio", { name: input.pane ?? "Browser" })
    .click()
  await expect(input.pane ? page.locator('#review-panel [data-vxs-part="panel-strip"]') : browser(page)).toBeVisible()
  // The menu takes the focus to its button as it goes, which is after the panel is there: a test that types before
  // that loses what it typed.
  await expect(page.locator("[data-vxs-panels-menu]")).toHaveCount(0)
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 50)))
  return { posts }
}

const browser = (page: Page) => page.locator("#review-panel [data-vxs-browser]")
const run = (page: Page) => browser(page).locator('[data-vxs-part="browser-run"]')
const steps = (page: Page) => browser(page).locator('[data-vxs-part="browser-steps"]')
const view = (page: Page) => page.evaluate(() => (window as unknown as { __browser: FakeDesktop }).__browser.view())
const sent = (page: Page, command: string) =>
  page.evaluate(
    (name) => (window as unknown as { __browser: FakeDesktop }).__browser.sent.filter((item) => item.command === name),
    command,
  )
const agent = (page: Page, command: FakeCommand) =>
  page.evaluate((input) => (window as unknown as { __browser: FakeDesktop }).__browser.agent(input), command)

for (const sidebar of [228, 383, 460]) {
  test(`the page fills its place in the panel with the sidebar at ${sidebar}`, async ({ page }) => {
    await open(page, { browser: "idle", sidebar })
    await expect.poll(async () => (await view(page)).shown).toBe(true)
    const place = browser(page).locator('[data-slot="viewport"]')
    await expect
      .poll(async () => {
        const [native, box] = [await view(page), await place.boundingBox()]
        return (
          box &&
          [native.x - box.x, native.y - box.y, native.width - box.width, native.height - box.height].map(Math.round)
        )
      })
      .toEqual([0, 0, 0, 0])
    // Both pages are open and the front one can be read, also in the narrowest panel.
    await browser(page)
      .getByRole("tab", { name: /vectordev.ai/ })
      .click()
    await expect
      .poll(async () => {
        const list = (await browser(page).getByRole("tablist").boundingBox())!
        const tab = (await browser(page)
          .getByRole("tab", { name: /vectordev.ai/ })
          .boundingBox())!
        return (
          (Math.min(tab.x + tab.width, list.x + list.width) - Math.max(tab.x, list.x)) / Math.min(tab.width, list.width)
        )
      })
      .toBeGreaterThanOrEqual(0.5)
    // Every control of the two rows is inside the panel.
    const panel = (await page.locator("#review-panel").boundingBox())!
    for (const name of ["Close browser", "Pick an element", "Go back"]) {
      const box = (await browser(page).getByRole("button", { name, exact: true }).boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(panel.x)
      expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width)
    }
  })
}

test("taking over stops the run once and keeps the page; giving back sends Vector on", async ({ page }) => {
  const { posts } = await open(page, { browser: "driving" })
  await expect(browser(page)).toHaveAttribute("data-phase", "driving")
  await run(page).getByRole("button", { name: "Take over" }).click()
  await expect(browser(page)).toHaveAttribute("data-phase", "control")
  await expect.poll(() => posts(/\/abort$/).length).toBe(1)
  expect((await view(page)).shown).toBe(true)
  await expect(steps(page).getByRole("note")).toBeVisible()
  // The button that was pressed is gone; the one in its place has the focus.
  await expect(run(page).getByRole("button", { name: "Give back" })).toBeFocused()
  await run(page).getByRole("button", { name: "Give back" }).click()
  await expect.poll(() => posts(/\/prompt_async$/).length).toBe(1)
  expect(posts(/\/prompt_async$/)[0]!.postDataJSON()).toMatchObject({
    agent: "build",
    model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
    parts: [{ type: "text", text: "Continue from the page as it is now." }],
  })
})

test("giving back sends Vector on in the mode the message box shows", async ({ page }) => {
  // Nobody has sent from this conversation's message box yet, so the engine knows no mode for it.
  const { posts } = await open(page, { browser: "driving", capabilities: { permissionMode: true } })
  const refuse = { mode: true }
  await page.route(/\/session\/[^/]+\/mode(?:\?|$)/, (route) =>
    refuse.mode
      ? route.fulfill({
          status: 403,
          headers: { "access-control-allow-origin": "*" },
          json: { name: "ForbiddenError", data: { message: "No" } },
        })
      : route.fallback(),
  )
  await run(page).getByRole("button", { name: "Take over" }).click()
  const back = run(page).getByRole("button", { name: "Give back" })
  await back.click()
  await expect(page.getByText("Vector could not change the mode")).toBeVisible()
  await expect(browser(page)).toHaveAttribute("data-phase", "control")
  expect(posts(/\/prompt_async$/)).toHaveLength(0)
  refuse.mode = false
  await back.click()
  const sent = () => posts(/\/(?:mode|prompt_async)$/)
  await expect
    .poll(() => sent().map((request) => new URL(request.url()).pathname.split("/").at(-1)))
    .toEqual(["mode", "mode", "prompt_async"])
  expect(sent()[1]!.postDataJSON()).toMatchObject({ mode: "manual" })
})

test("picking another tab while Vector drives takes the page over first", async ({ page }) => {
  const { posts } = await open(page, { browser: "driving" })
  expect(posts(/\/abort$/)).toHaveLength(0)
  await browser(page)
    .getByRole("tab", { name: /Codium/ })
    .click()
  await expect(browser(page)).toHaveAttribute("data-phase", "control")
  await expect.poll(() => posts(/\/abort$/).length).toBe(1)
  await expect.poll(() => sent(page, "switchTab")).toMatchObject([{ tabId: "tab_1" }])
  await expect(browser(page).getByRole("tab", { name: /Codium/ })).toHaveAttribute("aria-selected", "true")
})

test("the desktop is told that the user has the page, and that they have not when Vector could not be stopped", async ({
  page,
}) => {
  await open(page, { browser: "driving" })
  expect(await sent(page, "setHeld")).toEqual([])
  const stopping = { fail: () => {} }
  const asked = new Promise<void>((resolve) => (stopping.fail = resolve))
  await page.route(/\/abort(\?|$)/, async (route) => {
    await asked
    await route.fulfill({ status: 500, contentType: "application/json", body: "{}" })
  })
  await run(page).getByRole("button", { name: "Take over" }).click()
  await expect.poll(() => sent(page, "setHeld")).toMatchObject([{ held: true }])
  stopping.fail()
  await expect.poll(() => sent(page, "setHeld")).toMatchObject([{ held: true }, { held: false }])
})

test("the page the user took over stays in front while another session's Vector types in its own browser", async ({
  page,
}) => {
  await open(page, { browser: "driving" })
  await run(page).getByRole("button", { name: "Take over" }).click()
  await expect.poll(() => sent(page, "setHeld")).toMatchObject([{ held: true }])
  await browser(page).getByRole("button", { name: "Give back" }).focus()
  const before = {
    view: await view(page),
    address: await browser(page).getByRole("textbox").first().inputValue(),
    tabs: await browser(page).getByRole("tab").allTextContents(),
    commands: await page.evaluate(() => (window as unknown as { __browser: FakeDesktop }).__browser.sent.length),
  }
  await page.evaluate(() => {
    const desktop = (window as unknown as { __browser: FakeDesktop }).__browser
    Array.from({ length: 20 }).forEach((_, index) =>
      desktop.elsewhere(`http://localhost:4400/form?step=${index}`, index % 2 === 0),
    )
  })
  await page.waitForTimeout(500)
  await expect(browser(page)).toHaveAttribute("data-phase", "control")
  await expect(browser(page).getByRole("button", { name: "Give back" })).toBeFocused()
  expect(await view(page)).toEqual(before.view)
  expect(await browser(page).getByRole("textbox").first().inputValue()).toBe(before.address)
  expect(await browser(page).getByRole("tab").allTextContents()).toEqual(before.tabs)
  // Nothing was asked of the desktop for it, so the hold on the keyboard stands (the desktop's part: "no other task's
  // agent takes the keyboard while the user has a page", browser-agent-tabs.test.ts).
  const sentNow = await page.evaluate(() =>
    (window as unknown as { __browser: FakeDesktop }).__browser.sent.map((item) => item.command),
  )
  expect(sentNow.slice(before.commands).filter((command) => command !== "setBounds")).toEqual([])
})

test("Private pressed while a new tab loads is for the page on screen, not for the one before it", async ({ page }) => {
  await open(page, { browser: "idle" })
  await browser(page).getByRole("button", { name: "New tab", exact: true }).click()
  await page.keyboard.type("http://localhost:4321/hangs")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent(page, "openTab")).toHaveLength(1)
  const share = browser(page).getByRole("button", { name: "Share this page with Vector" })
  await share.click()
  await expect.poll(() => sent(page, "setShared")).toHaveLength(1)
  const [asked] = await sent(page, "setShared")
  expect(asked!.tabId ?? "tab_10").toBe("tab_10")
  await expect(share).toHaveText("Private")
})

test("the first address stays in the panel while its site has not answered", async ({ page }) => {
  await open(page, { browser: "empty" })
  await browser(page).getByRole("textbox").first().fill("http://localhost:4321/hangs")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent(page, "openUrl")).toHaveLength(1)
  await page.waitForTimeout(400)
  await expect(browser(page).locator('[data-slot="viewport"]')).not.toHaveAttribute("data-blank")
  await expect(browser(page).getByRole("textbox").first()).toHaveValue("http://localhost:4321/hangs")
})

test("when only a private page is left, a blank tab is in front until the user picks it", async ({ page }) => {
  await open(page, { browser: "idle" })
  await browser(page)
    .getByRole("tab", { name: /Codium/ })
    .click()
  await browser(page).getByRole("button", { name: "Share this page with Vector" }).click()
  await agent(page, { command: "openTab", url: "http://localhost:4321/vectors" })
  await agent(page, { command: "closeTab", tabId: "tab_2" })
  await agent(page, { command: "closeTab", tabId: "tab_10" })
  await expect(browser(page).getByRole("tab", { name: "New tab" })).toHaveAttribute("aria-selected", "true")
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  // The panel opened anew says the same, and closing the blank tab shows the private page.
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Context" }).click()
  await expect(browser(page)).toHaveCount(0)
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Browser" }).click()
  await expect(browser(page).getByRole("tab", { name: "New tab" })).toHaveAttribute("aria-selected", "true")
  await browser(page).getByRole("button", { name: "Close New tab" }).click()
  await expect.poll(async () => (await sent(page, "switchTab")).at(-1)).toMatchObject({ tabId: "tab_1" })
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await expect(browser(page).getByRole("tab", { name: /Codium/ })).toHaveAttribute("aria-selected", "true")
})

// The desktop with two private pages and none in front, as Vector leaves it when it closes its own.
async function onlyPrivate(page: Page, state: "idle" | "driving") {
  const opened = await open(page, { browser: state })
  await agent(page, { command: "setShared", tabId: "tab_1", shared: false })
  await agent(page, { command: "openTab", url: "http://localhost:4321/vectors" })
  await agent(page, { command: "setShared", tabId: "tab_2", shared: false })
  await agent(page, { command: "closeTab", tabId: "tab_10" })
  await expect(browser(page).getByRole("tab", { name: "New tab" })).toHaveAttribute("aria-selected", "true")
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  return opened
}

test("an address entered with only private pages left opens in the panel", async ({ page }) => {
  await onlyPrivate(page, "idle")
  await browser(page).getByRole("textbox").first().fill("http://localhost:4321/codium")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent(page, "openTab")).toHaveLength(1)
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await page.waitForTimeout(300)
  await expect(browser(page).getByRole("tab", { name: "New tab" })).toHaveCount(0)
  await expect(browser(page).getByRole("textbox").first()).toHaveValue("http://localhost:4321/codium")
})

test("a page picked with none in front shows at once, and a later pick stays", async ({ page }) => {
  await onlyPrivate(page, "idle")
  await page.evaluate(() => {
    const api = (window as unknown as { api: { runBrowserAgent(input: FakeCommand): Promise<unknown> } }).api
    const real = api.runBrowserAgent
    // The first page answers late.
    api.runBrowserAgent = (input) => {
      const report = real(input)
      if (input.command !== "switchTab" || input.tabId !== "tab_1") return report
      return new Promise((resolve) => setTimeout(() => resolve(real({ command: "listTabs" })), 1_500))
    }
  })
  await browser(page)
    .getByRole("tab", { name: /Codium/ })
    .click()
  await expect(browser(page).getByRole("tab", { name: /Codium/ })).toHaveAttribute("aria-selected", "true", {
    timeout: 1_200,
  })
  const other = browser(page)
    .getByRole("tab", { name: /vectordev.ai|Browser/ })
    .last()
  await other.click()
  await page.waitForTimeout(2_000)
  await expect(other).toHaveAttribute("aria-selected", "true")
  expect((await sent(page, "switchTab")).map((item) => item.tabId)).toEqual(["tab_1", "tab_2"])
})

test("with no page of Vector's there is none to show, and its run goes on", async ({ page }) => {
  const { posts } = await onlyPrivate(page, "driving")
  await expect(browser(page)).toHaveAttribute("data-phase", "driving")
  await expect(run(page).getByRole("button", { name: "Show" })).toHaveCount(0)
  expect(posts(/\/abort$/)).toHaveLength(0)
})

test("a page that crashed is said to have", async ({ page }) => {
  await open(page, { browser: "idle" })
  await page.evaluate(() => (window as unknown as { __browser: FakeDesktop }).__browser.crash())
  await expect(page.getByText("This page stopped working", { exact: true })).toBeVisible()
})

test("a page that did not load and a stopped download are told in plain words, but not while Vector drives", async ({
  page,
}) => {
  await open(page, { browser: "idle" })
  const tell = (told: Parameters<FakeDesktop["tell"]>[0]) =>
    page.evaluate((item) => (window as unknown as { __browser: FakeDesktop }).__browser.tell(item), told)
  const failed = { failed: { code: -105, url: "https://shop.example/a" } }
  await tell(failed)
  const toast = page.locator('[data-vxs="toast"]')
  await expect(toast).toContainText("There is no site at shop.example. Check the address.")
  await toast.getByRole("button").click()
  await tell({ refused: "download" })
  await expect(toast).toContainText("Downloads are off in Vector’s browser.")

  await open(page, { browser: "driving" })
  await tell(failed)
  await tell({ refused: "download" })
  // The crash is told after them, so nothing of theirs is still to come.
  await page.evaluate(() => (window as unknown as { __browser: FakeDesktop }).__browser.crash())
  await expect(toast).toContainText("This page stopped working")
  await expect(toast).toHaveCount(1)
})

test("an address keeps when Vector cannot be stopped, and the next try asks again", async ({ page }) => {
  const { posts } = await open(page, { browser: "driving" })
  await page.route(/\/abort(\?|$)/, () => undefined)
  const field = browser(page).getByRole("textbox").first()
  await field.fill("http://localhost:4321/mine")
  await field.press("Enter")
  await expect(page.getByText("Couldn’t stop the run", { exact: true })).toBeVisible({ timeout: 8_000 })
  await expect(field).toHaveValue("http://localhost:4321/mine")
  await expect(browser(page)).toHaveAttribute("data-phase", "driving")
  expect(await sent(page, "openUrl")).toEqual([])
  await field.press("Enter")
  await expect.poll(() => posts(/\/abort$/).length).toBe(2)
  // The user goes on in the chat: what is kept for them goes when another page comes.
  await page.locator('[data-component="prompt-input"]').first().click()
  await expect(field).toHaveValue("http://localhost:4321/mine", { timeout: 8_000 })
  await expect(field).not.toBeFocused()
  await agent(page, { command: "openUrl", url: "http://localhost:4321/moved" })
  await expect(field).toHaveValue("http://localhost:4321/moved")
})

test("Review in the full view gives the keyboard to the chat card", async ({ page }) => {
  await open(page, { browser: "waiting", tabs: false, stage: true, chatCard: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await expect.poll(async () => (await sent(page, "card")).length).toBeGreaterThan(0)
  expect((await sent(page, "card")).filter((item) => item.focus)).toEqual([])
  await run(page).getByRole("button", { name: "Review" }).click()
  await expect.poll(async () => (await sent(page, "card")).filter((item) => item.focus && item.bounds)).toHaveLength(1)
})

test("Review in the sidebar gives the keyboard to the chat card too", async ({ page }) => {
  await open(page, { browser: "waiting", tabs: false, stage: true, chatCard: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await expect.poll(async () => (await sent(page, "card")).length).toBeGreaterThan(0)
  await page.locator('[data-vxs-part="tree-row"]:has([aria-current="page"]) [data-component="vxs-live-review"]').click()
  await expect.poll(async () => (await sent(page, "card")).filter((item) => item.focus && item.bounds)).toHaveLength(1)
})

test("asked from the window it floats in, the chat card's ask takes no answer from a second press", async ({
  page,
}) => {
  const setup = scenario({ browser: "waiting", tabs: false, chatCard: true })
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.documentElement) document.documentElement.dataset.vxsSurface = "chat"
    }).observe(document, { childList: true })
    new BroadcastChannel("vector.browser").onmessage = (event) => {
      if (event.data.type === "act") Object.assign(window, { __key: event.data.key })
    }
  })
  const answers: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /\/permissions?\//.test(request.url())) answers.push(request.url())
  })
  await page.setViewportSize({ width: 380, height: 540 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: { ...setup.storage } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const ask = page.locator("[data-vxs-ask]")
  await expect(ask).toHaveAttribute("data-armed", "")
  await page.waitForTimeout(1000)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  // The main window says it by the key both copies share. The card tells it when it asks for its sources.
  await page.evaluate(
    (name) => window.dispatchEvent(new CustomEvent(name, { detail: {} })),
    "vector:open-research-sources",
  )
  const key = () => page.evaluate(() => (window as unknown as { __key?: string }).__key)
  await expect.poll(key).toBeTruthy()
  await page.evaluate(
    (key) => new BroadcastChannel("vector.browser").postMessage({ type: "act", key, act: { do: "review" } }),
    await key(),
  )
  await expect(ask.locator("button:focus")).toHaveCount(1)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(1000)
  expect(answers).toEqual([])
})

test("many tab changes at once ask the desktop for its list once, and once more after", async ({ page }) => {
  await open(page, { browser: "idle" })
  await page.waitForTimeout(300)
  const before = (await sent(page, "listTabs")).length
  await page.evaluate(() =>
    Array.from({ length: 50 }).forEach(() => (window as unknown as { __browser: FakeDesktop }).__browser.activity(9)),
  )
  await page.waitForTimeout(500)
  expect((await sent(page, "listTabs")).length - before).toBeLessThanOrEqual(2)
})

test("the keyboard stays with the notices about helpers' browsers while they change and go", async ({ page }) => {
  type News = { __news(contextId: string, title: string): void }
  const helpers = ["ses_helper_a", "ses_helper_b"]
  const setup = scenario({ browser: "idle" })
  const sessions = setup.mock.sessions as { id: string }[]
  const chat = sessions.find((item) => item.id === TABLET_ID)!
  sessions.push(...helpers.map((id) => ({ ...chat, id, title: id, parentID: TABLET_ID })))
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: setup.storage })
  await page.addInitScript(() => {
    type Listener = (event: unknown) => void
    const api = (window as unknown as { api: { onBrowserAgentActivity(listener: Listener): () => void } }).api
    const listeners = new Set<Listener>()
    const own = api.onBrowserAgentActivity
    api.onBrowserAgentActivity = (listener) => {
      listeners.add(listener)
      return own(listener)
    }
    Object.assign(window, {
      __news: (contextId: string, title: string) =>
        listeners.forEach((listener) =>
          listener({
            contextId,
            title,
            url: "http://localhost:5173/",
            tabs: 1,
            busy: true,
            shown: false,
            closed: false,
          }),
        ),
    })
  })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const news = (contextId: string, title: string) =>
    page.evaluate(([id, name]) => (window as unknown as News).__news(id, name), [contextId, title])
  const notices = page.locator('[data-component="browser-activity"]')
  await expect(async () => {
    for (const id of helpers) await news(id, `Page of ${id}`)
    await expect(notices.getByRole("button", { name: "Dismiss" })).toHaveCount(2, { timeout: 500 })
  }).toPass()

  // News of a browser does not take the keyboard off its notice.
  const first = notices.getByRole("button", { name: "Dismiss" }).first()
  await first.focus()
  await news(helpers[0], "Another page")
  await news(helpers[1], "Another page")
  await expect(notices.getByText("Another page")).toHaveCount(2)
  await expect(first).toBeFocused()

  // "x" gives it to the notice that is left, and the last one to the message box.
  await page.keyboard.press("Enter")
  await expect(notices.getByRole("button", { name: "Dismiss" })).toHaveCount(1)
  await expect(notices.getByRole("button", { name: "Dismiss" })).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(notices).toBeHidden()
  await expect(page.locator('[data-component="prompt-input"]')).toBeFocused()
})

test("a browser that was open at the last start comes back without taking the keyboard", async ({ page }) => {
  await open(page, { browser: "empty" })
  await expect(browser(page).getByRole("textbox").first()).toBeFocused()
  // A window of its own, as at a start: a reload would still count as used by a person.
  const next = await page.context().newPage()
  const setup = scenario({ browser: "empty" })
  await installScenario(next, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await next.goto(setup.paths.session)
  await next.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await expect(browser(next).getByRole("textbox").first()).toBeVisible()
  // Longer than the panel waits before it asks for the keyboard.
  await next.waitForTimeout(1_000)
  await expect(browser(next).getByRole("textbox").first()).not.toBeFocused()
  await expect(browser(next).getByRole("tab").first()).not.toBeFocused()
})

test("with larger click targets the address and the tabs stay inside their rows", async ({ page }) => {
  await open(page, { browser: "idle", larger: true })
  const inside = (part: string, whole: string) =>
    browser(page).evaluate(
      (root, names) => {
        const inner = root.querySelector(names.part)!.getBoundingClientRect()
        const outer = root.querySelector(names.whole)!.getBoundingClientRect()
        return inner.height >= 42 && inner.top >= outer.top && inner.bottom <= outer.bottom
      },
      { part, whole },
    )
  expect(await inside("[data-vxs-part=browser-address] input", "[data-vxs-part=browser-address]")).toBe(true)
  expect(await inside("[data-vxs-part=browser-tabs] [role=tab]", "[data-vxs-part=browser-tabs] [role=tablist]")).toBe(
    true,
  )
  expect(await inside("[data-vxs-part=browser-tabs] [role=tab]", "[data-vxs-part=browser-tabs]")).toBe(true)
})

test("the first address of an empty browser has its place before it is opened", async ({ page }) => {
  await open(page, { browser: "empty" })
  await browser(page).getByRole("textbox").first().fill("http://localhost:4321/codium")
  await page.keyboard.press("Enter")
  await expect.poll(() => sent(page, "openUrl")).toMatchObject([{ focus: true }])
  const order = await page.evaluate(() =>
    (window as unknown as { __browser: FakeDesktop }).__browser.sent.map((item) => item.command),
  )
  expect(order.indexOf("setBounds")).toBeGreaterThan(-1)
  expect(order.indexOf("setBounds")).toBeLessThan(order.indexOf("openUrl"))
})

test("a page made private pauses Vector on it, until it is shared again", async ({ page }) => {
  const { posts } = await open(page, { browser: "driving" })
  const share = browser(page).getByRole("button", { name: "Share this page with Vector" })
  await expect(share).toHaveAttribute("aria-pressed", "true")
  await expect(share).toHaveText("Shared")
  await share.click()
  await expect(share).toHaveAttribute("aria-pressed", "false")
  await expect(share).toHaveText("Private")
  expect(await sent(page, "setShared")).toMatchObject([{ shared: false }])
  await expect(run(page).getByRole("status")).toHaveText("Vector is paused: this page is private")
  // The chat says the same, in the row of its steps and in the line over the box.
  await expect(rows(page).last()).toContainText("Paused on a private page · vectordev.ai/docs/browser")
  await expect(rows(page).last().locator("[data-pending]")).toHaveCount(0)
  await expect(page.locator('[data-vxs-composer="work"][data-paused]')).toContainText(
    "Codium · Paused on a private page",
  )
  // The switch is not a stop: the run goes on and hears from the desktop that the page is closed to it.
  expect(posts(/\/abort$/)).toHaveLength(0)
  await share.press("Enter")
  await expect(share).toHaveAttribute("aria-pressed", "true")
  await expect(run(page).getByRole("status")).toHaveText(/Vector is using this tab/)
  await expect(rows(page).last()).toContainText("Typing into Search docs")
})

test("Esc stops the run from the panel, but not from a field or over the screenshots", async ({ page }) => {
  const { posts } = await open(page, { browser: "driving" })
  await browser(page).getByLabel("Browser address").focus()
  await page.keyboard.press("Escape")
  await steps(page)
    .getByRole("button", { name: /^Step 1/ })
    .click()
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog", { name: "Screenshots" })).toHaveCount(0)
  expect(posts(/\/abort$/)).toHaveLength(0)
  await browser(page).getByRole("tab", { selected: true }).focus()
  await page.keyboard.press("Escape")
  await expect.poll(() => posts(/\/abort$/).length).toBe(1)
  await expect(browser(page)).toBeVisible()
})

test("Esc after a click in the chat stops the run and leaves the panel open", async ({ page }) => {
  const { posts } = await open(page, { browser: "driving" })
  // The menu Browser was picked in keeps Esc, and the focus, until it has gone.
  await expect(page.locator('[role="menu"]')).toHaveCount(0)
  await page.getByText("I’ll open the Codium page at 768 px").click()
  await expect(page.locator("#review-panel").locator(":focus")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect.poll(() => posts(/\/abort$/).length).toBe(1)
  await expect(browser(page)).toBeVisible()
})

test("Esc in the composer stops the run and leaves the panel open", async ({ page }) => {
  const { posts } = await open(page, { browser: "driving" })
  await page.locator('[data-component="prompt-input"]').first().click()
  await page.keyboard.press("Escape")
  await expect.poll(() => posts(/\/abort$/).length).toBe(1)
  await expect(browser(page)).toBeVisible()
})

test("a browser call in the chat says what was done, and opens to its picture", async ({ page }) => {
  await open(page, { browser: "driving" })
  const row = rows(page).first().locator('[data-slot="log"] button').filter({ hasText: "Clicked “Max”" })
  await rows(page).first().locator('[data-slot="collapsible-trigger"]').first().click()
  await expect(row).toHaveAttribute("aria-expanded", "false")
  // By its words, not its role: the timeline hides a reply from screen readers while its turn is still running.
  await row.click()
  await expect(page.getByAltText("The page after this step")).toBeVisible()
  await row.click()
  await expect(page.getByAltText("The page after this step")).toHaveCount(0)
})

test("the ring of the chat card opens the context pop-up, and its details the Context pane", async ({ page }) => {
  await open(page, { browser: "driving" })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await page.getByRole("button", { name: "View context usage", exact: true }).click()
  await page
    .getByRole("dialog", { name: "Context", exact: true })
    .getByRole("button", { name: "Session details" })
    .click()
  // Another pane ends the full view.
  await expect(browser(page)).toHaveCount(0)
  await expect(
    page.locator('#review-panel [data-vxs-part="panel-strip"]').getByRole("tab", { name: "Context" }),
  ).toHaveAttribute("aria-selected", "true")
})

test("a new tab leaves Vector's page alone and says where it is", async ({ page }) => {
  const { posts } = await open(page, { browser: "driving" })
  await browser(page).getByRole("button", { name: "New tab", exact: true }).click()
  await expect(browser(page).getByRole("tab", { name: "New tab" })).toHaveAttribute("aria-selected", "true")
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  await expect(browser(page)).toHaveAttribute("data-phase", "driving")
  expect(posts(/\/abort$/)).toHaveLength(0)
  await run(page).getByRole("button", { name: /Show/ }).click()
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await expect(browser(page).getByRole("tab", { name: /Browser · vectordev.ai/ })).toHaveAttribute(
    "aria-selected",
    "true",
  )
})

test("an address typed into a new tab opens beside the page that was there", async ({ page }) => {
  await open(page, { browser: "idle", tabs: false })
  await browser(page).getByRole("button", { name: "New tab", exact: true }).click()
  const address = browser(page).getByRole("textbox", { name: "Browser address" })
  await expect(address).toBeFocused()
  await address.fill("https://vectordev.ai/docs/browser")
  await address.press("Enter")
  await expect.poll(() => sent(page, "openTab")).toMatchObject([{ url: "https://vectordev.ai/docs/browser" }])
  expect(await sent(page, "openUrl")).toHaveLength(0)
  await expect(browser(page).getByRole("tab")).toHaveCount(2)
  await expect(browser(page).getByRole("tab", { name: /vectordev.ai/ })).toHaveAttribute("aria-selected", "true")
})

test("at the first and the last screenshot the keyboard stays with the arrows", async ({ page }) => {
  await open(page, { browser: "idle" })
  await steps(page)
    .getByRole("button", { name: /^Step 1:/ })
    .click()
  const film = page.locator("[data-vxs-browser-film]")
  const [previous, next] = ["Previous screenshot", "Next screenshot"].map((name) => film.getByRole("button", { name }))
  await expect(film).toContainText("Step 1 of 7")
  await expect(previous).toBeDisabled()
  await next.focus()
  await page.keyboard.press("Enter")
  await expect(previous).toBeEnabled()
  await previous.focus()
  await page.keyboard.press("Enter")
  await expect(film).toContainText("Step 1 of 7")
  await expect(next).toBeFocused()
  await expect(async () => {
    if (await next.isEnabled()) await page.keyboard.press("ArrowRight")
    await expect(next).toBeDisabled({ timeout: 100 })
  }).toPass()
  await expect(previous).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await expect(next).toBeEnabled()
})

test("the page steps aside for a menu and for the screenshots, and comes back", async ({ page }) => {
  await open(page, { browser: "idle" })
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await browser(page).getByRole("button", { name: "More", exact: true }).click()
  await expect(page.getByRole("menu", { name: "Browser options" })).toBeVisible()
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  await page.keyboard.press("Escape")
  await expect.poll(async () => (await view(page)).shown).toBe(true)

  await steps(page)
    .getByRole("button", { name: /^Step 1:/ })
    .click()
  const film = page.locator("[data-vxs-browser-film]")
  await expect(film).toContainText("Step 1 of 7")
  // Over the chat and the panel only: the sidebar stays in view.
  const chat = (await page.locator("[data-vxs-session-route]").boundingBox())!
  await expect.poll(async () => (await film.boundingBox())?.x).toBe(chat.x)
  expect(chat.x).toBeGreaterThan(300)
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  await page.keyboard.press("ArrowRight")
  await expect(film).toContainText("Step 2 of 7")
  // It covers the chat, so the chat's search does not open over it.
  await page.keyboard.press("Control+f")
  await page.waitForTimeout(500)
  await expect(page.getByPlaceholder("Search chat")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(film).toHaveCount(0)
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await expect(steps(page).getByRole("button", { name: /^Step 1:/ })).toBeFocused()
})

test("the header's Panels menu is not left under the page", async ({ page }) => {
  await open(page, { browser: "idle" })
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await page.locator('[data-vxs-tool="panels"]').click()
  await expect(page.locator("[data-vxs-panels-menu]")).toBeVisible()
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  await page.keyboard.press("Escape")
  await expect.poll(async () => (await view(page)).shown).toBe(true)
})

test("the palette closed over the screenshots does not bring the page back over them", async ({ page }) => {
  await open(page, { browser: "idle" })
  await steps(page)
    .getByRole("button", { name: /^Step 1:/ })
    .click()
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  // By attribute: the one below is hidden from the accessibility tree while another is open.
  const dialogs = page.locator('[role="dialog"]')
  await expect(dialogs).toHaveCount(1)
  // Shortcuts wait while a dialog is open, and the sidebar is out of reach: only the app itself can open one over it.
  await page.keyboard.press("Control+k")
  await page.waitForTimeout(500)
  await expect(dialogs).toHaveCount(1)
  await page
    .getByRole("button", { name: "Search", exact: true, includeHidden: true })
    .first()
    .evaluate((button: HTMLElement) => button.click())
  await expect(dialogs).toHaveCount(2)
  const before = (await sent(page, "setVisible")).length
  await page.keyboard.press("Escape")
  await expect(dialogs).toHaveCount(1)
  // The screenshots are an open dialog themselves, so nothing shows the page again, not for a moment.
  await page.waitForTimeout(500)
  expect((await sent(page, "setVisible")).slice(before).map((item) => item.visible)).not.toContain(true)
  expect((await view(page)).shown).toBe(false)
  await expect(page.locator("[data-vxs-browser-film]")).toBeVisible()
})

test("the page makes room for the search palette and for the sidebar's own dialogs", async ({ page }) => {
  await open(page, { browser: "idle" })
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await page.keyboard.press("Control+k")
  await expect(page.locator("[data-vxs-palette]")).toBeVisible()
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  await page.keyboard.press("Escape")
  await expect(page.locator("[data-vxs-palette]")).toHaveCount(0)
  await expect.poll(async () => (await view(page)).shown).toBe(true)

  const project = page.locator('[data-vxs-part="tree-project"]').first()
  await project.locator('[data-component="vxs-tree-project"]').focus()
  await project.locator("[aria-haspopup]").focus()
  await page.keyboard.press("Enter")
  await page.getByRole("menuitem", { name: /Edit repository/ }).click()
  await expect(page.locator('[data-vxs="dialog"]')).toBeVisible()
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  await page.keyboard.press("Escape")
  await expect(page.locator('[data-vxs="dialog"]')).toHaveCount(0)
  await expect.poll(async () => (await view(page)).shown).toBe(true)
})

test("the page stays away under the tour opened from the palette", async ({ page }) => {
  await open(page, { browser: "idle" })
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await page.keyboard.press("Control+k")
  await page.locator("[data-vxs-palette]").getByRole("combobox").fill("tour")
  await page.locator("[data-vxs-palette]").getByRole("option", { name: /tour/i }).first().click()
  await expect(page.locator("[data-vxs-tour]").first()).toBeVisible()
  // The palette's own cover is taken off a moment after it closes.
  await page.waitForTimeout(500)
  expect((await view(page)).shown).toBe(false)
  await page.keyboard.press("Escape")
  await expect(page.locator("[data-vxs-tour]")).toHaveCount(0)
  await expect.poll(async () => (await view(page)).shown).toBe(true)
})

test("the page stays away under the update question", async ({ page }) => {
  await installDoorFixtures(page, { update: "9.9.9" })
  await open(page, { browser: "idle" })
  // The stand-in arrives after the sidebar's first drawing, and only an updater would announce it: draw it again.
  await page.getByRole("button", { name: "Hide sidebar" }).click()
  await page.getByRole("button", { name: "Show sidebar" }).click()
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await page.locator("[data-vector-update]").click()
  const question = page.getByRole("alertdialog", { name: "Restart to update to Vector 9.9.9?" })
  await expect(question).toBeVisible()
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  await question.getByRole("button", { name: "Later" }).click()
  await expect(question).toHaveCount(0)
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await expect(browser(page)).toBeVisible()
})

test("the page stays away under Coordinated runs and under both reviews", async ({ page }) => {
  // Both stand-ins for the desktop in one window: the agents' first, and the browser's added to it.
  const agents = workflowReview({ agent: { sourcePath: scenario().directory, parentSessionId: TABLET_ID } })
  await agents.setup?.(page, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await page.addInitScript(() =>
    Object.defineProperty(window, "api", { configurable: true, writable: true, value: Reflect.get(window, "api") }),
  )
  await open(page, { browser: "idle" })
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await page.locator('[data-vxs-part="sidebar-verbs"]').getByRole("button", { name: /^More/ }).click()
  await page.getByRole("menuitem", { name: /^Coordinated runs/ }).click()
  const drawer = page.getByRole("dialog", { name: "Coordinated runs" })
  await expect(drawer).toBeVisible()
  await expect.poll(async () => (await view(page)).shown).toBe(false)

  await drawer.getByRole("button", { name: "Selective review" }).click()
  const selective = page.getByRole("dialog", { name: "Selective review" })
  await expect(selective).toBeVisible()
  await expect(drawer).toHaveCount(0)
  // The drawer's own cover is taken off a moment after it closes.
  await page.waitForTimeout(500)
  expect((await view(page)).shown).toBe(false)
  // Closing it goes back to the run.
  await page.keyboard.press("Escape")
  await expect(selective).toHaveCount(0)
  await expect(drawer).toBeVisible()

  // The button to review comes up over the middle of the row.
  await drawer.locator('[data-part="workspace-open"]').hover({ position: { x: 30, y: 10 } })
  await drawer.getByRole("button", { name: "Review and merge Swarm worker 2" }).click()
  const sheet = page.getByRole("dialog", { name: "Review Swarm worker 2" })
  await expect(sheet).toBeFocused()
  await expect(drawer).toHaveCount(0)
  await page.waitForTimeout(500)
  expect((await view(page)).shown).toBe(false)
  await page.keyboard.press("Escape")
  await expect(sheet).toHaveCount(0)
  await expect.poll(async () => (await view(page)).shown).toBe(true)
})

test("the floating chat card's own window opens no search palette", async ({ page }) => {
  await open(page, { browser: "idle" })
  await page.locator('[data-component="prompt-input"]').first().click()
  await page.evaluate(() => (document.documentElement.dataset.vxsSurface = "chat"))
  await page.keyboard.press("Control+k")
  await page.waitForTimeout(500)
  await expect(page.locator("[data-vxs-palette]")).toHaveCount(0)
  await page.evaluate(() => delete document.documentElement.dataset.vxsSurface)
  await page.keyboard.press("Control+k")
  await expect(page.locator("[data-vxs-palette]")).toBeVisible()
})

test("a page opened after Vector closed the browser is in the panel", async ({ page }) => {
  await open(page, { browser: "idle", tabs: false })
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await agent(page, { command: "closeTab", tabId: "tab_1" })
  await expect(browser(page).getByRole("tab", { name: "New tab" })).toBeVisible()
  await expect.poll(() => sent(page, "attach").then((list) => list.length)).toBe(2)
  // The dev server still answers: a page that was closed stays closed.
  await page.waitForTimeout(3_000)
  expect(await sent(page, "openUrl")).toHaveLength(0)
  await agent(page, { command: "openUrl", url: "http://localhost:4321/codium" })
  await expect.poll(async () => (await view(page)).shown).toBe(true)
})

test("only this computer's pages open again on their own", async ({ page }) => {
  await open(page, { browser: "idle", tabs: false })
  // The key the app itself saves the page under.
  const key = await page.waitForFunction(() =>
    Object.keys(localStorage).find((name) => name.startsWith("vector.preview.url.v1:")),
  )
  const reopen = async (url: string) => {
    // A new start of the app: its browser has no page yet.
    await page.addInitScript(
      (input) => {
        localStorage.setItem(input.key, input.url)
        const desktop = (window as unknown as { __browser: FakeDesktop }).__browser
        desktop.agent({ command: "closeTab", tabId: "tab_1" })
      },
      { key: (await key.jsonValue())!, url },
    )
    await page.reload()
    await expect(browser(page)).toBeVisible()
  }
  await reopen("https://vectordev.ai/docs/browser")
  // Two rounds of looking for a page to open.
  await page.waitForTimeout(5_500)
  expect((await sent(page, "openUrl")).filter((item) => item.url?.includes("vectordev.ai"))).toHaveLength(0)
  await reopen("http://localhost:4321/codium")
  await expect.poll(() => sent(page, "openUrl")).toMatchObject([{ url: "http://localhost:4321/codium" }])
})

test("an address that redirects to another site still opens in a new tab", async ({ page }) => {
  await open(page, { browser: "idle", tabs: false })
  await browser(page).getByRole("button", { name: "New tab", exact: true }).click()
  const address = browser(page).getByRole("textbox", { name: "Browser address" })
  await address.fill(REDIRECTS)
  await address.press("Enter")
  await expect.poll(() => sent(page, "openTab")).toMatchObject([{ url: REDIRECTS, allowExternal: true }])
  await expect(browser(page).getByRole("tab", { name: /landed.test/ })).toHaveAttribute("aria-selected", "true")
  expect(await sent(page, "openUrl")).toHaveLength(0)
})

test("a step's picture goes into the chat", async ({ page }) => {
  await open(page, { browser: "idle" })
  const composer = page.locator('[data-component="session-prompt-dock"]')
  await expect(composer.locator("img")).toHaveCount(0)
  await steps(page).getByRole("listitem").first().hover()
  await steps(page).getByRole("button", { name: "Send to chat" }).first().click()
  await expect(composer.locator("img")).toHaveCount(1)
})

test("the drawer keeps its height and stays closed", async ({ page }) => {
  await open(page, { browser: "idle" })
  // The menu that opened the panel gives the keyboard back to its button as it goes: a key before that lands there.
  await expect(page.locator('button[data-vxs-tool="panels"], [data-vxs-tool="panels"] button')).toBeFocused()
  await steps(page).getByRole("separator").press("ArrowUp")
  await expect.poll(async () => (await steps(page).boundingBox())?.height).toBe(236)
  await steps(page)
    .getByRole("button", { name: /^Steps/ })
    .click()
  await expect.poll(async () => (await steps(page).boundingBox())?.height).toBe(28)
  await page.reload()
  await expect(steps(page).getByRole("button", { name: /^Steps/ })).toHaveAttribute("aria-expanded", "false")
  await steps(page)
    .getByRole("button", { name: /^Steps/ })
    .click()
  await expect.poll(async () => (await steps(page).boundingBox())?.height).toBe(236)
})

test("the project's dev server starts from the empty page and opens once it answers", async ({ page }) => {
  const { posts } = await open(page, { browser: "empty" })
  const card = browser(page).locator('[data-slot="card"]')
  await expect(card).toContainText("vector-web")
  expect(await sent(page, "openUrl")).toHaveLength(0)
  await card.getByRole("button", { name: /^Start vector-web/ }).click()
  await expect.poll(() => posts(/\/pty$/).length).toBe(1)
  await expect
    .poll(async () => (await sent(page, "openUrl")).map((item) => item.url?.replace(/\/$/, "")))
    .toEqual(["http://localhost:4321"])
  // It opened by itself, so the user goes on typing wherever they were.
  expect((await sent(page, "openUrl"))[0]!.focus).toBeFalsy()
  await expect.poll(async () => (await view(page)).shown).toBe(true)
})

/** The dev server here answers no more, its terminal is gone, and nothing told this window. */
async function endServer(page: Page) {
  await page.route("http://localhost:4321/**", (route) => route.abort())
  await page.route(/\/pty\/pty_site(?:\?|$)/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" })
      : route.fallback(),
  )
}
const notStarted = (page: Page) => page.getByText(/^Could(?:n[’']t| not) start vector-web/)

test("a dev server that crashes unseen can be started again, and is not said to have failed to start", async ({
  page,
}) => {
  await open(page, { browser: "empty" })
  const card = browser(page).locator('[data-slot="card"]')
  await card.getByRole("button", { name: "Start vector-web", exact: true }).click()
  await expect(card).toHaveCount(0)
  await browser(page)
    .getByRole("button", { name: /^Dev servers/ })
    .click()
  await expect(page.getByRole("button", { name: "Stop vector-web" })).toBeVisible()
  await endServer(page)
  await expect(page.getByRole("button", { name: "Start vector-web", exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Stop vector-web" })).toHaveCount(0)
  await expect(notStarted(page)).toHaveCount(0)
})

test("a dev server that ends unseen before it answers is said once not to have started", async ({ page }) => {
  await open(page, { browser: "empty" })
  await endServer(page)
  const card = browser(page).locator('[data-slot="card"]')
  await card.getByRole("button", { name: "Start vector-web", exact: true }).click()
  await expect(notStarted(page).first()).toBeVisible()
  await expect(card.getByRole("button", { name: "Start vector-web", exact: true })).toBeVisible()
  await page.waitForTimeout(2_500)
  await expect(notStarted(page)).toHaveCount(1)
})

test("a dev server that could not be stopped keeps its Stop button", async ({ page }) => {
  await open(page, { browser: "empty" })
  const removals: string[] = []
  // Registered after the stand-in engine's own routes, so it answers first.
  await page.route(/\/pty\/[^/?]+(?:\?|$)/, (route) => {
    if (route.request().method() !== "DELETE") return route.fallback()
    removals.push(route.request().url())
    return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, body: "" })
  })
  const card = browser(page).locator('[data-slot="card"]')
  await card.getByRole("button", { name: "Start vector-web", exact: true }).click()
  // It answers: Stop is in the Dev servers list of the pane's bar.
  await expect(card).toHaveCount(0)
  await browser(page)
    .getByRole("button", { name: /^Dev servers/ })
    .click()
  const stop = page.getByRole("button", { name: "Stop vector-web" })
  await stop.click()
  await expect.poll(() => removals.length).toBeGreaterThan(0)
  await page.waitForTimeout(500)
  await expect(stop).toBeVisible()
})

test("Browser picked from the strip's + by keyboard leaves the focus on a control in view", async ({ page }) => {
  await open(page, { browser: "idle", pane: "Context" })
  await expect(page.locator("[data-vxs-panels-menu]")).toHaveCount(0)
  await page.locator('#review-panel [data-vxs-part="panel-add"]').focus()
  await page.keyboard.press("Enter")
  const row = page.getByRole("menuitemradio", { name: "Browser" })
  await expect(page.getByRole("menuitemradio").first()).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(row).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(browser(page)).toBeVisible()
  await expect(page.locator("[data-vxs-panels-menu]")).toHaveCount(0)
  await expect
    .poll(() =>
      page.evaluate(() => {
        const on = document.activeElement
        return on instanceof HTMLButtonElement && on.checkVisibility() && on.getAttribute("role") !== "menuitemradio"
      }),
    )
    .toBe(true)
})

test("a waiting ask names the site and leads to its prompt", async ({ page }) => {
  await open(page, { browser: "waiting" })
  await expect(browser(page)).toHaveAttribute("data-phase", "waiting")
  await expect(run(page).getByRole("status")).toContainText("Vector is waiting for you · Open vectordev.ai?")
  // The call that waits is not told as something Vector did.
  await expect(steps(page).getByRole("listitem")).toHaveCount(5)
  await run(page).getByRole("button", { name: "Review" }).click()
  await expect
    .poll(() =>
      page.evaluate(
        () => !!document.activeElement?.matches('[data-component="dock-prompt"][data-kind="permission"] button'),
      ),
    )
    .toBe(true)
})

test("Vector closing the browser empties the panel, and closing the panel gives the page back", async ({ page }) => {
  await open(page, { browser: "idle", tabs: false })
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  await agent(page, { command: "closeTab", tabId: "tab_1" })
  await expect(browser(page).getByRole("tab", { name: "New tab" })).toBeVisible()
  await browser(page).getByRole("button", { name: "Close browser" }).click()
  await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "true")
  await expect.poll(() => sent(page, "detach").then((list) => list.length)).toBeGreaterThan(0)
})

// ---- The full view, the browser's own window and its site data (U21) ----

const card = (page: Page) => page.locator("[data-vxs-session-route] [data-vector-session-conversation]")
const header = (page: Page) => card(page).locator('[data-vxs-part="card-header"]')
const more = async (page: Page, item: string | RegExp) => {
  await browser(page).getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: item }).click()
}

test("the full view gives the page the stage and floats the chat over it, and goes back", async ({ page }) => {
  const { posts } = await open(page, { browser: "driving", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await expect(header(page)).toBeVisible()
  const stage = (await page.locator("[data-vxs-session-route]").boundingBox())!
  await expect.poll(async () => Math.round((await view(page)).width)).toBeGreaterThan(stage.width - 8)
  expect(await card(page).boundingBox()).toMatchObject({ width: 380, height: 540 })
  await expect(browser(page).getByRole("status").filter({ hasText: "Step 7" })).toBeVisible()
  // The conversation is the session's own: its composer is there to be written in.
  const composer = card(page).locator('[data-component="prompt-input"]')
  await composer.click()
  await page.keyboard.type("Hello")
  await expect(composer).toContainText("Hello")
  expect(posts(/\/abort$/)).toHaveLength(0)
  await browser(page).getByRole("button", { name: "Back to the side panel" }).click()
  await expect(header(page)).toHaveCount(0)
  await expect(composer).toContainText("Hello")
  await expect.poll(async () => (await view(page)).width).toBeLessThan(stage.width / 1.5)
})

test("the chat card moves by drag and by the arrow keys, shows the steps and shrinks", async ({ page }) => {
  await open(page, { browser: "driving", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  const at = async () => {
    const [box, stage] = [
      (await card(page).boundingBox())!,
      (await browser(page).locator('[data-vxs-part="browser-page"]').boundingBox())!,
    ]
    return [box.x < stage.x + stage.width / 2 - 200 ? "left" : "right", box.y - stage.y < 40 ? "top" : "bottom"]
  }
  await expect.poll(at).toEqual(["right", "bottom"])
  await header(page).focus()
  await page.keyboard.press("ArrowLeft")
  await expect.poll(at).toEqual(["left", "bottom"])
  const from = (await header(page).boundingBox())!
  const grip = { x: from.x + 190, y: from.y + 20 }
  await page.mouse.move(grip.x, grip.y)
  await page.mouse.down()
  await page.mouse.move(grip.x + 400, grip.y - 10, { steps: 4 })
  await page.mouse.up()
  await expect.poll(at).toEqual(["right", "bottom"])

  await header(page)
    .getByRole("button", { name: /^Steps/ })
    .click()
  await expect(card(page).getByRole("list", { name: "Steps" }).getByRole("listitem")).toHaveCount(7)
  await header(page).getByRole("button", { name: "Minimize chat" }).click()
  await expect(card(page).getByRole("status").filter({ hasText: "Chat · Vector is typing…" })).toBeVisible()
  expect((await card(page).boundingBox())!.height).toBe(32)
  await card(page).getByRole("button", { name: "Open chat" }).click()
  await expect(card(page).locator('[data-component="prompt-input"]')).toBeVisible()
})

test("with the UI at 125 % the chat card stays under the pointer that drags it", async ({ page }) => {
  await open(page, { browser: "driving", tabs: false, stage: true, scale: 1.25 })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await expect(header(page)).toBeVisible()
  const from = (await header(page).boundingBox())!
  const grip = { x: from.x + 220, y: from.y + 20 }
  await page.mouse.move(grip.x, grip.y)
  await page.mouse.down()
  await page.mouse.move(grip.x - 200, grip.y - 60, { steps: 4 })
  await expect.poll(async () => Math.abs((await header(page).boundingBox())!.x - (from.x - 200))).toBeLessThanOrEqual(2)
  await page.mouse.up()
})

test("Tasks opens beside the page of the full view, not over it, and floats again after", async ({ page }) => {
  await page.addInitScript(() => {
    const key = "vector.backgroundTasks.pane.v2"
    if (localStorage.getItem(key)) return
    localStorage.setItem(key, JSON.stringify({ open: false, floating: true, expanded: false }))
  })
  await open(page, { browser: "idle", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await expect(header(page)).toBeVisible()
  await page.locator('[data-vxs-tool="tasks"]').click()
  const tasks = page.getByRole("complementary", { name: "Background tasks" })
  await expect(tasks).toBeVisible()
  await expect
    .poll(async () => {
      const [pane, native] = [(await tasks.boundingBox())!, await view(page)]
      return native.x + native.width <= pane.x + 1 && native.width > 400
    })
    .toBe(true)
  await browser(page).getByRole("button", { name: "Back to the side panel" }).click()
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("vector.backgroundTasks.pane.v2") ?? "{}")))
    .toMatchObject({ open: true, floating: true })
})

test("a full view opened while Tasks floats for want of room leaves it docked for later", async ({ page }) => {
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("vector.backgroundTasks.pane.v2") ?? "{}"))
  await page.addInitScript(() => {
    const key = "vector.backgroundTasks.pane.v2"
    if (localStorage.getItem(key)) return
    localStorage.setItem(key, JSON.stringify({ open: true, floating: false, expanded: false }))
  })
  await open(page, { browser: "idle", tabs: false, stage: true })
  // The chat would have less than its 280 px beside the sidebar and a docked Tasks.
  await page.setViewportSize({ width: 860, height: 900 })
  const tasks = page.getByRole("complementary", { name: "Background tasks" })
  await expect(tasks).toHaveAttribute("data-floating", "")
  // The floating pane may lie over the button.
  await browser(page).getByRole("button", { name: "Expand to full view" }).press("Enter")
  await expect(header(page)).toBeVisible()
  await expect(tasks).toHaveAttribute("data-docked", "")
  await browser(page).getByRole("button", { name: "Back to the side panel" }).click()
  await expect(tasks).toHaveAttribute("data-floating", "")
  expect(await saved()).toMatchObject({ open: true, floating: false })
  await page.setViewportSize({ width: 1520, height: 900 })
  await expect(tasks).toHaveAttribute("data-docked", "")
})

test("with Tasks open too, the chat gives way so that the browser's controls fit, or the browser lies over it", async ({
  page,
}) => {
  // Opened by Changes, which leaves the chat more than the browser can.
  await open(page, { browser: "idle", pane: "Changes" })
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Browser" }).click()
  await page.locator('[data-vxs-tool="tasks"]').click()
  const tasks = page.locator("#vector-bg-tasks")
  await expect(tasks).toBeVisible()
  const chat = page.locator("[data-vector-session-conversation]")
  // Each control of both rows is whole in the pane and is what a click there meets.
  const covered = () =>
    browser(page).evaluate((root) => {
      const edge = root.getBoundingClientRect()
      const named = [
        "Go back",
        "Go forward",
        "Reload page",
        "New tab",
        "Dev servers",
        "More",
        "Expand to full view",
        "Close browser",
      ]
      return named.filter((name) => {
        const button = [...root.querySelectorAll("button")].find((node) => node.getAttribute("aria-label") === name)
        const box = button?.getBoundingClientRect()
        if (!button || !box?.width || box.left < edge.left || box.right > edge.right) return true
        return !button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
      })
    })
  const selected = browser(page).locator('[data-slot="page"][data-selected]')
  for (const [width, over] of [
    [1500, false],
    [1280, true],
    [1024, true],
  ] as const) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(covered).toEqual([])
    await expect.poll(async () => (await selected.boundingBox())!.width).toBeGreaterThan(70)
    await expect(chat).toHaveJSProperty("inert", over)
    // The page itself stands in its place, beside Tasks.
    await expect
      .poll(async () => {
        const [native, pane] = [await view(page), (await tasks.boundingBox())!]
        return native.width > 300 && native.x + native.width <= pane.x + 1 && pane.x + pane.width <= width + 1
      })
      .toBe(true)
  }
  // Without Tasks there is room for both again at 1280.
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.locator('[data-vxs-tool="tasks"]').click()
  await expect(chat).toHaveJSProperty("inert", false)
  await chat.getByRole("textbox").click()
  await expect.poll(covered).toEqual([])
})

test("another panel ends the full view", async ({ page }) => {
  await open(page, { browser: "idle", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await expect(header(page)).toBeVisible()
  await browser(page).getByRole("button", { name: "Close browser" }).click()
  await expect(header(page)).toHaveCount(0)
  await expect(card(page)).toBeVisible()
  await expect(page.locator("[data-vxs-run]")).toHaveCount(0)
})

test("a question brings the shrunk chat back to be answered in", async ({ page }) => {
  await open(page, { browser: "waiting", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await expect(card(page).locator('[data-component="dock-prompt"][data-kind="permission"]')).toBeVisible()
  await header(page).getByRole("button", { name: "Minimize chat" }).click()
  await run(page).getByRole("button", { name: "Review" }).click()
  await expect(header(page)).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(
        () => !!document.activeElement?.matches('[data-component="dock-prompt"][data-kind="permission"] button'),
      ),
    )
    .toBe(true)
})

test("Review in the sidebar brings the shrunk chat back too", async ({ page }) => {
  await open(page, { browser: "waiting", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await header(page).getByRole("button", { name: "Minimize chat" }).click()
  await expect(header(page)).toHaveCount(0)
  await page.locator('[data-vxs-part="tree-row"]:has([aria-current="page"]) [data-component="vxs-live-review"]').click()
  await expect(header(page)).toBeVisible()
  await expect(card(page).locator('[data-component="dock-prompt"][data-kind="permission"] button:focus')).toHaveCount(1)
})

test("the browser goes to a window of its own, and its tabs come back", async ({ page }) => {
  await open(page, { browser: "driving" })
  const count = await browser(page).getByRole("tab").count()
  await browser(page).getByRole("button", { name: "Open in a window" }).click()
  await expect.poll(() => sent(page, "window.open").then((list) => list.length)).toBe(1)
  // The chat has the stage.
  await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "true")
  // Picked again, the panel says where it is.
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Browser" }).click()
  await expect(browser(page)).toContainText("The browser is in its own window")
  await browser(page).getByRole("button", { name: "Bring it back" }).click()
  await expect(browser(page).getByRole("tab")).toHaveCount(count)
  await expect.poll(async () => (await view(page)).shown).toBe(true)
})

test("clearing site data names the site and asks first", async ({ page }) => {
  await open(page, { browser: "idle" })
  await more(page, "Clear site data…")
  const data = page.locator("[data-vxs-browser-data]")
  await expect(data.getByRole("listitem")).toHaveText(["vectordev.ai", "example.test"])
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  await data.getByRole("button", { name: "Clear cookies for example.test" }).click()
  await expect(data).toContainText("Clear what example.test saved in Vector’s browser?")
  expect(await sent(page, "data.clear")).toHaveLength(0)
  await data.getByRole("button", { name: "Cancel" }).click()
  await expect(data.getByRole("listitem")).toHaveCount(2)
  expect(await sent(page, "data.clear")).toHaveLength(0)
  await data.getByRole("button", { name: "Clear cookies for example.test" }).click()
  await data.getByRole("button", { name: "Clear", exact: true }).click()
  await expect(data.getByRole("listitem")).toHaveText(["vectordev.ai"])
  expect(await sent(page, "data.clear")).toMatchObject([{ site: "example.test" }])
  // The control a mouse presses is drawn beside the input that carries the name.
  await expect(data.getByRole("switch", { name: "Remember sign-ins between sessions" })).toBeChecked()
  await data.locator('[data-component="vxs-switch"] [data-slot="control"]').click()
  await expect.poll(() => sent(page, "data.remember")).toMatchObject([{ on: false }])
  await data.getByRole("button", { name: "Clear browsing data…" }).click()
  await expect(data).toContainText("Clear what every site saved")
  await data.getByRole("button", { name: "Clear", exact: true }).click()
  await expect(data).toContainText("No saved cookies.")
  await page.keyboard.press("Escape")
  await expect(data).toHaveCount(0)
  await expect(browser(page).getByRole("button", { name: "More", exact: true })).toBeFocused()
  await expect.poll(async () => (await view(page)).shown).toBe(true)
})

test("Browser settings leads to Settings", async ({ page }) => {
  await open(page, { browser: "idle" })
  await more(page, "Browser settings")
  await expect(page).toHaveURL(/\/place\/settings\/browser$/)
  await expect(page.locator('[data-vxs-settings="content"]')).toHaveAttribute("data-page", "browser")
  await expect(page.locator('[data-vxs-settings="content"]').getByRole("heading", { level: 1 })).toHaveText("Browser")
  await expect(page.getByRole("dialog")).toHaveCount(0)
})

test("flag off: today's preview panel is the one that opens", async ({ page }) => {
  await open(page, { browser: "idle", on: false })
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("vector:open-browser-preview")))
  await expect(page.locator("#review-panel")).toHaveAttribute("aria-hidden", "false")
  await expect.poll(() => sent(page, "attach").then((list) => list.length)).toBeGreaterThan(0)
  await expect(page.locator("[data-vxs-browser]")).toHaveCount(0)
})

// ---- Links from the chat (Settings › Browser › Links set to Vector) ----

const LINK = "https://docs.example.test/page"

/** Opens a session with links going to Vector's browser, and puts one into its first reply. */
async function withLink(page: Page, input: BrowserOptions & { pane?: string } = {}, target = "vector") {
  await page.addInitScript((target) => {
    localStorage.setItem("vector.shell.open-links.v1", target)
    const opened: string[] = []
    Object.assign(window, {
      __opened: opened,
      open: (url: string) => {
        opened.push(String(url))
        return null
      },
    })
  }, target)
  const result = await open(page, input)
  await page.getByText("I’ll open the Codium page at 768 px").evaluate((reply, href) => {
    const link = document.createElement("a")
    link.href = href
    link.className = "external-link"
    link.textContent = "The docs"
    reply.append(" ", link)
  }, LINK)
  return { ...result, link: page.locator("a.external-link", { hasText: "The docs" }) }
}
const elsewhere = (page: Page) => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)

test("a link clicked while Vector drives takes the page over before it opens", async ({ page }) => {
  const { link, posts } = await withLink(page, { browser: "driving" })
  let tabsWhenStopped = -1
  await page.route(/\/abort(\?|$)/, async (route) => {
    tabsWhenStopped = (await sent(page, "openTab")).length
    await route.fallback()
  })
  await link.click()
  await expect(browser(page)).toHaveAttribute("data-phase", "control")
  await expect.poll(() => sent(page, "openTab")).toMatchObject([{ url: LINK, allowExternal: true }])
  expect(tabsWhenStopped).toBe(0)
  expect(posts(/\/abort$/)).toHaveLength(1)
  await expect(browser(page).getByRole("tab", { name: /docs.example.test/ })).toHaveAttribute("aria-selected", "true")
  expect(await sent(page, "openUrl")).toEqual([])
  expect(await elsewhere(page)).toEqual([])
})

test("a link opens in front of a blank new tab, and is on show", async ({ page }) => {
  const { link, posts } = await withLink(page, { browser: "idle" })
  await browser(page).getByRole("button", { name: "New tab", exact: true }).click()
  await expect.poll(async () => (await view(page)).shown).toBe(false)
  await link.click()
  await expect(browser(page).getByRole("tab", { name: /docs.example.test/ })).toHaveAttribute("aria-selected", "true")
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  expect(await sent(page, "openTab")).toMatchObject([{ url: LINK }])
  expect(posts(/\/abort$/)).toHaveLength(0)
})

test("a link opens the browser when another pane is up, and keeps the pages that were open", async ({ page }) => {
  const { link } = await withLink(page, { browser: "idle", pane: "Context" })
  await link.click()
  await expect(browser(page).getByRole("tab", { name: /docs.example.test/ })).toHaveAttribute("aria-selected", "true")
  await expect(browser(page).getByRole("tab", { name: /Codium/ })).toBeVisible()
  expect(await sent(page, "openTab")).toMatchObject([{ url: LINK }])
  expect(await sent(page, "openUrl")).toEqual([])
})

test("a link opens in the default browser where the window has no room for the browser beside the chat", async ({
  page,
}) => {
  const { link } = await withLink(page, { browser: "idle" })
  await page.setViewportSize({ width: 740, height: 900 })
  // The browser lies over the chat there, and its links with it.
  await browser(page).getByRole("button", { name: "Close browser", exact: true }).click()
  await expect(browser(page)).toHaveCount(0)
  await link.click()
  await expect.poll(() => elsewhere(page)).toEqual([LINK])
  await expect(browser(page)).toHaveCount(0)
  expect(await sent(page, "openTab")).toEqual([])
})

test("two links clicked while Vector drives stop it once, and open one after the other", async ({ page }) => {
  const { link, posts } = await withLink(page, { browser: "driving" })
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/abort(\?|$)/, async (route) => {
    await held
    await route.fallback()
  })
  await link.click()
  await link.click()
  await expect.poll(() => posts(/\/abort$/).length).toBe(1)
  expect(await sent(page, "openTab")).toEqual([])
  release()
  await expect.poll(async () => (await sent(page, "openTab")).length).toBe(2)
  expect(posts(/\/abort$/)).toHaveLength(1)
})

test("a link that Vector's browser cannot open goes to the default browser", async ({ page }) => {
  const { link } = await withLink(page, { browser: "idle" })
  await page.evaluate(() => {
    const api = (window as unknown as { api: { runBrowserAgent(input: { command: string }): Promise<object> } }).api
    const run = api.runBrowserAgent
    api.runBrowserAgent = async (input) =>
      input.command === "openTab"
        ? { ...(await run({ command: "listTabs" })), ok: false, error: "Eight tabs are open." }
        : run(input)
  })
  await link.click()
  await expect.poll(() => elsewhere(page)).toEqual([LINK])
})

test("a link whose site does not load is said once, in its own tab, and does not open twice", async ({ page }) => {
  const { link } = await withLink(page, { browser: "idle" })
  await page.evaluate(() => {
    const api = (window as unknown as { api: { runBrowserAgent(input: { command: string }): Promise<object> } }).api
    const run = api.runBrowserAgent
    api.runBrowserAgent = async (input) =>
      input.command === "openTab" ? { ...(await run(input)), ok: false, error: "The site did not answer." } : run(input)
  })
  await link.click()
  await expect(page.getByText("The site did not answer.")).toBeVisible()
  await expect(browser(page).getByRole("tab", { name: /docs.example.test/ })).toHaveAttribute("aria-selected", "true")
  expect(await elsewhere(page)).toEqual([])
})

test("a site that hangs does not hold the next link", async ({ page }) => {
  const { link } = await withLink(page, { browser: "idle" })
  await page.evaluate(() => {
    const api = (window as unknown as { api: { runBrowserAgent(input: { command: string }): Promise<object> } }).api
    const run = api.runBrowserAgent
    api.runBrowserAgent = async (input) => {
      const report = await run(input)
      return input.command === "openTab" ? new Promise<object>(() => {}) : report
    }
  })
  await link.click()
  await link.click()
  await expect.poll(async () => (await sent(page, "openTab")).length).toBe(2)
})

test("a link whose panel closes before it has the page opens in the default browser, once", async ({ page }) => {
  const { link } = await withLink(page, { browser: "idle", pane: "Context" })
  // The desktop never answers that the page is there.
  await page.evaluate(() => {
    const api = (window as unknown as { api: { runBrowserAgent(input: { command: string }): Promise<object> } }).api
    const run = api.runBrowserAgent
    api.runBrowserAgent = (input) => (input.command === "attach" ? new Promise<object>(() => {}) : run(input))
  })
  await link.click()
  await expect(browser(page)).toBeVisible()
  await browser(page).getByRole("button", { name: "Close browser" }).click()
  await expect.poll(() => elsewhere(page), { timeout: 8_000 }).toEqual([LINK])
  expect(await sent(page, "openTab")).toEqual([])
})

/** Moves the browser to its own window, and stands in for that window's copy of the app on the channel. */
async function toOwnWindow(page: Page, answers: boolean) {
  await browser(page).getByRole("button", { name: "Open in a window" }).click()
  await expect.poll(async () => (await sent(page, "window.open")).length).toBe(1)
  // The panel is gone from under the pointer, which now rests on the header: what the session used is told over the link.
  await message(page).hover()
  await page.evaluate((answers) => {
    type Said = { type: string; key?: string; act?: { do: string; id: string; url: string } }
    const channel = new BroadcastChannel("vector.browser")
    const heard: Said[] = []
    Object.assign(window, { __heard: heard })
    channel.onmessage = (event: MessageEvent<Said>) => {
      heard.push(event.data)
      const act = event.data.act
      if (answers && act?.do === "link")
        channel.postMessage({ type: "act", key: event.data.key, act: { do: "linked", id: act.id } })
    }
    channel.postMessage({ type: "hello" })
  }, answers)
  const heard = () =>
    page.evaluate(
      () =>
        (window as unknown as { __heard: { type: string; key?: string; act?: { do: string; url: string } }[] }).__heard,
    )
  await expect.poll(async () => (await heard()).map((item) => item.type)).toContain("snapshot")
  // The panel went: what stands under the pointer now would show its hint over the chat.
  await page.mouse.move(0, 0)
  await expect(page.locator('[data-vxs-part="ring-tip"]')).toHaveCount(0)
  return async () => (await heard()).filter((item) => item.act?.do === "link")
}

test("a link goes to the browser's own window when it has one, and is asked for until it is taken", async ({
  page,
}) => {
  const { link } = await withLink(page, { browser: "idle" })
  const contextId = (await sent(page, "attach"))[0]!.contextId!
  const asked = await toOwnWindow(page, true)
  await link.click()
  await expect.poll(asked).toMatchObject([{ key: contextId, act: { url: LINK } }])
  // The window comes forward, and no second browser opens beside the chat.
  expect(await sent(page, "window.open")).toHaveLength(2)
  await expect(browser(page)).toHaveCount(0)
  // Past the time an unanswered link would have opened elsewhere.
  await page.waitForTimeout(4_500)
  expect(await asked()).toHaveLength(1)
  expect(await elsewhere(page)).toEqual([])
})

test("a link its own window does not take opens in the default browser, once", async ({ page }) => {
  const { link } = await withLink(page, { browser: "idle" })
  const asked = await toOwnWindow(page, false)
  await link.click()
  await expect.poll(() => elsewhere(page), { timeout: 8_000 }).toEqual([LINK])
  const times = (await asked()).length
  expect(times).toBeGreaterThan(1)
  await page.waitForTimeout(600)
  expect(await asked()).toHaveLength(times)
})

test("a link clicked in the chat card's own copy opens once in the page under it", async ({ page }) => {
  const { posts } = await withLink(page, { browser: "driving" })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  const contextId = (await sent(page, "attach"))[0]!.contextId!
  const answers = await page.evaluate(
    async ([key, url]) => {
      const channel = new BroadcastChannel("vector.browser")
      const heard: string[] = []
      channel.onmessage = (event: MessageEvent<{ act?: { do: string; id: string } }>) => {
        if (event.data.act?.do === "linked") heard.push(event.data.act.id)
      }
      channel.postMessage({ type: "hello" })
      const ask = (until: number, id: string) =>
        channel.postMessage({ type: "act", key, act: { do: "link", id, url, until } })
      ask(Date.now() - 1, "too late")
      ask(Date.now() + 4_000, "one")
      ask(Date.now() + 4_000, "one")
      await new Promise((resolve) => setTimeout(resolve, 500))
      return heard
    },
    [contextId, LINK],
  )
  expect(answers).toEqual(["one", "one"])
  await expect.poll(() => sent(page, "openTab")).toMatchObject([{ url: LINK, allowExternal: true }])
  expect(posts(/\/abort$/)).toHaveLength(1)
})

test("a link clicked while the engine does not answer opens in the default browser, once", async ({ page }) => {
  const { link } = await withLink(page, { browser: "driving" })
  await page.route(/\/abort(\?|$)/, () => new Promise(() => {}))
  await link.click()
  await expect.poll(() => elsewhere(page), { timeout: 10_000 }).toEqual([LINK])
  expect(await sent(page, "openTab")).toEqual([])
  // The run is still being stopped, so a second link waits for it too, and opens no page beside a Vector that drives.
  await link.click()
  await expect.poll(() => elsewhere(page), { timeout: 10_000 }).toEqual([LINK, LINK])
  expect(await sent(page, "openTab")).toEqual([])
})

test("under the default setting, Ctrl sends one link to Vector's browser", async ({ page }) => {
  const { link } = await withLink(page, { browser: "idle" }, "system")
  await link.click({ modifiers: ["Control"] })
  await expect.poll(() => sent(page, "openTab")).toMatchObject([{ url: LINK, allowExternal: true }])
  expect(await elsewhere(page)).toEqual([])
})

// ---- Over the page, and the second copies of the app ----

const showToast = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { showVxsToast(input: Record<string, unknown>): void }).showVxsToast({
      title: "Saved",
      dismissLabel: "Close",
      duration: 60_000,
    }),
  )

// The page is on screen, and no toast lies under it.
const clear = async (page: Page) => {
  const native = await view(page)
  const toast = await page.locator('[data-vxs="toast"]').first().boundingBox()
  if (!toast) return false
  const over =
    toast.x < native.x + native.width &&
    toast.x + toast.width > native.x &&
    toast.y < native.y + native.height &&
    toast.y + toast.height > native.y
  return native.shown && !over
}

// Whether the chat card ends above the toast; undefined with a card and no toast.
const clearCard = async (page: Page) => {
  const card = (await sent(page, "card")).at(-1)?.bounds
  if (!card) return false
  const toast = await page
    .locator('[data-vxs="toast"]')
    .first()
    .boundingBox({ timeout: 100 })
    .catch(() => undefined)
  return toast ? card.y + card.height <= toast.y : undefined
}

test("the page of the full view gives way to a toast, and Esc still stops the run under it", async ({ page }) => {
  await installDoorFixtures(page, { toast: true })
  const { posts } = await open(page, { browser: "driving" })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await expect.poll(async () => (await view(page)).shown).toBe(true)
  // The Panels menu, which opened the browser, had hidden it.
  const hidden = async () => (await sent(page, "setVisible")).filter((item) => item.visible === false).length
  const before = await hidden()
  await showToast(page)
  const toast = page.locator('[data-vxs="toast"]')
  await expect(toast).toBeVisible()
  // Shorter, and not hidden: hiding takes the keyboard from the page, and the chat card with it.
  await expect.poll(() => clear(page)).toBe(true)
  expect(await hidden()).toBe(before)
  const short = (await view(page)).height
  await toast.getByRole("button", { name: "Close" }).click()
  await expect.poll(async () => (await view(page)).height).toBeGreaterThan(short)
  await showToast(page)
  await expect.poll(() => clear(page)).toBe(true)
  await browser(page).getByRole("tab").first().focus()
  await page.keyboard.press("Escape")
  await expect.poll(() => posts(/\/abort$/).length).toBe(1)
})

test("the page gives way to a toast that was there before the page moved under it", async ({ page }) => {
  await installDoorFixtures(page, { toast: true })
  await open(page, { browser: "driving" })
  // Over the chat, beside the page: only the page moving brings the two together.
  await page.addStyleTag({
    content:
      'html [data-vxs="toast-region"][data-vxs] { left: 383px !important; right: auto !important; bottom: 400px !important; width: 392px }',
  })
  await showToast(page)
  await expect(page.locator('[data-vxs="toast"]')).toBeVisible()
  await page.waitForTimeout(400)
  expect((await view(page)).shown).toBe(true)
  const whole = (await view(page)).height
  await page.setViewportSize({ width: 1100, height: 900 })
  await expect.poll(async () => (await view(page)).height).toBeLessThan(whole)
  await expect.poll(() => clear(page)).toBe(true)
  await page.setViewportSize({ width: 1520, height: 900 })
  await expect.poll(async () => (await view(page)).height).toBe(whole)
})

test("the chat card stands above a toast, as the page ends above it", async ({ page }) => {
  await installDoorFixtures(page, { toast: true })
  await open(page, { browser: "driving", chatCard: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await expect.poll(() => clearCard(page)).toBe(undefined)
  await showToast(page)
  await expect.poll(() => clearCard(page)).toBe(true)
  await page.locator('[data-vxs="toast"]').getByRole("button", { name: "Close" }).click()
})

test("a step is not read out; who has the page is", async ({ page }) => {
  await open(page, { browser: "driving" })
  await expect(run(page).getByRole("status")).toHaveText("Vector is using this tab")
  await expect(run(page)).toHaveAttribute("title", /^Vector is using this tab · Typing/)
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await expect(browser(page).locator('[data-vxs-part="step-pill"] [role="status"]')).toHaveAttribute("aria-live", "off")
})

for (const file of [undefined, "src/plans.ts"])
  test(`${file ? "Open diff" : "Review"} asked for in the chat card opens in the window it floats in`, async ({
    page,
  }) => {
    await open(page, { browser: "driving", edited: true })
    const contextId = (await sent(page, "attach"))[0]!.contextId!
    const strip = page.locator('#review-panel [data-vxs-part="panel-strip"]')
    // The card's own copy says which session it means by the key both share; any other key is not this window's.
    const ask = (pane: string, file?: string) =>
      page.evaluate(
        ([pane, file]) => {
          const channel = new BroadcastChannel("vector.browser")
          return new Promise<void>((resolve) => {
            channel.onmessage = (
              event: MessageEvent<{ type: string; snapshot?: { shared: Record<string, unknown> } }>,
            ) => {
              if (event.data.type !== "snapshot") return
              Object.keys(event.data.snapshot!.shared).forEach((key) =>
                channel.postMessage({ type: "act", key, act: { do: "pane", pane, file } }),
              )
              channel.close()
              resolve()
            }
            channel.postMessage({ type: "hello" })
          })
        },
        [pane, file] as const,
      )
    expect(contextId).toBeTruthy()
    // Beside the chat there is no card, so nobody asked this window.
    await ask("review")
    await page.waitForTimeout(300)
    await expect(browser(page)).toBeVisible()
    await browser(page).getByRole("button", { name: "Expand to full view" }).click()
    await ask("review", file)
    await expect(browser(page)).toHaveCount(0)
    await expect(strip.getByRole("tab", { name: /^Changes/ })).toHaveAttribute("aria-selected", "true")
    await expect(strip.getByRole("tab", { name: "plans.ts" })).toHaveCount(file ? 1 : 0)
  })

test("the chat card's copy hands Review and Sources on, and its toasts stand in its own page", async ({ page }) => {
  const setup = scenario({ browser: "idle", edited: true })
  await page.addInitScript(() => {
    // The page's own root replaces the one this script starts with. The desktop marks it before the app starts.
    new MutationObserver(() => {
      if (document.documentElement) document.documentElement.dataset.vxsSurface = "chat"
    }).observe(document, { childList: true })
    const heard: unknown[] = []
    Object.assign(window, { __heard: heard })
    new BroadcastChannel("vector.browser").onmessage = (event) => heard.push(event.data.act)
  })
  await page.setViewportSize({ width: 380, height: 540 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, { on: true, storage: { ...setup.storage } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  const heard = () => page.evaluate(() => (window as unknown as { __heard: unknown[] }).__heard)
  await page
    .getByRole("button", { name: /^Review/ })
    .first()
    .click()
  await expect.poll(heard).toContainEqual({ do: "pane", pane: "review" })
  const diff = page.getByRole("button", { name: /^Open diff for / }).first()
  const file = (await diff.getAttribute("aria-label"))!.replace("Open diff for ", "")
  await diff.click()
  await expect.poll(heard).toContainEqual({ do: "pane", pane: "review", file })
  const sources = { sessionID: setup.sessionID, runID: "run_1", view: "report" }
  await page.evaluate(
    (detail) => window.dispatchEvent(new CustomEvent("vector:open-research-sources", { detail })),
    sources,
  )
  await expect.poll(heard).toContainEqual({ do: "pane", pane: "sources", sources })
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--vxs-toast-left"))).toBe("0px")
})

for (const kind of ["chat", "browser", undefined] as const)
  test(`questions, failures and tools' words are told ${kind ? `by no toast in the ${kind} copy of the app` : "by the main window"}`, async ({
    page,
  }) => {
    const setup = scenario({ browser: "idle" })
    await page.addInitScript((kind) => {
      if (!kind) return
      Object.assign(window, { __vectorE2E: { computer: {}, surface: kind } })
      new MutationObserver(() => {
        if (document.documentElement) document.documentElement.dataset.vxsSurface = kind
      }).observe(document, { childList: true })
    }, kind)
    const sessions = setup.mock.sessions as { id: string; directory: string }[]
    const other = sessions.find((item) => item.id !== setup.sessionID)!
    const event = (directory: string, id: string, type: string, properties: object) => ({
      directory,
      payload: { id: `evt_${id}`, type, properties },
    })
    const log = [
      event(other.directory, "ask", "question.asked", {
        id: "que_other",
        sessionID: other.id,
        questions: [{ header: "Port", question: "Which port?", options: [] }],
      }),
      event(setup.directory, "failed", "session.error", {
        sessionID: setup.sessionID,
        error: { name: "UnknownError", data: { message: "The fixture failed" } },
      }),
      event(setup.directory, "tool", "tui.toast.show", {
        message: "The tool said so",
        variant: "info",
        duration: 60_000,
      }),
    ]
    await page.addInitScript(() => {
      const told: string[] = []
      Object.assign(window, { __told: told })
      new MutationObserver(() =>
        document
          .querySelectorAll<HTMLElement>('[data-vxs="toast"], [data-component="toast-v2"], [data-component="toast"]')
          .forEach((toast) => told.includes(toast.innerText) || told.push(toast.innerText)),
      ).observe(document, { childList: true, subtree: true })
    })
    // Told once the session is on screen: a failure of a session nobody looks at is no toast anywhere.
    const told = { ready: false, count: 0 }
    const events = setup.mock.events
    await installScenario(
      page,
      {
        ...setup,
        mock: {
          ...setup.mock,
          events: () => [...(events?.() ?? []), ...(told.ready && !told.count++ ? log : [])],
        },
      },
      test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
    )
    await seedSignature(page, { on: true, storage: { ...setup.storage } })
    await page.goto(setup.paths.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await expect(page.locator('[data-component="prompt-input"]').first()).toBeAttached()
    told.ready = true
    await expect.poll(() => told.count, { timeout: 15_000 }).toBeGreaterThan(0)
    const toasts = page.locator('[data-vxs="toast"], [data-component="toast-v2"], [data-component="toast"]')
    if (!kind) {
      // One shows at a time, so each is noted as it comes. A button in one that stays is not pressed.
      await expect
        .poll(() => page.evaluate(() => (window as unknown as { __told: string[] }).__told.join(" | ")), {
          timeout: 30_000,
        })
        .toMatch(/^(?=.*has a question)(?=.*The fixture failed)(?=.*The tool said so)/s)
      return
    }
    await page.waitForTimeout(2_000)
    // Counted once: a toast goes by itself, so waiting for none would find none in the end.
    expect(await toasts.allTextContents()).toEqual([])
  })

for (const kind of ["chat", "browser", undefined] as const)
  test(`${kind ? `the ${kind} copy of the app has` : "only the main window has"} ${kind ? "no" : "the"} hidden sidebar's buttons and session tabs`, async ({
    page,
  }) => {
    const setup = scenario({ browser: "idle" })
    await page.addInitScript((kind) => {
      localStorage.setItem("vector.shell.session-tabs.v1", "true")
      if (!kind) return
      new MutationObserver(() => {
        if (document.documentElement) document.documentElement.dataset.vxsSurface = kind
      }).observe(document, { childList: true })
    }, kind)
    await page.setViewportSize(kind === "chat" ? { width: 380, height: 540 } : { width: 1200, height: 800 })
    await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
    await seedSignature(page, {
      on: true,
      storage: { ...setup.storage, [SIDEBAR_KEY]: JSON.stringify({ mode: "hidden", width: 383 }) },
    })
    await page.goto(setup.paths.session)
    await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    await expect(kind === "browser" ? browser(page) : page.locator("[data-vector-session-conversation]")).toBeVisible()
    await expect(page.locator('[data-vxs-part="hidden-chrome"]')).toHaveCount(kind ? 0 : 1)
    // Not even an empty one: it reads every repository and gives the keys for the next session their order.
    await expect(page.locator('[data-vxs-part="sidebar-slot"]')).toHaveCount(kind ? 0 : 1)
    await expect(page.locator("[data-vxs-session-tabs]")).toHaveCount(kind ? 0 : 1)
  })

// ---- Audit 8: pages other panes ask for, and what is not this computer's (239 to 242) ----

/** Open on an artifact, "Open in browser" on a source, and Show: another pane asks for a page of this session. */
const askPage = (page: Page, url: string) =>
  page.evaluate((url) => window.dispatchEvent(new CustomEvent("vector:open-browser-preview", { detail: { url } })), url)

test("a page another pane asks for does not replace the one Vector is working on", async ({ page }) => {
  const { posts } = await withLink(page, { browser: "driving" })
  await askPage(page, LINK)
  await expect.poll(() => sent(page, "openTab")).toMatchObject([{ url: LINK, allowExternal: true }])
  await expect(browser(page)).toHaveAttribute("data-phase", "control")
  expect(posts(/\/abort$/)).toHaveLength(1)
  expect(await sent(page, "openUrl")).toEqual([])
})

test("a page another pane asks for opens from that pane, beside the pages that were open", async ({ page }) => {
  await withLink(page, { browser: "idle", pane: "Context" })
  await askPage(page, LINK)
  await expect(browser(page).getByRole("tab", { name: /docs.example.test/ })).toHaveAttribute("aria-selected", "true")
  await expect(browser(page).getByRole("tab", { name: /Codium/ })).toBeVisible()
  expect(await sent(page, "openUrl")).toEqual([])
})

for (const answers of [true, false])
  test(`a page another pane asks for ${answers ? "goes to the browser's own window" : "opens in the default browser when that window does not take it"}`, async ({
    page,
  }) => {
    await withLink(page, { browser: "idle" })
    const asked = await toOwnWindow(page, answers)
    await askPage(page, LINK)
    await expect.poll(async () => (await asked()).length, { timeout: 3_000 }).toBeGreaterThan(0)
    await page.waitForTimeout(4_500)
    expect(await elsewhere(page)).toEqual(answers ? [] : [LINK])
    expect(await sent(page, "openTab")).toEqual([])
  })

test("a screenshot goes to the session it was taken in, also when another is open by then", async ({ page }) => {
  await open(page, { browser: "idle" })
  await page.evaluate(() => {
    const api = (window as unknown as { api: { runBrowserAgent(input: { command: string }): Promise<object> } }).api
    const run = api.runBrowserAgent
    api.runBrowserAgent = async (input) => {
      if (input.command !== "takeScreenshot") return run(input)
      const report = run(input)
      await new Promise<void>((resolve) => Object.assign(window, { __shoot: resolve }))
      return report
    }
  })
  const shot = page.getByRole("button", { name: /screenshot\.png/ })
  await browser(page).getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: "Add a screenshot to the chat" }).click()
  await page.waitForFunction(() => "__shoot" in window)
  const from = page.url()
  // Another session of the same repository, so the page stays and only the session in it changes.
  await page.evaluate(
    (href) => {
      const link = document.createElement("a")
      link.href = href
      document.body.append(link)
      link.click()
      link.remove()
    },
    new URL(from).pathname.replace(/[^/]+$/, "ses_site_0"),
  )
  await expect.poll(() => page.url()).not.toBe(from)
  await expect(page.locator('[data-component="prompt-input"]').first()).toBeVisible()
  await page.evaluate(() => (window as unknown as { __shoot(): void }).__shoot())
  await page.waitForTimeout(500)
  await expect(shot).toHaveCount(0)
  await page.goBack()
  await expect(shot.first()).toBeVisible()
})

/** The session on a computer that is not this one; `probes` are the pages of this one that were tried. */
async function onStudio(page: Page) {
  const setup = scenario({ browser: "empty" })
  const studio = "https://studio.test:4096"
  const saved = JSON.parse(setup.storage["vector.global.dat:server"] ?? "{}") as object
  await page.setViewportSize({ width: 1520, height: 900 })
  await installScenario(page, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(page, {
    on: true,
    storage: {
      ...setup.storage,
      "vector.global.dat:server": JSON.stringify({ ...saved, list: [studio] }),
      // Settings are those of the selected server.
      "vector.settings.dat:defaultServerUrl": studio,
    },
  })
  const probes: string[] = []
  page.on("request", (request) => {
    if (/^http:\/\/localhost:(?!3220|4096)/.test(request.url())) probes.push(request.url())
  })
  await page.goto(`/server/${base64Encode(studio)}/session/${setup.sessionID}`)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  return probes
}

test("a session on another computer starts its dev server there, and offers no page of this one", async ({ page }) => {
  const probes = await onStudio(page)
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Browser" }).click()
  const card = browser(page).locator('[data-slot="card"]')
  await expect(card).toContainText("vector-web")
  await expect(browser(page)).toContainText("on studio.test")
  await card.getByRole("button", { name: "Start vector-web", exact: true }).click()
  await expect(card.getByRole("button", { name: "Stop vector-web" })).toBeVisible()
  await page.waitForTimeout(3_000)
  await expect(page.getByRole("button", { name: /^Open vector-web/ })).toHaveCount(0)
  expect(await sent(page, "openUrl")).toEqual([])
  expect(probes).toEqual([])
  // It runs until its terminal is gone there, which nothing here is told of.
  await expect(card.getByRole("button", { name: "Stop vector-web" })).toBeVisible()
  await page.route(/\/pty\/pty_site(?:\?|$)/, (route) =>
    route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" }),
  )
  await expect(card.getByRole("button", { name: "Start vector-web", exact: true })).toBeVisible()
})

/** The dev server's row in the Browser pane. */
async function serverRow(page: Page) {
  await page.locator('[data-vxs-tool="panels"]').click()
  await page.locator("[data-vxs-panels-menu]").getByRole("menuitemradio", { name: "Browser" }).click()
  return browser(page).locator('[data-slot="card"]')
}
/** Its terminal there is gone, and nothing told this window. */
const endStudioServer = (page: Page) =>
  page.route(/\/pty\/pty_site(?:\?|$)/, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" })
      : route.fallback(),
  )

test("a dev server on another computer that stops at once is said not to have started", async ({ page }) => {
  await onStudio(page)
  await endStudioServer(page)
  const card = await serverRow(page)
  await card.getByRole("button", { name: "Start vector-web", exact: true }).click()
  await expect(page.getByText(/^Could(?:n[’']t| not) start vector-web/).first()).toBeVisible()
  await expect(card.getByRole("button", { name: "Start vector-web", exact: true })).toBeVisible()
})

test("Settings says where a dev server on another computer is, not that it runs here", async ({ page }) => {
  const probes = await onStudio(page)
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
  const settings = page.locator('[data-vxs-settings="root"]')
  await settings.locator('[data-vxs-settings="nav"]').getByText("Browser", { exact: true }).click({ timeout: 8_000 })
  const servers = settings.getByRole("list", { name: "Local servers" })
  await expect(servers).toContainText("vector-web")
  await expect(servers).toContainText("On studio.test:4096")
  await page.waitForTimeout(2_500)
  expect(probes).toEqual([])
})

test("Settings starts the project's dev server, and the Browser pane stops it", async ({ page }) => {
  const { posts } = await open(page, { browser: "empty" })
  const settings = page.locator('[data-vxs-settings="root"]')
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
  await settings.locator('[data-vxs-settings="nav"]').getByText("Browser", { exact: true }).click()
  const servers = settings.getByRole("list", { name: "Local servers" })
  await expect(servers).toContainText("Stopped")
  const start = servers.getByRole("button", { name: "Start vector-web" })
  await start.focus()
  await page.keyboard.press("Enter")
  await expect.poll(() => posts(/\/pty$/).length).toBe(1)
  await expect(servers).toContainText("Running")
  const stop = servers.getByRole("button", { name: "Stop vector-web" })
  await expect(stop).toBeFocused()
  // The pane has it as its own.
  await settings.locator('[data-vxs-settings="nav"]').getByText("Back", { exact: true }).click()
  await browser(page)
    .getByRole("button", { name: /^Dev servers/ })
    .click()
  await expect(page.getByRole("button", { name: "Stop vector-web" })).toBeVisible()
})

test("Settings forgets a dev server on another computer that ended", async ({ page }) => {
  await onStudio(page)
  const card = await serverRow(page)
  await card.getByRole("button", { name: "Start vector-web", exact: true }).click()
  await expect(card.getByRole("button", { name: "Stop vector-web" })).toBeVisible()
  const settings = page.locator('[data-vxs-settings="root"]')
  await page.locator("[data-vxs-sidebar]").getByRole("button", { name: "Settings", exact: true }).click()
  await settings.locator('[data-vxs-settings="nav"]').getByText("Browser", { exact: true }).click()
  const servers = settings.getByRole("list", { name: "Local servers" })
  await expect(servers).toContainText("Started on studio.test:4096")
  await endStudioServer(page)
  await expect(servers).toContainText("On studio.test:4096")
  await expect(servers.getByRole("button", { name: "Stop vector-web" })).toHaveCount(0)
})

// ---- Pick an element, and the page's errors ----

const inspect = (page: Page, event: object) =>
  page.evaluate((input) => (window as unknown as { __browser: FakeDesktop }).__browser.inspect(input as never), event)
const picked = {
  type: "picked",
  more: false,
  picked: {
    label: "button.pay",
    text: pageReport(
      "element",
      PreviewReport.element({
        page: "http://localhost:4321/codium",
        title: "Codium",
        label: "button.pay",
        selector: "main > button.pay",
        inside: [],
        box: { x: 40, y: 40, width: 220, height: 48 },
        viewport: { width: 800, height: 600, scrollX: 0, scrollY: 0 },
        attributes: [],
        text: "Choose Max",
        styles: [],
        html: "<button class=pay>Choose Max</button>",
      }),
    ),
  },
}
const pick = (page: Page) => browser(page).getByRole("button", { name: "Pick an element", exact: true })
const picking = (page: Page) => browser(page).getByRole("toolbar", { name: "Pick mode" })
const message = (page: Page) => page.locator('[data-component="prompt-input"]').first()
const chips = (page: Page) => page.locator('[data-slot="preview-chip"], [data-vxs-composer="box"] [data-slot="pick"]')

test("an element of the page is picked into the message, and its note has the keyboard", async ({ page }) => {
  await open(page, { browser: "idle" })
  await pick(page).click()
  await expect(picking(page)).toBeVisible()
  await expect.poll(async () => (await sent(page, "inspect.pick")).length).toBe(1)
  await inspect(page, {
    type: "target",
    by: "pointer",
    target: { label: "button.pay", width: 220, height: 48, secret: false },
  })
  await inspect(page, picked)
  await inspect(page, { type: "stopped", reason: "picked" })
  await expect(chips(page)).toHaveCount(1)
  await expect(
    browser(page)
      .getByRole("dialog", { name: /^Note for pick/ })
      .getByRole("textbox"),
  ).toBeFocused()
})

test("Esc stops picking and closes nothing; the button has the keyboard again", async ({ page }) => {
  await open(page, { browser: "idle" })
  await pick(page).focus()
  await page.keyboard.press("Enter")
  await expect(picking(page)).toBeVisible()
  await expect.poll(async () => (await sent(page, "inspect.pick")).length).toBe(1)
  await page.keyboard.press("Escape")
  await expect(picking(page)).toHaveCount(0)
  await expect(browser(page)).toBeVisible()
  await expect(pick(page)).toBeFocused()
  // The shortcut starts it too, and a page Vector uses says why not.
  await page.keyboard.press("Control+Alt+p")
  await expect(picking(page)).toBeVisible()
  await expect.poll(async () => (await sent(page, "inspect.pick")).length).toBe(2)
  await inspect(page, { type: "stopped", reason: "agent" })
  await expect(page.getByText("Vector is using the page. Take over first.")).toBeVisible()
  await expect(picking(page)).toHaveCount(0)
})

test("picking that the page ends while it starts is over, also when the desktop then answers that it began", async ({
  page,
}) => {
  await open(page, { browser: "idle" })
  await page.evaluate(() => (window as unknown as { __browser: FakeDesktop }).__browser.endPicks())
  await pick(page).click()
  await expect.poll(async () => (await sent(page, "inspect.pick")).length).toBe(1)
  await expect(picking(page)).toHaveCount(0)
  await expect(pick(page)).toHaveAttribute("aria-pressed", "false")
})

test("the page's errors are listed above the page, which makes room, and go into the message", async ({ page }) => {
  await open(page, { browser: "idle" })
  const errors = browser(page).getByRole("button", { name: "2 page errors" })
  await expect(errors).toHaveCount(0)
  const before = await view(page)
  await inspect(page, { type: "issues", issues: PAGE_ERRORS })
  await errors.click()
  const list = browser(page).getByRole("region", { name: "Page errors" })
  await expect(list.getByRole("listitem")).toHaveCount(2)
  const box = (await list.boundingBox())!
  await expect.poll(async () => (await view(page)).y).toBeCloseTo(before.y + box.height, 0)
  // The panel's own buttons have no space around their words. These have.
  const [all, clear] = await Promise.all(
    ["Send all", "Clear"].map((name) => list.getByRole("button", { name, exact: true }).boundingBox()),
  )
  expect(clear!.x - all!.x - all!.width).toBeGreaterThanOrEqual(4)
  for (const button of await list.getByRole("button", { name: /^(Send|Clear)/ }).all())
    expect(await button.evaluate((item) => parseFloat(getComputedStyle(item).paddingLeft))).toBeGreaterThanOrEqual(8)
  await list.getByRole("button", { name: "Send all" }).click()
  await expect(list).toHaveCount(0)
  await expect(chips(page)).toHaveCount(1)
  await expect(message(page)).toBeFocused()
  await expect.poll(async () => (await view(page)).y).toBeCloseTo(before.y, 0)
})

test("Esc in the list of the page's errors closes the list, and Vector's run goes on", async ({ page }) => {
  await open(page, { browser: "driving" })
  await inspect(page, { type: "issues", issues: PAGE_ERRORS })
  const errors = browser(page).getByRole("button", { name: "2 page errors" })
  await errors.click()
  await browser(page).getByRole("region", { name: "Page errors" }).getByRole("button", { name: "Send all" }).focus()
  await page.keyboard.press("Escape")
  await expect(browser(page).getByRole("region", { name: "Page errors" })).toHaveCount(0)
  await expect(errors).toBeFocused()
  await expect(browser(page)).toHaveAttribute("data-phase", "driving")
})

test("with no page there is nothing to pick from", async ({ page }) => {
  await open(page, { browser: "empty" })
  await expect(pick(page)).toBeDisabled()
})

for (const to of ["card", "window"] as const)
  test(`what is sent to the chat goes to the message in view, ${to === "card" ? "in the card over the page" : "in the main window"}`, async ({
    page,
    context,
  }) => {
    // Two copies of the app, as in the desktop app: the one with the page, and the one with the chat.
    const own = to === "card" ? undefined : "browser"
    const chat = await context.newPage()
    const start = async (copy: Page, kind: string | undefined) => {
      if (kind)
        await copy.addInitScript((kind) => {
          Object.assign(window, { __vectorE2E: { computer: {}, surface: kind } })
          new MutationObserver(() => {
            if (document.documentElement) document.documentElement.dataset.vxsSurface = kind
          }).observe(document, { childList: true })
        }, kind)
      const setup = scenario({ browser: "idle", chatCard: true })
      await copy.setViewportSize(kind === "chat" ? { width: 380, height: 540 } : { width: 1520, height: 900 })
      await installScenario(copy, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
      await seedSignature(copy, { on: true, storage: { ...setup.storage } })
      await copy.goto(setup.paths.session)
      await copy.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
    }
    if (to === "card") {
      await open(page, { browser: "idle", chatCard: true })
      await start(chat, "chat")
      await browser(page).getByRole("button", { name: "Expand to full view" }).click()
    }
    if (to === "window") {
      await start(chat, undefined)
      await chat.evaluate(() =>
        (
          window as unknown as { api: { browserWindow: { open(input: object): Promise<void> } } }
        ).api.browserWindow.open({
          contextId: location.pathname.split("/").at(-1),
          route: location.pathname,
        }),
      )
      await start(page, own)
    }
    await chat.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await expect(message(chat)).not.toBeFocused()
    await pick(page).click()
    await inspect(page, picked)
    await inspect(page, { type: "stopped", reason: "picked" })
    await expect(chips(chat)).toHaveCount(1)
    // Said once, however often it was asked.
    await chat.waitForTimeout(600)
    await expect(chips(chat)).toHaveCount(1)
    await chat.bringToFront()
    await expect(message(chat)).toBeFocused()
    await expect(chips(page)).toHaveCount(0)
  })

// ---- The chat's own row of what Vector did in the browser ----

const rows = (page: Page) => page.locator('[data-vxs-part="browser-group"]')

test("browser calls in a row are one row with its first pictures, which open at full size", async ({ page }) => {
  await open(page, { browser: "idle" })
  await expect(rows(page)).toHaveCount(2)
  const first = rows(page).first()
  await expect(first).toContainText("BrowserOpened localhost:4321/codium · Tablet 768 × 10245 steps")
  await expect(rows(page).last()).toContainText("Typed into Search docs · vectordev.ai/docs/browser2 steps")
  await expect(first.locator('[data-slot="shots"] button')).toHaveCount(4)
  await first.getByRole("button", { name: "Step 2: Resized to 768 × 1024. Open the screenshot" }).click()
  const film = page.getByRole("dialog", { name: "Screenshots" })
  await expect(film).toContainText("Step 2 of 7")
  await page.keyboard.press("Escape")
  await expect(film).toHaveCount(0)
  await expect(first.getByRole("button", { name: /^Step 2: / })).toBeFocused()
  await first.getByRole("button", { name: "Show 2 more screenshots" }).click()
  await expect(film).toContainText("Step 4 of 7")
})

test("a picture in the chat opens the browser when its panel is closed", async ({ page }) => {
  await open(page, { browser: "idle" })
  await browser(page).getByRole("button", { name: "Close browser", exact: true }).click()
  await expect(browser(page)).toHaveCount(0)
  await rows(page)
    .last()
    .getByRole("button", { name: /^Step 6: / })
    .click()
  await expect(page.getByRole("dialog", { name: "Screenshots" })).toContainText("Step 6 of 7")
  await expect(browser(page)).toHaveCount(1)
})

test("the row says that Vector works, waits or stands still", async ({ page }) => {
  await open(page, { browser: "driving" })
  const last = rows(page).last()
  await expect(last).toContainText("Typing into Search docs")
  await expect(last).not.toContainText("steps")
  await expect(last.locator("[data-pending]")).toHaveCount(1)
  await browser(page).getByRole("button", { name: "Take over" }).click()
  await expect(last).toContainText("Paused · you have control")
  await expect(rows(page).first()).toContainText("5 steps")
})

test("a picture of an older turn opens its call in the chat", async ({ page }) => {
  const setup = scenario({ browser: "idle" })
  const list = setup.mock.pageMessages
  const later = {
    info: {
      id: "msg_4000_user",
      sessionID: setup.sessionID,
      role: "user",
      time: { created: Date.now() },
      agent: "build",
      model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
    },
    parts: [
      {
        id: "prt_z",
        sessionID: setup.sessionID,
        messageID: "msg_4000_user",
        type: "text",
        text: "Thanks, that is all.",
      },
    ],
  }
  await installScenario(
    page,
    {
      ...setup,
      mock: {
        ...setup.mock,
        pageMessages: (id, limit, before) => {
          const found = list(id, limit, before)
          return id === setup.sessionID ? { ...found, items: [...found.items, later] } : found
        },
      },
    },
    test.info().project.use.baseURL ?? "http://127.0.0.1:3000",
  )
  await seedSignature(page, { on: true, storage: { ...setup.storage } })
  await page.goto(setup.paths.session)
  await page.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await rows(page)
    .first()
    .getByRole("button", { name: /^Step 2: / })
    .click()
  await expect(page.getByAltText("The page after this step")).toHaveCount(1)
  await expect(page.getByRole("dialog", { name: "Screenshots" })).toHaveCount(0)
})

test("a picture in the chat card opens in the window the card floats in", async ({ page, context }) => {
  await open(page, { browser: "idle", chatCard: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  const card = await context.newPage()
  await card.addInitScript(() => {
    Object.assign(window, { __vectorE2E: { computer: {}, surface: "chat" } })
    new MutationObserver(() => {
      if (document.documentElement) document.documentElement.dataset.vxsSurface = "chat"
    }).observe(document, { childList: true })
  })
  const setup = scenario({ browser: "idle", chatCard: true })
  await card.setViewportSize({ width: 380, height: 540 })
  await installScenario(card, setup, test.info().project.use.baseURL ?? "http://127.0.0.1:3000")
  await seedSignature(card, { on: true, storage: { ...setup.storage } })
  await card.goto(setup.paths.session)
  await card.locator("#vector-launch").waitFor({ state: "detached", timeout: 30_000 })
  await rows(card)
    .last()
    .getByRole("button", { name: /^Step 7: / })
    .click()
  await expect(page.getByRole("dialog", { name: "Screenshots" })).toContainText("Step 7 of 7")
})

test("a step that runs says what it does and is no button until it has something to open", async ({ page }) => {
  await open(page, { browser: "driving" })
  const last = rows(page).last()
  await last.locator('[data-slot="collapsible-trigger"]').first().click()
  const list = last.getByRole("list", { name: "Steps" })
  await expect(list.getByRole("listitem")).toHaveText([
    "6Opened in a new tab vectordev.ai/docs/browser0:12",
    "7Typing into “Search docs”now",
  ])
  await expect(last).not.toContainText("Not done")
  // The one before it, with its picture, is one; the pictures stay in view.
  await expect(list.getByRole("button")).toHaveCount(1)
  await expect(last.locator('[data-slot="shots"] button')).toHaveCount(1)
  await list.getByRole("button").click()
  await expect(list.getByAltText("The page after this step")).toBeVisible()
  await list.getByRole("button").click()
  await expect(list.getByAltText("The page after this step")).toHaveCount(0)
})

test("the chat says what the browser waits for, and that the person has the page", async ({ page }) => {
  await open(page, { browser: "waiting" })
  const ask = page.locator('[data-vxs-composer="ask"]')
  await expect(ask).toContainText("Open vectordev.ai in Vector’s browser")
  await expect(ask).toContainText("Allow always lasts until Vector quits. Local servers never ask.")
  // The step has not happened, and nothing goes on until it is answered.
  await expect(page.locator("[data-vector-session-conversation]")).not.toContainText("Opening vectordev.ai")
  await expect(page.locator('[data-vxs-composer="work"]')).toHaveCount(0)

  await open(page, { browser: "driving" })
  const work = page.locator('[data-vxs-composer="work"]')
  await expect(work).toContainText("Codium · Typing into Search docs")
  await expect(rows(page).last()).toContainText("Typing into Search docs · vectordev.ai/docs/browser")
  await page.getByRole("button", { name: "Take over" }).first().click()
  await expect(work).toHaveText("Paused · Codium · You have control of the browser")
  await expect(rows(page).last()).toContainText("Paused · you have control · vectordev.ai/docs/browser")
  await expect(page.locator('[data-vxs-row="thinking"]')).toHaveCount(0)
})

test("the full view has the board's own menus, screenshots over the page, and a card that says what it waits for", async ({
  page,
}) => {
  await open(page, { browser: "idle", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await browser(page).getByRole("button", { name: "More", exact: true }).click()
  await expect(page.getByRole("menuitemcheckbox")).toHaveText("Check changes in the browser after each edit")
  await expect(page.getByRole("menuitem")).toHaveText([
    "Browsing data…",
    "Site permissions…",
    "Open in system browser",
    /^Hide the sidebar/,
  ])
  await page.getByRole("menuitem", { name: /^Hide the sidebar/ }).click()
  await browser(page).getByRole("button", { name: "More", exact: true }).click()
  await page.getByRole("menuitem", { name: /^Show the sidebar/ }).click()
  await browser(page).getByRole("button", { name: "Dev servers" }).click()
  await expect(page.getByRole("button", { name: "Stop every server" })).toBeDisabled()
  await page.keyboard.press("Escape")

  // The count of the other pictures opens the card's list of all steps; a picture lies over the page, under its rows.
  await rows(page).first().getByRole("button", { name: "Show all 5 steps" }).click()
  await expect(card(page)).toHaveAttribute("data-vxs-card", "steps")
  await card(page)
    .getByRole("button", { name: /^Step 1:/ })
    .click()
  const film = page.getByRole("dialog", { name: "Screenshots" })
  const [over, under] = [film, page.locator('[data-vxs-part="browser-page"]')]
  await expect.poll(async () => (await over.boundingBox())?.y).toBe((await under.boundingBox())?.y)
  // Sent to the chat, it is in the message box, and the card shows it.
  await film.getByRole("button", { name: "Send to chat" }).click()
  await expect(card(page)).toHaveAttribute("data-vxs-card", "chat")
  await expect(
    card(page)
      .getByRole("button", { name: /step-1\./ })
      .first(),
  ).toBeVisible()

  await open(page, { browser: "waiting", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await header(page).getByText("Steps").click()
  await expect(card(page).getByRole("note")).toHaveText("Waiting for you · Click and type on vectordev.ai")
})

for (const [asks, sentence, row] of [
  ["read", "Read vectordev.ai", "Wants to read vectordev.ai"],
  ["screenshot", "Read vectordev.ai", "Wants to read vectordev.ai"],
  ["click", "Click and type on vectordev.ai", "Wants to click and type on vectordev.ai"],
] as const)
  test(`an ask to ${asks} on a page says what Vector wants there, wherever it is told`, async ({ page }) => {
    await open(page, { browser: "waiting", tabs: false, stage: true, asks })
    await expect(page.locator('[data-slot="permission-open"]').first()).toHaveText(sentence)
    const hint = page.locator('[data-vxs-composer="ask"] [data-slot="permission-hint"]').first()
    const covers = expect(hint)
    if (asks === "click") await covers.not.toContainText("clicking")
    if (asks !== "click") await covers.toContainText("Allow always also covers clicking and typing there")
    await expect(page.locator("[data-vxs-sidebar]").getByText(row).first()).toBeVisible()
    await browser(page).getByRole("button", { name: "Expand to full view" }).click()
    await expect(
      page.getByText(asks === "click" ? "to allow clicking and typing" : "to allow reading").first(),
    ).toBeVisible()
    await header(page).getByText("Steps").click()
    await expect(card(page).getByRole("note")).toHaveText(`Waiting for you · ${sentence}`)
  })

test("in the full view the keyboard goes along to all the steps, and with a picture into the message", async ({
  page,
}) => {
  await open(page, { browser: "idle", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  const all = rows(page).first().getByRole("button", { name: "Show all 5 steps" })
  const box = page.locator('[data-component="prompt-input"]')
  await all.press("Enter")
  await expect(card(page)).toHaveAttribute("data-vxs-card", "steps")
  await expect(header(page).getByRole("button", { name: /^Steps/ })).toBeFocused()
  // From a step itself.
  await card(page).getByRole("button", { name: "Send to chat" }).first().press("Enter")
  await expect(card(page)).toHaveAttribute("data-vxs-card", "chat")
  await expect(box).toBeFocused()
  // From its picture, which was opened from the list that is gone then.
  await all.press("Enter")
  await card(page)
    .getByRole("button", { name: /^Step 2:/ })
    .press("Enter")
  const film = page.getByRole("dialog", { name: "Screenshots" })
  await film.getByRole("button", { name: "Send to chat" }).press("Enter")
  await expect(film).toHaveCount(0)
  await expect(card(page)).toHaveAttribute("data-vxs-card", "chat")
  await expect(box).toBeFocused()
})

test("in the full view, starting a server from its list keeps the keyboard on the button", async ({ page }) => {
  await open(page, { browser: "empty", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await browser(page)
    .getByRole("button", { name: /^Dev servers/ })
    .click()
  const button = page.locator('[data-slot="run-server"]').getByRole("button")
  await expect(button).toHaveAccessibleName("Start vector-web and open it here")
  await button.press("Enter")
  await expect(button).toHaveAccessibleName("Stop vector-web")
  await expect(button).toBeFocused()
})

test("in the full view the rows of the card's menu work by mouse and do not drag the card", async ({ page }) => {
  await open(page, { browser: "idle", tabs: false, stage: true })
  await browser(page).getByRole("button", { name: "Expand to full view" }).click()
  await header(page).getByRole("button", { name: "More options" }).click()
  await page.getByRole("menuitem", { name: "Pin", exact: true }).click()
  await expect(page.getByRole("menu")).toHaveCount(0)
  await header(page).getByRole("button", { name: "More options" }).click()
  await expect(page.getByRole("menuitem", { name: "Unpin", exact: true })).toBeVisible()
})

for (const view of ["steps", "minimized"] as const)
  test(`in the full view with the card on ${view}, Hide terminal hands the keyboard to the button that shows it`, async ({
    page,
  }) => {
    await open(page, { browser: "idle", tabs: false, stage: true })
    await browser(page).getByRole("button", { name: "Expand to full view" }).click()
    const press = view === "steps" ? /^Steps/ : "Minimize chat"
    await header(page).getByRole("button", { name: press }).click()
    await expect(page.locator("[data-vector-session-conversation]")).toHaveAttribute("data-vxs-card", view)
    const toggle = page.locator('[data-vxs-tool="terminal"]')
    await toggle.click()
    // A click, not a key: a terminal that opens takes the focus back for a moment.
    await page.getByRole("button", { name: "Hide terminal" }).click()
    await expect(toggle).toBeFocused()
  })

test("a message steered into the run keeps its steps, and a picture in the queue is called a screenshot", async ({
  page,
}) => {
  await open(page, { browser: "driving", tabs: false, stage: true, after: "steered", queued: "screenshot" })
  await browser(page).locator('[data-slot="mode"]').click()
  await expect(page.locator('[data-vxs-part="card-header"]')).toContainText("Steps7")
  await expect(page.locator("[data-vxs-session-route]").getByText("1 screenshot", { exact: true })).toBeVisible()
})
