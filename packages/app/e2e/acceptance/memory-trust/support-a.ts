import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import type { Locator, Page } from "@playwright/test"
import {
  expect,
  harness,
  messagesOf,
  newProject,
  newSession,
  openProject,
  openSettings,
  sendPrompt,
  textOf,
  waitForReply,
  type Hit,
  type ModelServer,
} from "../helpers"

// Steps the memory specs share: Settings > Memory in either design, the engine's memory routes, brain.db as it is on
// disk, what a request to the model carried, and the second window.
//
// The new design has a Memory page of its own (src/signature/screens/brain): one list for a repository and one for the
// person, what can be done to a row in its menu, and where it came from behind "Where it came from". What the specs
// ask of either page is the same, so only the steps here differ.

export type Entry = {
  id: string
  scope: "repository" | "personal"
  kind: string
  origin: string
  status: string
  pinned: boolean
  text: string
  hold?: string
  private?: boolean
  facet?: string
}

/** One request to an engine route of a folder, as the app sends it; `headers` for a caller other than the owner. */
export async function engine<T = unknown>(
  method: string,
  route: string,
  input: { directory?: string; body?: unknown; headers?: Record<string, string>; base?: string } = {},
) {
  const url = new URL(route, input.base ?? harness().engine)
  if (input.directory) url.searchParams.set("directory", input.directory)
  const response = await fetch(url, {
    method,
    headers: {
      ...(input.body === undefined ? {} : { "content-type": "application/json" }),
      ...input.headers,
    },
    ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
  })
  const text = await response.text()
  return {
    status: response.status,
    text,
    // Not every answer is JSON: an export is Markdown, and a refused login has no body.
    body: parsed(text) as T,
  }
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The entries Settings > Memory would list for a folder. */
export async function entries(directory: string, filter: "active" | "review" | "archived" | "all" | "learned" = "all") {
  const result = await engine<{ entries: Entry[] }>("GET", `/memory?filter=${filter}`, { directory })
  expect(result.status).toBe(200)
  return result.body.entries
}

/** Saves an entry the way the Memory page's box does. */
export async function remember(
  directory: string,
  text: string,
  input: { kind?: string; scope?: "repository" | "personal" } = {},
) {
  const saved = await engine<Entry>("POST", "/memory", {
    directory,
    body: { kind: input.kind ?? "lesson", text, scope: input.scope ?? "repository" },
  })
  expect(saved.status, saved.text).toBe(200)
  return saved.body
}

/** Vector's data folder of the run, where brain.db is. */
export function dataFolder() {
  return path.join(harness().root, "xdg/data/vector")
}

/** The run's brain.db. A development build names it after its channel. */
export function brainFile() {
  const folder = path.join(dataFolder(), "brain")
  const name = readdirSync(folder).find((file) => /^brain.*\.db$/.test(file))
  if (!name) throw new Error(`No brain.db in ${folder}`)
  return path.join(folder, name)
}

/** Rows of a query over brain.db, read beside the engine that has it open. */
export function brainRows(query: string, ...values: (string | number)[]) {
  const db = new DatabaseSync(brainFile(), { readOnly: true })
  try {
    return db.prepare(query).all(...values)
  } finally {
    db.close()
  }
}

/** A file's permission bits, such as 0o600. */
export function mode(file: string) {
  return statSync(file).mode & 0o777
}

/** The files under a folder whose bytes hold `text`, as paths in it: what is left of something on disk. */
export function filesWith(folder: string, text: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile())
    .map((item) => path.join(item.parentPath, item.name))
    .filter((file) => readFileSync(file).includes(text))
    .map((file) => path.relative(folder, file))
}

/**
 * Every file of the run's Vector folders (data, config, state, cache) that holds `text`: brain.db, the session
 * database, logs and copies alike. Only for words the test never types in a session, which keeps what was typed.
 */
export function keptIn(text: string) {
  return filesWith(path.join(harness().root, "xdg"), text)
}

/** Every word a request sent the model: its system prompt, messages, tool calls and tool results. */
export function sent(hit: Hit) {
  return messagesOf(hit.body)
    .map((message) => `${textOf(message)}\n${JSON.stringify(message)}`)
    .join("\n")
}

/** Whether a window shows the new design. */
export async function signature(page: Page) {
  return (await page.locator('html[data-shell="signature"]').count()) > 0
}

