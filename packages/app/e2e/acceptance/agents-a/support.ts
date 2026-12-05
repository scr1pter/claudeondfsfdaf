import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import type { Task } from "@vectordevai/schema/task"
import {
  expect,
  harness,
  lastUserText,
  messagesOf,
  restartEngine,
  textOf,
  type Hit,
  type ModelServer,
} from "../helpers"

// Group support for the agents-a specs: reads of the engine's HTTP API, the requests the scripted model received, and
// the Background tasks pane, all as a user's actions leave them.

/**
 * Restarts the engine so the scripted model answers several requests at once, with `config` merged in. The model server
 * listens on 127.0.0.1, which the engine treats as a model server someone hosts on this computer and sends one request
 * at a time (ModelSlots.DEFAULT_PERMITS in core/local-mode/model-slots.ts). A held reply then holds every other
 * subagent and the main agent too. `concurrency` is the provider option a user sets for a local server that takes more.
 * Call it before the page opens; a spec that calls it restores the default engine in afterAll.
 */
export function concurrentEngine(config: Record<string, unknown> = {}) {
  return restartEngine({ config: { provider: { scripted: { options: { concurrency: 8 } } }, ...config } })
}

/** A JSON route of the engine, as the app reads it. */
export async function engineJSON<T>(route: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${harness().engine}${route}`, init)
  if (!response.ok) throw new Error(`${init?.method ?? "GET"} ${route}: ${response.status} ${await response.text()}`)
  return (await response.json()) as T
}

/** The subagents and background commands of a root session, as the Background tasks pane lists them. */
export function taskList(sessionID: string, directory: string) {
  return engineJSON<Task.ListResult>(
    `/experimental/session/${sessionID}/tasks?directory=${encodeURIComponent(directory)}&shells=true`,
  )
}

export type SessionInfo = { id: string; parentID?: string; title: string; directory: string }

export function sessionChildren(sessionID: string) {
  return engineJSON<SessionInfo[]>(`/session/${sessionID}/children`)
}

/** The root session the test drove: the session of its first chat turn. */
export async function rootSession(model: ModelServer) {
  await expect
    .poll(async () => (await model.chats()).length, { message: "no chat turn reached the model" })
    .toBeGreaterThan(0)
  const session = (await model.chats())[0].session
  if (!session) throw new Error("The first chat turn carried no session header")
  return session
}

/** Every request a subagent of `parent` sent the model, oldest first. */
export async function childTurns(model: ModelServer, parent: string) {
  return (await model.hits()).filter((hit) => hit.kind === "chat" && hit.parent === parent)
}

/** The names of the tools a request offered. */
export function toolNames(hit: Hit) {
  const tools = Array.isArray(hit.body.tools) ? hit.body.tools : []
  return tools.flatMap((tool: { function?: { name?: unknown } }) =>
    typeof tool?.function?.name === "string" ? [tool.function.name] : [],
  )
}

/** The description a request gave one of its tools, or undefined when it did not offer it. */
export function toolDescription(hit: Hit, name: string) {
  const tools = Array.isArray(hit.body.tools) ? hit.body.tools : []
  const found = tools.find((tool: { function?: { name?: unknown } }) => tool?.function?.name === name) as
    | { function?: { description?: unknown } }
    | undefined
  return typeof found?.function?.description === "string" ? found.function.description : undefined
}

/** Every message text of a request joined, tool results included. */
export function allText(hit: Hit) {
  return messagesOf(hit.body)
    .map((message) => textOf(message))
    .join("\n")
}

export { lastUserText }

/** The global config file the engine writes when Settings saves, parsed, or {} when there is none yet. */
export function globalConfig(): Record<string, unknown> {
  const folder = path.join(harness().root, "xdg/config/vector")
  const file = ["vector.jsonc", "vector.json", "config.json"]
    .map((name) => path.join(folder, name))
    .find((candidate) => existsSync(candidate))
  if (!file) return {}
  return JSON.parse(readFileSync(file, "utf8").replace(/^\s*\/\/.*$/gm, ""))
}

/** Opens the Background tasks pane from the session header's Tasks button, when it is not open yet. */
export async function openTasks(page: Page) {
  const panel = page.getByRole("complementary", { name: "Background tasks", exact: true })
  if (!(await panel.isVisible())) await page.locator("[data-vector-bg-tasks-launch]").first().click()
  await expect(panel).toBeVisible()
  return panel
}

/** A card in the pane, by its title. */
export function card(panel: Locator, title: string) {
  return panel.locator("article.vector-bg-tasks-card").filter({
    has: panel.page().locator(".vector-bg-tasks-card-title, .vector-bg-tasks-card-heading", { hasText: title }),
  })
}

/** Opens a card's agents: the Finished section and the card itself when it has finished, then its first phase. */
export async function openCard(panel: Locator, title: string) {
  const item = card(panel, title)
  if (!(await item.isVisible())) {
    const finished = panel.getByRole("button", { name: /^Finished \d+$/ })
    if ((await finished.getAttribute("aria-expanded")) !== "true") await finished.click()
  }
  await expect(item).toBeVisible()
  const toggle = item.locator(".vector-bg-tasks-card-toggle")
  if ((await toggle.count()) && (await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click()
  const phase = item.locator(".vector-bg-tasks-phase-toggle").first()
  if ((await phase.getAttribute("aria-expanded")) !== "true") await phase.click()
  return item
}

/** A unique word for this test run, so a prompt's text matches only the replies queued for it. */
export function token(name: string) {
  return `${name}-${Date.now().toString(36)}`
}
