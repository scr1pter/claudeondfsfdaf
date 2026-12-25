import { appendFileSync, readFileSync, statSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { ONBOARDING_KEY } from "../signature/flag"
import { readPermission, settingsAt, signature } from "../utils/app"
import { test as base, expect, type Locator, type Page, type Request } from "../utils/test"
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
  /**
   * Before the page opens, tells the harness which spec file runs: the first test of a file after one that changed the
   * engine's global config (a setting saved through Settings) gets the default engine back.
   */
  specFile: void
  /**
   * Marks the test's start and end in engine.log and, when the test fails, attaches its part of engine.log and every
   * request the engine sent the model during it. A fixture whose own check fails the test sets `failed`, as its error
   * reaches the test's status only after every fixture is torn down.
   */
  diagnostics: { failed: boolean }
}

// What the page reports when a request to the engine finds it gone: the browser's own line for the request, and the
// error the page's code gets from fetch or from its event stream.
const RESOURCE_LOST =
  /net::ERR_(?:CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|EMPTY_RESPONSE|INCOMPLETE_CHUNKED_ENCODING)\b/
const SCRIPT_LOST = /TypeError: (?:Failed to fetch|network error|Load failed)/

// The engine restarts this worker ran, from when each began until it answered again. A report of a lost connection
// that arrives while one lasts, or within RESTART_SETTLE after it, is the restart's, not the page's.
const restarts: { start: number; end: number }[] = []
const RESTART_SETTLE = 2_000