/** Settings > Memory, at one of its sections. */
export async function openMemory(page: Page, section = "Memory") {
  const settings = await openSettings(page, "Memory")
  const memory = settings.locator(".settings-memory, [data-vxs-brain]")
  await expect(memory).toBeVisible()
  if (section !== "Memory") await memorySection(memory, section)
  return memory
}

/** Moves the open Memory page to another of its sections. In the new design, About you is the person's own list. */
export async function memorySection(memory: Locator, section: string) {
  const about = section === "About you" && (await signature(memory.page()))
  // The new design's tab also says how much waits for review.
  const name = about ? /^Memory/ : new RegExp(`^${section}`)
  const tab = memory.getByRole("tablist", { name: "Memory sections" }).getByRole("tab", { name })
  await tab.click()
  await expect(tab).toHaveAttribute("aria-selected", "true")
  if (about) await showScope(memory, "personal")
}

/** Shows the repository's memory, or the person's own, which goes with them to every repository. */
export async function showScope(memory: Locator, scope: "repository" | "personal") {
  if (!(await signature(memory.page()))) {
    const name = scope === "repository" ? "This repository" : "Every repository"
    return memory.getByRole("tab", { name, exact: true }).click()
  }
  const button = memory
    .getByRole("group", { name: "Whose memory" })
    .getByRole("button", { name: scope === "repository" ? "This repository" : "Your memory", exact: true })
  await button.click()
  await expect(button).toHaveAttribute("aria-pressed", "true")
}

const FILTERS = { active: "In use", review: "Needs review", archived: "Archived", all: "Everything" }

/** Lists what is in use, what waits for review, or what was put away. */
export async function showOnly(memory: Locator, filter: keyof typeof FILTERS) {
  await memory
    .getByRole("tab", { name: new RegExp(`^${FILTERS[filter]}`) })
    .or(memory.locator(`[data-filter="${filter}"]`))
    .click()
}

/** How many entries the page says are in use here. */
export function inUse(memory: Locator, count: number) {
  return memory
    .getByText(new RegExp(`^${count} in use`))
    .or(memory.locator('[data-filter="active"]').filter({ hasText: new RegExp(`^In use\\s*${count}$`) }))
}

/** Every listed entry. */
export function memoryRows(memory: Locator) {
  return memory.locator(
    '[data-component="settings-memory-entry"], [data-component="settings-memory-about-entry"], article[data-entry]',
  )
}

/** The listed entries that hold `text`, or the one with an id, whatever is being typed in it. */
export function memoryRow(memory: Locator, entry: string | RegExp | { id: string }) {
  if (typeof entry === "string" || entry instanceof RegExp) return memoryRows(memory).filter({ hasText: entry })
  return memoryRows(memory)
    .filter({ hasText: entry.id })
    .or(memory.locator(`article[data-entry="${entry.id}"]`))
}

/** Presses one of a row's actions, such as Edit, Pin or Archive. */
export async function press(row: Locator, action: string) {
  if (!(await signature(row.page()))) return row.getByRole("button", { name: action, exact: true }).click()
  await row.hover()
  await row.getByRole("button", { name: "More actions for this entry" }).click()
  await row.page().getByRole("menuitem", { name: action, exact: true }).click()
}

/** The actions a row offers. */
export async function actions(row: Locator) {
  if (!(await signature(row.page()))) return row.getByRole("button").allTextContents()
  await row.getByRole("button", { name: "More actions for this entry" }).click()
  await expect(row.page().getByRole("menuitem", { name: "Where it came from" })).toBeVisible()
  const offered = [
    ...(await row.getByRole("button").allTextContents()),
    ...(await row.page().getByRole("menuitem").allTextContents()),
  ]
  await row.page().keyboard.press("Escape")
  await expect(row.page().getByRole("menuitem")).toHaveCount(0)
  // Reading where it came from changes nothing.
  return offered.map((name) => name.trim()).filter((name) => name && name !== "Where it came from")
}

/** What a row says of its kind, who kept it and when, with straight quotes. */
export async function about(row: Locator) {
  if (!(await signature(row.page()))) return (await row.textContent()) ?? ""
  await press(row, "Where it came from")
  const details = row.getByRole("group", { name: "Where it came from" })
  const text = (await details.textContent()) ?? ""
  await details.getByRole("button", { name: "Close", exact: true }).click()
  await expect(details).toHaveCount(0)
  return text.replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
}

