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

/** Every word a request sent the model: its system prompt, messages, tool calls and tool results. */
export function sent(hit: Hit) {
  return messagesOf(hit.body)
    .map((message) => `${textOf(message)}\n${JSON.stringify(message)}`)
    .join("\n")
}

/** Settings > Memory, at one of its sections. */
export async function openMemory(page: Page, section = "Memory") {
  const settings = await openSettings(page, "Memory")
  const memory = settings.locator(".settings-memory")
  await expect(memory).toBeVisible()
  if (section !== "Memory") await memorySection(memory, section)
  return memory
}

/** Moves the open Memory page to another of its sections. */
export async function memorySection(memory: Locator, section: string) {
  const tab = memory.getByRole("tablist", { name: "Memory sections" }).getByRole("tab", { name: section, exact: true })
  await tab.click()
  await expect(tab).toHaveAttribute("aria-selected", "true")
}

/** The listed entries that hold `text`, on the Memory section. */
export function memoryRow(memory: Locator, text: string | RegExp) {
  return memory.locator('[data-component="settings-memory-entry"]').filter({ hasText: text })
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
  if (kind) await memory.getByLabel("Kind of memory").selectOption(kind)
  await memory.getByLabel("New memory").fill(text)
  await memory.getByRole("button", { name: "Remember", exact: true }).click()
  await expect(memory.getByLabel("New memory")).toHaveValue("")
}

/** Forgets an entry from its row, answering the page's question. */
export async function forget(memory: Locator, text: string) {
  const row = memoryRow(memory, text)
  await row.getByRole("button", { name: "Forget", exact: true }).click()
  await expect(row.getByText("Forget this for good? Vector will not learn it again.")).toBeVisible()
  await row.getByRole("button", { name: "Forget", exact: true }).click()
  await expect(memory.getByRole("status").filter({ hasText: "Forgotten." })).toBeVisible()
  await expect(row).toHaveCount(0)
}

/** A repository of the test's own, open on a new session. */
export async function openSession(page: Page, name: string) {
  const project = await newProject(name)
  await openProject(page, project)
  await newSession(page)
  return project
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
