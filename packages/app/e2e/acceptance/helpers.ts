import path from "node:path"
import { test as base, expect, type Locator, type Page } from "@playwright/test"
import { createProject, harness, type EngineChange } from "./harness"
import type { Hit, Reply } from "./model-server"

export { expect }
export { harness, README } from "./harness"
export { lastUserText, messagesOf, textOf, type Hit, type Message, type Reply } from "./model-server"

type Fixtures = {
  /** The scripted model server, emptied before each test: nothing queued, no requests recorded. */
  model: ModelServer
  /** `show` keeps the first-run checklist; `dismiss` (the default) closes it whenever it covers the app. */
  firstRun: "show" | "dismiss"
  /**
   * Uncaught errors the page threw. The test fails if any are left at its end; a spec that expects one removes it.
   */
  pageErrors: string[]
  /** Closes the first-run checklist whenever it covers the app, unless `firstRun` is `show`. */
  checklist: void
}

export const test = base.extend<Fixtures>({
  baseURL: async ({}, use) => use(harness().app),
  firstRun: ["dismiss", { option: true }],
  model: [
    async ({}, use) => {
      const model = modelServer()
      await model.reset()
      await use(model)
    },
    { auto: true },
  ],
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on("pageerror", (error) => errors.push(error.stack ?? error.message))
      await use(errors)
      expect(errors, "uncaught errors in the page").toEqual([])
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
  return {
    /** Replies the model gives, in order, to the requests that match them (title requests never take one). */
    queue: (...replies: Reply[]) => control("queue", "POST", replies),
    text: (text: string) => control("queue", "POST", [{ text }]),
    /** A reply that calls one tool, then the text the model answers once the engine sends the tool's result. */
    tool: (name: string, input: unknown, then = "Done.") =>
      control("queue", "POST", [{ tools: [{ name, input }] }, { text: then }]),
    error: (status: number, body?: unknown) => control("queue", "POST", [{ error: { status, body } }]),
    /** What every request nothing queued matches gets, until the next reset. */
    setDefault: (reply: Reply) => control("default", "PUT", reply),
    setTitle: (text: string) => control("title", "PUT", { text }),
    /** Every request the engine sent, title requests included, oldest first. */
    hits,
    /** The conversation requests alone, oldest first. */
    chats: async () => (await hits()).filter((hit) => hit.kind === "chat"),
    pending: async (): Promise<number> => (await control("state")).pending,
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