export const test = base.extend<Fixtures>({
  baseURL: async ({}, use) => use(harness().app),
  firstRun: ["dismiss", { option: true }],
  allowedErrors: [{}, { option: true }],
  // Before the page exists: it may restart the engine.
  specFile: [
    async ({}, use, testInfo) => {
      const response = await fetch(`${harness().control}/test`, {
        method: "POST",
        body: JSON.stringify({ file: testInfo.file }),
      })
      if (!response.ok) throw new Error(`The harness could not prepare the engine: ${await response.text()}`)
      await use()
    },
    { auto: true },
  ],
  // Set up before every fixture that can fail the test, so it is torn down after them.
  diagnostics: [
    async ({}, use, testInfo) => {
      const log = path.join(harness().logs, "engine.log")
      const from = statSync(log).size
      const title = `${testInfo.titlePath.slice(1).join(" › ")} (${path.basename(testInfo.file)}:${testInfo.line})`
      appendFileSync(log, `--- acceptance: started ${title} at ${new Date().toISOString()}\n`)
      const diagnostics = { failed: false }
      await use(diagnostics)
      appendFileSync(log, `--- acceptance: ended ${title} at ${new Date().toISOString()}\n`)
      if (!diagnostics.failed && testInfo.status === testInfo.expectedStatus) return
      // Attached as files, so the terminal names them instead of printing them; Playwright copies each into the test's
      // output folder, and these copies go with the temporary folder.
      const engineLog = path.join(harness().root, "tmp", `${testInfo.testId}-engine.log`)
      const requests = path.join(harness().root, "tmp", `${testInfo.testId}-model-requests.log`)
      await writeFile(engineLog, readFileSync(log).subarray(from))
      await writeFile(requests, describeHits(await modelServer().hits()))
      await testInfo.attach("engine.log", { path: engineLog, contentType: "text/plain" })
      await testInfo.attach("model requests", { path: requests, contentType: "text/plain" })
    },
    { auto: true },
  ],
  // Set up before `model`, so it is torn down after it: an error while the model fixture stops the test's sessions
  // still fails the test.
  pageErrors: [
    async ({ page, allowedErrors, diagnostics }, use) => {
      const errors: string[] = []
      const engine = harness().engine
      // A page the test itself leaves, by a reload or an address, loses what it was still asking for. What it says of that
      // comes before the next page is there.
      const left = { page: false }
      page.on("request", (request) => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) left.page = true
      })
      page.on("domcontentloaded", () => {
        left.page = false
      })
      const add = (error: string, lost: boolean) => {
        const now = Date.now()
        if (lost && left.page) return
        if (lost && restarts.some((restart) => now >= restart.start && now <= restart.end + RESTART_SETTLE)) return
        errors.push(error)
      }
      page.on("pageerror", (error) =>
        add(`page error: ${error.stack ?? error.message}`, SCRIPT_LOST.test(`${error.name}: ${error.message}`)),
      )
      page.on("console", (message) => {
        if (message.type() !== "error") return
        const at = message.location().url
        const text = message.text()
        add(
          `console error: ${text}${at ? ` (${at})` : ""}`,
          at.startsWith(engine) ? RESOURCE_LOST.test(text) : SCRIPT_LOST.test(text),
        )
      })
      page.on("response", (response) => {
        if (response.status() < 400 || !response.url().startsWith(engine)) return
        add(`engine ${response.status()}: ${response.request().method()} ${response.url().slice(engine.length)}`, false)
      })
      await use(errors)
      const unexpected = errors.filter((error) => !Object.values(allowedErrors).some((pattern) => pattern.test(error)))
      if (unexpected.length) diagnostics.failed = true
      expect(unexpected, "errors in the page, or engine responses with an error status").toEqual([])
    },
    { auto: true },
  ],
  model: [
    // Takes `page` only to be torn down before it, so its teardown starts as soon as the test body ends.
    async ({ page, diagnostics }, use, testInfo) => {
      const model = modelServer()
      await model.reset(testInfo.titlePath.slice(1).join(" › "))
      await use(model)
      const failing = <T>(run: Promise<T>) =>
        run.catch((error) => {
          diagnostics.failed = true
          throw error
        })
      // Every session the test drove stops, as the app's Stop stops it: a retry the engine has scheduled, a turn it
      // has queued or a background job it runs never reaches a later test.
      const stopped = await failing(stopSessions(await model.hits()))
      await failing(model.settle())
      // A turn after that is one the test never waited for, such as a prompt sent as it ended.
      const late = (await model.hits()).filter(
        (hit) => hit.kind === "chat" && hit.source !== "stale" && hit.at >= stopped,
      )
      if (late.length) {
        diagnostics.failed = true
        await stopSessions(late)
      }
      expect(
        late.map((hit) => `${hit.source} reply to: ${lastUserText(hit.body).slice(0, 120)}`),
        `chat requests that reached the model after the test's sessions were stopped, on ${page.url()}`,
      ).toEqual([])
    },
    { auto: true },
  ],
  checklist: [
    async ({ page, firstRun }, use) => {
      // A fresh browser context is a first run, so the checklist opens over Home in every test.
      if (firstRun === "dismiss") {
        await page.addLocatorHandler(page.getByRole("heading", { name: /first steps/i }), () =>
          page.getByRole("button", { name: "Keep building" }).click(),
        )
        // The new design's Getting started opens over Home by itself a moment later, in the middle of a test's click.
        await page.addInitScript((key) => {
          // A sandboxed frame has no storage.
          if (origin === "null") return
          localStorage.setItem(key, JSON.stringify({ tour: true, ...JSON.parse(localStorage.getItem(key) ?? "{}") }))
        }, ONBOARDING_KEY)
      }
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
    /**
     * The turns of the sessions a spec drives, oldest first: no title or helper request, no subagent's turn, no turn of
     * an earlier test's session.
     */
    chats: async () => (await hits()).filter((hit) => hit.kind === "chat" && !hit.parent && hit.source !== "stale"),
    pending: async () => (await state()).pending,
    /** Waits until no reply is streaming and no request has arrived for a second; fails after 15 seconds. */
    settle: () => settle(Date.now() + 15_000),
    /** Empties it, naming the test that starts in model.log. Every session seen so far becomes an earlier test's. */
    reset: (test = "") => control("reset", "POST", { test }),
  }
}

/**
 * Stops every session these requests came from, as the app's Stop does, and waits until the engine reports each idle.
 * Returns when that was.
 */