/** What the page says a change came to. */
export function said(memory: Locator, text: string) {
  return memory.getByRole("status").filter({ hasText: text })
}

/** What the page says went wrong, without the button that closes it. */
export function problem(memory: Locator) {
  return memory.locator('p[role="alert"], [role="alert"] p')
}

/** Picks one value of a choice: a select in the old design, a menu in the new one. */
export async function choose(scope: Locator, label: string, value: { value: string; label: string }) {
  if (!(await signature(scope.page()))) {
    await scope.getByLabel(label).selectOption(value.value)
    return
  }
  await scope.getByRole("button", { name: new RegExp(`^${label}, `) }).click()
  await scope.page().getByRole("menuitemradio", { name: value.label }).click()
}

/** Turns a switch with the keyboard, which works on either design's drawing of it. */
export async function flip(control: Locator, on: boolean) {
  await expect(control).toBeChecked({ checked: !on })
  await control.focus()
  await control.press("Space")
  await expect(control).toBeChecked({ checked: on })
}

/** For `allowedErrors`: a page logs this when a test leaves or reloads it while it lists its terminals. */
export const LEFT = {
  "a page is left while it lists its terminals": /Failed to list terminals TypeError: Failed to fetch/,
}

/** A word no other test uses, so what is found on disk or in a request is this test's. */
export function word(name: string) {
  // Letters only: beside "password" or "key", a word with digits in it reads as a credential, and Vector drops it.
  return `${name}${Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join("")}`
}

/** Another window of the app at the same address, as the desktop's second window or a second tab is. */
export async function secondWindow(page: Page) {
  const window = await page.context().newPage()
  await window.addLocatorHandler(window.getByRole("heading", { name: /first steps/i }), () =>
    window.getByRole("button", { name: "Keep building" }).click(),
  )
  await window.goto(page.url())
  return window
}

/** Tells a page its window has focus again, as switching to it does: headless pages all count as focused already. */
export async function focusWindow(page: Page) {
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
}

/** Adds an entry through the Memory page's own box and returns the row it becomes. */
export async function add(memory: Locator, text: string, kind?: string) {
  if (kind) await choose(memory, "Kind of memory", { value: kind, label: kind[0].toUpperCase() + kind.slice(1) })
  await memory.getByLabel("New memory").fill(text)
  await memory.getByRole("button", { name: "Remember", exact: true }).click()
  await expect(memory.getByLabel("New memory")).toHaveValue("")
}

/** Forgets an entry from its row, answering the page's question. */
export async function forget(memory: Locator, text: string) {
  const row = memoryRow(memory, text)
  await press(row, (await signature(memory.page())) ? "Forget…" : "Forget")
  await expect(row.getByText("Forget this for good? Vector will not learn it again.")).toBeVisible()
  await row.getByRole("button", { name: "Forget", exact: true }).click()
  await expect(said(memory, "Forgotten.")).toBeVisible()
  await expect(row).toHaveCount(0)
}

/** A repository of the test's own, open on a new session. */
export async function openSession(page: Page, name: string) {
  const project = await newProject(name)
  await openProject(page, project)
  await newSession(page)
  return project
}

/** A new session of a repository that is open already, reached from its Home as a person does. */
export async function anotherSession(page: Page, project: string) {
  await openProject(page, project)
  await newSession(page)
}

/** Sends a prompt in the open session, waits for `reply`, and returns what the request that got it carried. */
export async function ask(page: Page, model: ModelServer, prompt: string, reply: string) {
  await model.queue({ text: reply, match: prompt })
  await sendPrompt(page, prompt)
  await waitForReply(page, reply)
  return sent((await model.chats()).at(-1)!)
}

/** Everything erased and the settings a new install has: what an earlier test left would be recalled in this one. */
export async function forgetAll() {
  const directory = harness().project
  expect((await engine("POST", "/memory/erase", { directory, body: { scope: "all" } })).status).toBe(200)
  const settings = await engine("PATCH", "/memory/settings", {
    directory,
    body: {
      learning: true,
      modelLearner: "local-only",
      facets: { format: true, workflow: true, vocabulary: true, tooling: true, sources: true, style: true },
    },
  })
  expect(settings.status).toBe(200)
}
