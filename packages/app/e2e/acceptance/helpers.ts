import path from "node:path"
import { test as base, expect, type Locator, type Page, type Request } from "@playwright/test"
import { createProject, harness, type EngineChange } from "./harness"
import { lastUserText, type Hit, type Reply } from "./model-server"

export { expect }
export { harness, README } from "./harness"
export { lastUserText, messagesOf, textOf, type Hit, type Message, type Reply } from "./model-server"

type Fixtures = {
  /** The scripted model server, emptied before each test: nothing queued, no requests recorded. */
  model: ModelServer
  /** `show` keeps the first-run checklist; `dismiss` (the default) closes it whenever it covers the app. */
  firstRun: "show" | "dismiss"
  /**
   * Entries of `pageErrors` a spec expects, each pattern under the reason it is not a failure:
   * `test.use({ allowedErrors: { "why": /pattern/ } })`. A record, as Playwright would read an array of two as a
   * value and its fixture options.
   */
  allowedErrors: Record<string, RegExp>
  /**
   * What went wrong in the page: uncaught errors, console errors, and engine responses with status 400 or more. The
   * test fails if any that `allowedErrors` does not match are left at its end; a spec that expects one removes it.
   */
  pageErrors: string[]
  /** Closes the first-run checklist whenever it covers the app, unless `firstRun` is `show`. */
  checklist: void
}

export const test = base.extend<Fixtures>({
  baseURL: async ({}, use) => use(harness().app),
  firstRun: ["dismiss", { option: true }],
  allowedErrors: [{}, { option: true }],
  // Set up before `model`, so it is torn down after it: an error while the model fixture waits for the engine to go
  // quiet still fails the test.
  pageErrors: [
    async ({ page, allowedErrors }, use) => {
      const errors: string[] = []
      const engine = harness().engine
      page.on("pageerror", (error) => errors.push(`page error: ${error.stack ?? error.message}`))
      page.on("console", (message) => {
        if (message.type() !== "error") return
        const at = message.location().url
        errors.push(`console error: ${message.text()}${at ? ` (${at})` : ""}`)
      })
      page.on("response", (response) => {
        if (response.status() < 400 || !response.url().startsWith(engine)) return
        errors.push(
          `engine ${response.status()}: ${response.request().method()} ${response.url().slice(engine.length)}`,
        )
      })
      await use(errors)
      expect(
        errors.filter((error) => !Object.values(allowedErrors).some((pattern) => pattern.test(error))),
        "errors in the page, or engine responses with an error status",
      ).toEqual([])
    },
    { auto: true },
  ],
  model: [
    // Takes `page` only to be torn down before it, so its teardown starts as soon as the test body ends.
    async ({ page }, use) => {
      const model = modelServer()
      await model.reset()
      await use(model)
      const ended = Date.now()
      await model.settle()
      // A turn after the test is the engine still working on it, and would take a reply the next test queues.
      const late = (await model.hits()).filter((hit) => hit.kind === "chat" && hit.at >= ended)
      expect(
        late.map((hit) => `${hit.source} reply to: ${lastUserText(hit.body).slice(0, 120)}`),
        `chat requests that reached the model after the test ended, on ${page.url()}`,
      ).toEqual([])
    },
    { auto: true },
  ],
  checklist: [
    async ({ page, firstRun }, use) => {
      // A fresh browser context is a first run, so the checklist opens over Home in every test.
      if (firstRun === "dismiss")
        await page.addLocatorHandler(page.getByRole("heading", { name: /first steps/i }), () =>
          page.getByRole("button", { name: "Keep building" }).click(),
        )
      await use()
    },
    { auto: true },
  ],
})

export type ModelServer = ReturnType<typeof modelServer>

/** A client for the scripted model server's control routes. */
export function modelServer(url = harness().model) {
  const control = async (route: string, method = "GET", body?: unknown) => {
    const response = await fetch(
      `${url}/control/${route}`,
      body === undefined ? { method } : { method, body: JSON.stringify(body) },
    )
    if (!response.ok) throw new Error(`Model server ${method} ${route}: ${response.status} ${await response.text()}`)
    return response.json()
  }
  const hits = (): Promise<Hit[]> => control("hits")
  const state = (): Promise<{ pending: number; hits: number; open: number }> => control("state")
  // Quiet once no reply is streaming and no request has arrived for a second.
  const settle = async (deadline: number, count = -1, since = Date.now()): Promise<void> => {
    const now = await state()
    const busy = now.open > 0 || now.hits !== count
    if (!busy && Date.now() - since >= 1_000) return
    if (Date.now() > deadline)
      throw new Error(
        `The engine was still talking to the model after the test: ${now.open} replies streaming, ${now.hits} requests`,
      )
    await new Promise((resolve) => setTimeout(resolve, 100))
    return settle(deadline, now.hits, busy ? Date.now() : since)
  }
  return {
    /** Replies the model gives, in order, to the turns that match them. Title and helper requests never take one. */
    queue: (...replies: Reply[]) => control("queue", "POST", replies),
    text: (text: string) => control("queue", "POST", [{ text }]),
    /** A reply that calls one tool, then the text the model answers once the engine sends the tool's result. */
    tool: (name: string, input: unknown, then = "Done.") =>
      control("queue", "POST", [{ tools: [{ name, input }] }, { text: then }]),
    error: (status: number, body?: unknown) => control("queue", "POST", [{ error: { status, body } }]),
    /** What every turn nothing queued matches gets, until the next reset. */
    setDefault: (reply: Reply) => control("default", "PUT", reply),
    /** What every helper request (one that offers no tools) gets, until the next reset. Empty text by default. */
    setHelper: (reply: Reply) => control("helper", "PUT", reply),
    setTitle: (text: string) => control("title", "PUT", { text }),
    /** Every request the engine sent, title and helper requests and subagent turns included, oldest first. */
    hits,
    /** The turns of the sessions a spec drives, oldest first: no title or helper request, no subagent's turn. */
    chats: async () => (await hits()).filter((hit) => hit.kind === "chat" && !hit.parent),
    pending: async () => (await state()).pending,
    /** Waits until no reply is streaming and no request has arrived for a second; fails after 15 seconds. */
    settle: () => settle(Date.now() + 15_000),
    reset: () => control("reset", "POST"),
  }
}