async function stopSessions(hits: Hit[]) {
  const engine = harness().engine
  const sessions = [...new Set(hits.flatMap((hit) => [hit.session, hit.parent]).filter((id) => id !== undefined))]
  // A session's routes find its folder themselves; the status of its folder's sessions has to name it.
  const directories = await Promise.all(
    sessions.map(async (id) => {
      await fetch(`${engine}/session/${id}/abort`, { method: "POST" })
      const response = await fetch(`${engine}/session/${id}`)
      return response.ok ? String((await response.json()).directory) : undefined
    }),
  )
  const folders = [...new Set(directories.filter((directory) => directory !== undefined))]
  await expect
    .poll(
      async () => {
        const busy = await Promise.all(
          folders.map(async (folder) =>
            Object.keys(await (await fetch(`${engine}/session/status?directory=${encodeURIComponent(folder)}`)).json()),
          ),
        )
        return sessions.filter((id) => busy.flat().includes(id))
      },
      { message: "sessions the engine still runs after Stop", timeout: 15_000 },
    )
    .toEqual([])
  return Date.now()
}

// One line per request, for the report of a failed test.
function describeHits(hits: Hit[]) {
  if (!hits.length) return "No request reached the model during the test."
  return hits
    .map((hit) =>
      [
        new Date(hit.at).toISOString(),
        `${hit.kind}/${hit.source}`,
        `session=${hit.session ?? "-"}`,
        ...(hit.parent ? [`parent=${hit.parent}`] : []),
        `prompt=${JSON.stringify(lastUserText(hit.body).slice(0, 160))}`,
        `reply=${JSON.stringify(hit.reply)}`,
      ].join(" "),
    )
    .join("\n")
}

/**
 * Restarts the engine with `change` deep-merged over the default config, or with the default config when no change is
 * given; either way its global config folder is as the run started it. Its data folder survives; the page must reload
 * to reconnect, and what the page reports about the lost connection meanwhile is not counted in `pageErrors`. A spec
 * that changes config restores it after.
 */
export async function restartEngine(change: EngineChange = {}) {
  const restart = { start: Date.now(), end: Number.POSITIVE_INFINITY }
  restarts.push(restart)
  const response = await fetch(`${harness().control}/engine/restart`, {
    method: "POST",
    body: JSON.stringify(change),
  }).finally(() => {
    restart.end = Date.now()
  })
  if (!response.ok) throw new Error(`Engine restart failed: ${await response.text()}`)
}

/**
 * Another fresh git project for a spec that needs one of its own, at ~/projects/<name>, or `<name>-2` and so on when an
 * earlier test (a repeat, a retry) took that name. Use the path it returns.
 */
export function newProject(name: string) {
  return createProject(harness().root, name)
}

// The new design has no Home of its own: "/" is an empty session with the choice of a repository.
const newHome = (page: Page) => page.locator("[data-vxs-new-session]")

export async function openHome(page: Page) {
  // On a slow machine the new design's first start opens Getting started before the first click. A person closes it.
  const started = page.getByRole("dialog", { name: "Getting started" })
  await page.addLocatorHandler(started, () => started.getByRole("button", { name: /^Close/ }).click())
  await page.goto("/")
  await expect(page.locator("[data-vector-home]").or(newHome(page))).toBeVisible()
}

/**
 * Opens a repository the way a user does: Home, Add repository (or Open a folder…), type its `~/` path, pick it. With
 * `settle: false` it does not wait for the engine to have read the repository, as a user in a hurry does not either.
 */
