import { readdir, rm } from "node:fs/promises"
import path from "node:path"
import type { Locator, Page } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { signature } from "../../utils/app"
import { expect, harness, messagesOf, newSession, openProject, sendPrompt, textOf, type Hit } from "../helpers"

// Steps the permission specs share: the question above the message box, the engine's own list of waiting questions and
// of Allow always answers, and the tool calls it recorded.

export type Ask = {
  id: string
  sessionID: string
  permission: string
  patterns: string[]
  always: string[]
  metadata: Record<string, unknown>
}

/** The time a person takes to read a question before they answer it. */
async function readPermission(page: Page) {
  await expect(dock(page)).toBeVisible()
  await page.waitForTimeout(600)
}

/** The permission question above the message box, in either design. */
export function dock(page: Page) {
  return page.locator('[data-component="dock-prompt"][data-kind="permission"], [data-vxs-composer="permission"]')
}

export function answerButton(page: Page, name: "Allow once" | "Allow always" | "Deny") {
  return dock(page).getByRole("button", { name, exact: true })
}

/** Answers the question on screen and leaves what comes after it to the spec (answerPermission waits for none). */
export async function answer(page: Page, label: "Allow once" | "Allow always" | "Deny") {
  await readPermission(page)
  await answerButton(page, label).click()
}

/** What the question says it is about: the commands, files or addresses, one line each, as they stand in the page. */
export function asked(page: Page): Locator {
  return dock(page).locator('[data-slot="permission-patterns"] code, [data-slot="command"]')
}

function route(path: string, directory: string) {
  const url = new URL(path, harness().engine)
  url.searchParams.set("directory", directory)
  return url
}

/** The questions the engine waits on in a folder, oldest first. */
export async function waiting(directory: string): Promise<Ask[]> {
  const response = await fetch(route("/permission", directory))
  if (!response.ok) throw new Error(`engine GET /permission: ${response.status} ${await response.text()}`)
  return response.json()
}

/** The folder's Allow always answers, as `permission pattern`. */
export async function allowedAlways(directory: string): Promise<string[]> {
  const response = await fetch(route("/permission/approved", directory))
  if (!response.ok) throw new Error(`engine GET /permission/approved: ${response.status} ${await response.text()}`)
  return (await response.json()).map(
    (rule: { permission: string; pattern: string }) => `${rule.permission} ${rule.pattern}`,
  )
}

/** Answers a question over HTTP, as another window, the terminal app or a paired phone does. */
export function answerElsewhere(
  directory: string,
  id: string,
  body: { reply: "once" | "always" | "reject"; message?: string },
) {
  return fetch(route(`/permission/${id}/reply`, directory), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

/** Opens the project in a new session and sends the prompt whose scripted reply calls the tools. */
export async function ask(page: Page, project: string, prompt: string) {
  await openProject(page, project)
  await newSession(page)
  await sendPrompt(page, prompt)
  await expect(page).toHaveURL(/\/session\/ses_[A-Za-z0-9]+/)
  return new URL(page.url()).pathname.match(/\/session\/(ses_[A-Za-z0-9]+)/)![1]
}

/** The same in a folder the open folder dialog puts under another name, such as a worktree: by its address. */
export async function askInFolder(page: Page, folder: string, prompt: string) {
  const response = await fetch(route("/session", folder), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  if (!response.ok) throw new Error(`engine POST /session: ${response.status} ${await response.text()}`)
  const session: { id: string } = await response.json()
  await page.goto(`/${base64Encode(folder)}/session/${session.id}`)
  await sendPrompt(page, prompt)
  return session.id
}

export const bash = (command: string, description = "Run it") => ({ name: "bash", input: { command, description } })

/** The tool results the engine sent the model in one request, in order. */
export function toolResults(hit: Hit) {
  return messagesOf(hit.body)
    .filter((message) => message.role === "tool")
    .map((message) => textOf(message))
}

/** Every tool call the engine recorded in a session, as `[command or tool, status]`, oldest first. */
export async function calls(sessionID: string) {
  const response = await fetch(new URL(`/session/${sessionID}/message`, harness().engine))
  const messages: {
    parts: {
      type: string
      tool?: string
      state?: { status: string; error?: string; input?: Record<string, unknown> }
    }[]
  }[] = await response.json()
  return messages
    .flatMap((message) => message.parts)
    .filter((part) => part.type === "tool")
    .map((part) => ({
      tool: part.tool ?? "",
      command: String(part.state?.input?.command ?? part.state?.input?.filePath ?? ""),
      status: part.state?.status ?? "",
      error: part.state?.error,
    }))
}

/** Picks a mode from the message box: today's Mode menu, or the new design's Mode chip. */
export async function pickMode(page: Page, mode: "Manual" | "Full access") {
  if (await signature(page)) {
    await page.locator('[data-chip="mode"]').click()
    await page.getByRole("menuitemradio", { name: new RegExp(`^${mode}`) }).click()
    await expect(page.locator('[data-chip="mode"]')).toHaveText(new RegExp(mode))
    return
  }
  const trigger = page.locator('[data-action="prompt-mode"]')
  await trigger.click()
  await page
    .getByRole("group", { name: "Mode" })
    .getByRole("button", { name: new RegExp(`^${mode}`) })
    .click()
  await expect(trigger).toHaveText(mode)
}

/**
 * Zero data retention keeps its confirmed state in the engine's state folder, which an engine restart keeps: a spec that
 * turned it on removes it, or every later engine of the run would start with it on.
 */
export const zdrState = {
  async clear() {
    const state = path.join(harness().root, "xdg/state/vector")
    const files = await readdir(state).catch(() => [])
    await Promise.all(
      files
        .filter((file) => file.startsWith("zdr-confirmed-"))
        .map((file) => rm(path.join(state, file), { force: true })),
    )
  },
}