/**
 * Restarts the engine with `change` deep-merged over the default config, or with the default config when no change is
 * given. Its data folder survives; the page must reload to reconnect. A spec that changes config restores it after.
 */
export async function restartEngine(change: EngineChange = {}) {
  const response = await fetch(`${harness().control}/engine/restart`, { method: "POST", body: JSON.stringify(change) })
  if (!response.ok) throw new Error(`Engine restart failed: ${await response.text()}`)
}

/** Another fresh git project, at ~/projects/<name>, for a spec that needs one of its own. */
export function newProject(name: string) {
  return createProject(harness().root, name)
}

export async function openHome(page: Page) {
  await page.goto("/")
  await expect(page.locator("[data-vector-home]")).toBeVisible()
}

/** Opens a project the way a user does: Home, Add repository, type its `~/` path, pick it. */
export async function openProject(page: Page, directory = harness().project) {
  await openHome(page)
  await page.getByRole("button", { name: "Add repository" }).click()
  const dialog = page.getByRole("dialog", { name: "Open repository" })
  const relative = path.relative(path.join(harness().root, "home"), directory)
  await dialog.getByPlaceholder("Search folders").fill(`~/${relative}`)
  // A folder row reads as its parent path, then its name, then a slash: "~/projects/ acceptance /".
  const row = new RegExp(`^~/${escape(path.dirname(relative))}/\\s*${escape(path.basename(relative))}\\s*/$`)
  await dialog.getByRole("button", { name: row }).click()
  await expect(page.getByRole("heading", { name: "Give Vector one concrete outcome." })).toBeVisible()
}

/** From an opened project's Home, a new session's empty composer. */
export async function newSession(page: Page) {
  await page.getByRole("region", { name: "Recent sessions" }).getByRole("button", { name: "New session" }).click()
  await expect(composer(page)).toBeVisible()
}

export function composer(page: Page) {
  return page.getByRole("textbox", { name: /^Ask anything/ })
}

export function transcript(page: Page) {
  return page.getByRole("region", { name: "scrollable content" })
}

/** Types into the composer and sends with Enter, then waits for the message to show in the transcript. */
export async function sendPrompt(page: Page, text: string) {
  await composer(page).click()
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
  await expect(
    transcript(page).locator('[data-component="user-message"]').filter({ hasText: text }).last(),
  ).toBeVisible()
}

/** Waits for `text` in the transcript and for the session to be idle again. */
export async function waitForReply(page: Page, text: string | RegExp) {
  await expect(transcript(page).getByText(text).first()).toBeVisible()
  await waitForIdle(page)
}

/** Waits for the open session's header to read Ready: no turn running, nothing waiting on an answer. */
export async function waitForIdle(page: Page) {
  await expect(page.locator("[data-vector-session-status]").first()).toHaveAttribute("data-status", "ready")
}

/** Answers the permission the session is waiting on, from the dock above the composer. */
export async function answerPermission(page: Page, answer: "once" | "always" | "deny") {
  const dock = page.locator('[data-component="dock-prompt"][data-kind="permission"]')
  await expect(dock).toBeVisible()
  const label = { once: "Allow once", always: "Allow always", deny: "Deny" }[answer]
  await dock.getByRole("button", { name: label, exact: true }).click()
  await expect(dock).toBeHidden()
}

/**
 * Follows the page's requests to the engine from now on. `settled()` waits until none has been in flight for half a
 * second, so whatever their answers show is on screen. Event streams, which stay open, do not count.
 */
export function engineRequests(page: Page) {
  const engine = harness().engine
  const open = new Set<Request>()
  const changed = { at: Date.now() }
  const done = (request: Request) => {
    if (open.delete(request)) changed.at = Date.now()
  }
  page.on("request", (request) => {
    if (!request.url().startsWith(engine)) return
    open.add(request)
    changed.at = Date.now()
  })
  page.on("response", (response) => {
    if (response.headers()["content-type"]?.startsWith("text/event-stream")) done(response.request())
  })
  page.on("requestfinished", done)
  page.on("requestfailed", done)
  return {
    settled: () =>
      expect
        .poll(() => open.size === 0 && Date.now() - changed.at >= 500, {
          message: "engine requests still in flight",
          intervals: [100],
        })
        .toBe(true),
  }
}

/** Opens Settings from the page's Settings button, then `tab` when given; returns the Settings dialog. */
export async function openSettings(page: Page, tab?: string): Promise<Locator> {
  await page.getByRole("button", { name: "Settings", exact: true }).first().click()
  const settings = page.getByRole("dialog").filter({ has: page.getByLabel("Settings categories") })
  await expect(settings).toBeVisible()
  if (!tab) return settings
  await settings.getByRole("tab", { name: tab, exact: true }).click()
  await expect(settings.getByRole("tabpanel", { name: tab })).toBeVisible()
  return settings
}

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