export async function openProject(page: Page, directory = harness().project, input = { settle: true }) {
  await openHome(page)
  const engine = engineRequests(page)
  // The first-run card of the new design offers the folder too, and once a repository is open the menu of its chip does.
  const add = page
    .getByRole("button", { name: "Add repository" })
    .or(newHome(page).getByRole("button", { name: "Open a folder…", exact: true }).first())
  const chip = newHome(page).getByRole("button", { name: /^Repository: / })
  await expect(add.or(chip).first()).toBeVisible()
  if (!(await add.isVisible())) await chip.click()
  await add.or(page.locator('[data-component="vxs-picker-row"]', { hasText: "Open a folder…" })).click()
  const relative = path.relative(path.join(harness().root, "home"), directory)
  await pickFolder(page, relative)
  await expect(
    page
      .getByRole("heading", { name: "Give Vector one concrete outcome." })
      .or(newHome(page).getByRole("button", { name: `Repository: ${path.basename(relative)}`, exact: true })),
  ).toBeVisible()
  // The new design has the message box on this same page, and sends once the repository's agents and models are read.
  if (input.settle && (await newHome(page).isVisible())) await engine.settled()
}

/** Chooses a folder of HOME in the open folder dialog: each design has its own. */
async function pickFolder(page: Page, relative: string) {
  if (await signature(page)) {
    const dialog = page.getByRole("dialog", { name: "Open a folder" })
    await dialog.getByLabel("Folder", { exact: true }).fill(`~/${relative}`)
    await dialog.getByRole("button", { name: "Open", exact: true }).click()
    return
  }
  const dialog = page.getByRole("dialog", { name: "Open repository" })
  await dialog.getByPlaceholder("Search folders").fill(`~/${relative}`)
  // A folder row reads as its parent path, then its name, then a slash: "~/projects/ acceptance /".
  const row = new RegExp(`^~/${escape(path.dirname(relative))}/\\s*${escape(path.basename(relative))}\\s*/$`)
  await dialog.getByRole("button", { name: row }).click()
}

/** From an opened project's Home, a new session's empty composer. */
export async function newSession(page: Page) {
  const button = page.getByRole("region", { name: "Recent sessions" }).getByRole("button", { name: "New session" })
  // Either shows a moment after Settings closes.
  await expect(newHome(page).or(button).first()).toBeVisible()
  if (!(await newHome(page).isVisible())) await button.click()
  await expect(composer(page)).toBeVisible()
}

export function composer(page: Page) {
  return page.getByRole("textbox", { name: /^(Ask anything|Message Vector)/ })
}

/** The composer as a shell. Its name says so in the old design; in the new one its hint does, and the name stays. */
export function terminal(page: Page) {
  return page
    .getByRole("textbox", { name: /^Run a terminal command/ })
    .or(composer(page).and(page.locator('[aria-placeholder^="Run a terminal command"]')))
}

export function transcript(page: Page) {
  return page.getByRole("region", { name: "scrollable content" })
}

/**
 * Picks a mode from the message box's Mode menu and waits until its button names it. A new conversation starts in
 * Manual, where Vector asks before every edit and command; a spec whose agent works by itself picks Full access.
 */
