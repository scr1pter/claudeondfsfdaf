import { spawnSync } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import http from "node:http"
import path from "node:path"
import type { Page } from "@playwright/test"
import { composer, expect, harness, messagesOf, textOf, transcript, type Hit } from "../helpers"

// Steps the tools specs share: the open session, the engine's own record of its tool calls, the results the engine sent
// the model, the trust dialog, the terminals the engine runs, what the page's terminals received, and a loopback page.

/** The session the page shows, from its route: /<directory>/session/<id>. */
export async function openSessionID(page: Page) {
  await expect(page).toHaveURL(/\/session\/ses_[A-Za-z0-9]+/)
  return new URL(page.url()).pathname.match(/\/session\/(ses_[A-Za-z0-9]+)/)![1]
}

/** GETs an engine route and returns its JSON. A route of one folder names it with `directory`. */
export async function engineJSON<T = unknown>(route: string, directory?: string): Promise<T> {
  const url = new URL(route, harness().engine)
  if (directory) url.searchParams.set("directory", directory)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`engine GET ${route}: ${response.status} ${await response.text()}`)
  return response.json() as Promise<T>
}

export type ToolPart = {
  id: string
  type: "tool"
  tool: string
  callID?: string
  state: {
    status: string
    input?: Record<string, unknown>
    output?: string
    error?: string
    metadata?: Record<string, unknown>
  }
}

type EngineMessage = { info: { id: string; role: string }; parts: { type: string }[] }

/** Every tool call the engine recorded in a session, oldest first. */
export async function toolParts(sessionID: string) {
  const messages = await engineJSON<EngineMessage[]>(`/session/${sessionID}/message`)
  return messages.flatMap((message) => message.parts).filter((part): part is ToolPart => part.type === "tool")
}

/** The tool results the engine sent the model in one request: the text of its tool messages, in order. */
export function toolResults(hit: Hit) {
  return messagesOf(hit.body)
    .filter((message) => message.role === "tool")
    .map((message) => textOf(message))
}

/** The names of the tools a request offered the model. */
export function offeredTools(hit: Hit) {
  const tools = Array.isArray(hit.body.tools) ? hit.body.tools : []
  return tools.map((tool: { function?: { name?: string } }) => tool.function?.name ?? "")
}

/** Writes files into a project, creating their folders. */
export async function writeFiles(project: string, files: Record<string, string>) {
  await Promise.all(
    Object.entries(files).map(async ([name, content]) => {
      const file = path.join(project, name)
      await mkdir(path.dirname(file), { recursive: true })
      await writeFile(file, content)
    }),
  )
}

/**
 * Answers the repository trust dialog whenever the app shows it over a project with settings of its own: it covers the
 * page, so the next step that needs the page answers it first. `answered()` waits until it was shown and answered once.
 */
export async function answerTrustWhenAsked(page: Page, answer: "trust" | "not now") {
  const dialog = page.getByRole("dialog", { name: "Trust this repository?" })
  const seen = { count: 0 }
  await page.addLocatorHandler(dialog, async () => {
    await dialog
      .getByRole("button", { name: answer === "trust" ? "Trust this repository" : "Not now", exact: true })
      .click()
    seen.count += 1
  })
  return {
    async answered() {
      await expect.poll(async () => seen.count > 0 || (await dialog.isVisible())).toBe(true)
      await expect(composer(page)).toBeVisible()
      expect(seen.count).toBe(1)
    },
  }
}

export type Pty = {
  id: string
  title: string
  status: string
  pid?: number
  command?: string
  exitCode?: number
  owner?: { kind: string; sessionID?: string }
}

/** The terminals the engine runs in a folder. */
export function ptys(directory: string) {
  return engineJSON<Pty[]>("/pty", directory)
}

/** Ends a terminal through the engine, as closing its tab does; a terminal already gone is fine. */
export async function removePty(directory: string, id: string) {
  const url = new URL(`/pty/${id}`, harness().engine)
  url.searchParams.set("directory", directory)
  await fetch(url, { method: "DELETE" })
}

/** Whether a process still runs: signal 0 checks without sending anything. */
export function alive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** The processes whose command line holds `text`, from ps, so a spec can see a command it started is gone. */
export function processesWith(text: string) {
  const out = spawnSync("ps", ["-A", "-ww", "-o", "pid=", "-o", "args="], { encoding: "utf8" }).stdout
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.includes(text) && !line.includes("ps -A"))
}

/**
 * Everything the engine sent the page's terminals over their WebSockets, as text: what the terminal draws on its
 * canvas, which the DOM does not hold. Follow it before the terminal connects.
 */
export function terminalOutput(page: Page) {
  const received = { text: "" }
  page.on("websocket", (socket) => {
    if (!socket.url().includes("/pty/")) return
    socket.on("framereceived", (frame) => {
      if (typeof frame.payload === "string") received.text += frame.payload
    })
  })
  return received
}

/** A page served on loopback, for webfetch: each request it gets is recorded. */
export async function loopbackSite(pages: Record<string, { type: string; body: string }>) {
  const requests: string[] = []
  const server = http.createServer((request, response) => {
    requests.push(request.url ?? "")
    const page = pages[request.url ?? ""]
    if (!page) return void response.writeHead(404, { "content-type": "text/plain" }).end("not found")
    response.writeHead(200, { "content-type": page.type }).end(page.body)
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as { port: number }).port
  return {
    origin: `http://127.0.0.1:${port}`,
    requests,
    // The engine's client may keep its connection open; close ends it so the server stops at once.
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

/** A unique word, so a reply matches only its own prompt. */
export function token(name: string) {
  return `${name}-${Date.now().toString(36)}`
}

/**
 * The new design's card of a turn's changed files: each file with the lines added and removed. It stands for the cards
 * today's transcript has for every single edit, write and patch.
 */
export async function expectEditedFiles(page: Page, files: Record<string, string>) {
  const card = transcript(page).locator('[data-component="vxs-edited-card"]')
  await expect(card).toHaveCount(1)
  await expect(card.locator('[data-slot="vxs-edited-row"]')).toHaveCount(Object.keys(files).length)
  for (const [file, lines] of Object.entries(files)) {
    const row = card.locator('[data-slot="vxs-edited-row"]').filter({ has: page.getByTitle(file, { exact: true }) })
    await expect(row.locator('[data-slot="vxs-edited-counts"]')).toHaveText(lines)
  }
}