export async function pickMode(page: Page, mode: "Manual" | "Plan" | "Full access", shows: string = mode) {
  const trigger = page.locator('[data-action="prompt-mode"]').filter({ visible: true })
  await trigger.click()
  // Buttons in today's menu, radio rows in the new design's.
  await page
    .getByRole("group", { name: "Mode" })
    .getByRole("button", { name: new RegExp(`^${mode}`) })
    .or(page.getByRole("menuitemradio", { name: new RegExp(`^${mode}`) }))
    .click()
  await expect(trigger).toHaveText(shows)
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

/** The model's side of the transcript: its answer parts, without the prompts or the session's title. */
export function answers(page: Page) {
  return transcript(page).locator('[data-slot="session-turn-assistant-content"]')
}

/**
 * Waits for `text` in the model's answer (a string matches part of it, ignoring case) and for the session to be idle
 * again. Text the prompt or the session's title also holds does not count.
 */
export async function waitForReply(page: Page, text: string | RegExp, status?: "waiting") {
  await expect(answers(page).getByText(text).filter({ visible: true }).first()).toBeVisible()
  await waitForIdle(page, status)
}

/**
 * Waits for the open session's header to read Ready: no turn running, nothing waiting on an answer. In the new design
 * it reads "Waiting for you" while a plan waits for the person, and only once no turn runs: `waiting`.
 */
export async function waitForIdle(page: Page, status: "ready" | "waiting" = "ready") {
  await expect(sessionStatus(page)).toHaveAttribute("data-status", status)
}

/** The open session's status in its header, with the word for it in `data-status`. */
export function sessionStatus(page: Page) {
  return page.locator('[data-vector-session-status], [data-vxs-part="header-status"]').first()
}

/** Waits until the permission question on screen takes an answer: in both designs it takes none in its first moment. */
export const questionTakesAnswer = readPermission

/** The same for the model's own question and for a plan, once it is on screen: only the new design's take none at first. */
export async function askTakesAnswer(page: Page) {
  await expect(page.locator("[data-vxs-ask]:not([data-armed])")).toHaveCount(0)
}

/** The permission the session is waiting on, above the composer. The new design has a dock of its own for a command. */
export function permissionDock(page: Page) {
  return page.locator('[data-component="dock-prompt"][data-kind="permission"], [data-vxs-composer="permission"]')
}

/**
 * Allows once the question that says `what`, and waits until it left. Another may take its place at once, so the dock
 * never empties between them (`answerPermission` waits for it to).
 */
export async function allowOnce(page: Page, what: string | RegExp) {
  const dock = permissionDock(page).filter({ hasText: what })
  await expect(dock).toBeVisible()
  await questionTakesAnswer(page)
  await dock.getByRole("button", { name: "Allow once", exact: true }).click()
  await expect(dock).toHaveCount(0)
}

/** What the question about a change to files says: in the new design it names the file, or how many. */
export const CHANGES_FILES = /Modify files, including edits, writes, and patches|Vector wants to change /

/**
 * Allows a command that writes a file through a redirect. A new conversation is in Manual, which asks before every
 * change to a file and every command: here for the file first, then for the command.
 */
export async function allowWritingCommand(page: Page) {
  await allowOnce(page, CHANGES_FILES)
  await answerPermission(page, "once")
}

/**
 * Answers the permission the session is waiting on, from the dock above the composer. The engine remembers `always`
 * for the project's folder until it restarts, so a spec that answers it works in a project of its own (`newProject`).
 */
export async function answerPermission(page: Page, answer: "once" | "always" | "deny") {
  const dock = permissionDock(page)
  await expect(dock).toBeVisible()
  const label = { once: "Allow once", always: "Allow always", deny: "Deny" }[answer]
  await questionTakesAnswer(page)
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

// The pages of the new design's Settings whose title is not their name in the list.
const TITLES: Record<string, string> = {
  Accessibility: "Readable by default",
  Agents: "Subagents and subagent specialists",
  "Default models": "Models",
  "Environment & servers": "Servers",
  Notifications: "Alerts",
  "Providers & keys": "Providers",
  "Repository trust": "Decide what a repository may run",
}

/** The title over a page of the new design's Settings, by the page's name in the list. */
export function settingsTitle(name: string) {
  return TITLES[name] ?? name
}

/** Opens Settings from the page's Settings button, then `tab` when given; returns Settings (utils/app.ts). */
export async function openSettings(page: Page, tab?: string): Promise<Locator> {
  const button = page.getByRole("button", { name: "Settings", exact: true }).first()
  const place = page.locator('[data-vxs-settings="root"]')
  // A reload leaves the new design in its Settings, which are a screen of their own there.
  await expect(button.or(place).first()).toBeVisible()
  if (!(await place.isVisible())) await button.click()
  await settingsAt(page, tab)
  const dialog = page.getByRole("dialog").filter({ has: page.getByLabel("Settings categories") })
  // The new design still opens today's dialog for a page it does not have yet.
  const today = await page.locator(".settings-v2-workspace").isVisible()
  const settings = today ? dialog : place
  await expect(settings).toBeVisible()
  if (!tab) return settings
  await expect(
    today
      ? dialog.getByRole("tabpanel", { name: tab })
      : place.getByRole("heading", { level: 1, name: settingsTitle(tab), exact: true }),
  ).toBeVisible()
  return settings
}

/** Closes Settings with Escape. */
export async function escapeSettings(page: Page) {
  await page.keyboard.press("Escape")
  await expect(page.locator('.settings-v2-workspace, [data-vxs-settings="root"]')).toHaveCount(0)
}

/** The open page of Settings, by its name: a tab's panel in the old design, what is beside the list in the new one. */
export function settingsPanel(settings: Locator, name: string) {
  const title = settings.page().getByRole("heading", { level: 1, name: settingsTitle(name), exact: true })
  return settings
    .getByRole("tabpanel", { name, exact: true })
    .or(settings.locator('[data-vxs-settings="content"]').filter({ has: title }))
}

/** A Settings row by its exact title. */
export function settingsRow(scope: Locator, title: string) {
  const name = { hasText: new RegExp(`^${escape(title)}$`) }
  return scope
    .locator(".settings-v2-row-modern")
    .filter({ has: scope.page().locator(".settings-v2-row-title", name) })
    .or(
      scope
        .locator('[data-vxs-settings="row"]')
        .filter({ has: scope.page().locator('[data-part="text"] > [data-part="title"]', name) }),
    )
}

/** A Settings switch row's switch, by the row's title. */
export function settingsSwitch(scope: Locator, title: string) {
  return settingsRow(scope, title).getByRole("switch")
}

/** Turns a Settings switch row on or off the way a user clicks its switch, and checks it moved. */
export async function setSwitch(scope: Locator, title: string, on: boolean) {
  const row = settingsRow(scope, title)
  await expect(row).toBeVisible()
  const input = row.getByRole("switch")
  if ((await input.isChecked()) !== on) {
    await row.locator('[data-slot="switch-control"], [data-component="vxs-switch"] [data-slot="control"]').click()
  }
  if (on) await expect(input).toBeChecked()
  else await expect(input).not.toBeChecked()
}

/** Clicks a switch of Settings, found by its own name, where a user does, on its track, and checks it moved. */
export async function flip(settings: Locator, name: string, on: boolean) {
  const input = settings.getByRole("switch", { name, exact: true })
  await settings
    .locator('[data-component="switch"], [data-component="vxs-switch"]')
    .filter({ has: settings.page().getByRole("switch", { name, exact: true }) })
    .locator('[data-slot="switch-control"], [data-slot="control"]')
    .click()
  if (on) await expect(input).toBeChecked()
  else await expect(input).not.toBeChecked()
}

/** Picks an option in a Settings select row: opens its list, clicks the option, checks the row shows it. */
export async function pickOption(scope: Locator, title: string, option: string) {
  const row = settingsRow(scope, title)
  await row.getByRole("button").click()
  const list = scope.page()
  const item = list
    .getByRole("option", { name: option, exact: true })
    // In the new design a choice's name can end with a note, such as where a shell is.
    .or(list.getByRole("menuitemradio").filter({ has: list.getByText(option, { exact: true }) }))
  await expect(item, `the "${title}" list shows "${option}"`).toBeVisible()
  await item.click()
  await expect(row.getByRole("button")).toContainText(option)
  // On its way out the new design's list takes no keys, so an Escape meant for Settings waits until it is gone.
  await expect(list.getByRole("menu")).toHaveCount(0)
}

/** The value a Settings select row shows. */
export function selectValue(scope: Locator, title: string) {
  return settingsRow(scope, title).locator(
    '[data-slot="select-v2-value"], [data-vxs-settings="select"] [data-part="value"]',
  )
}

/** A choice of the agent launcher that is taken: a pressed button in the old design, a picked radio in the new one. */
export function chosen(launcher: Locator, name: string | RegExp) {
  return launcher
    .getByRole("button", { name, pressed: true, exact: true })
    .or(launcher.getByRole("radio", { name, checked: true, exact: true }))
}

function escape(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
