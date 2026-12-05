import http from "node:http"
import type { Locator, Page } from "@playwright/test"
import { composer, expect, harness } from "../helpers"

// Steps the chat-core specs share: reading the engine's own state behind what the page shows, and the composer's
// slash commands as a user types them.

/** The session the page has open, from its URL: /<dir>/session/<id>. */
export async function openSessionID(page: Page) {
  await expect(page).toHaveURL(/\/session\/ses_[^/?#]+/)
  return new URL(page.url()).pathname.match(/\/session\/(ses_[^/?#]+)/)![1]
}

/** GET from the engine, parsed. A session's routes find its folder themselves. */
export async function engine<T = unknown>(route: string): Promise<{ status: number; body: T }> {
  const response = await fetch(`${harness().engine}${route}`)
  const text = await response.text()
  return { status: response.status, body: (text ? JSON.parse(text) : undefined) as T }
}

export type EngineMessage = {
  info: {
    id: string
    role: "user" | "assistant"
    sessionID: string
    parentID?: string
    summary?: boolean
    mode?: string
    finish?: string
    error?: { name?: string; data?: { message?: string } }
  }
  parts: {
    type: string
    text?: string
    synthetic?: boolean
    ignored?: boolean
    tool?: string
    state?: { status?: string; input?: unknown }
  }[]
}

export type EngineSession = {
  id: string
  title: string
  directory: string
  parentID?: string
  revert?: { messageID: string }
  time: { created: number; updated: number; archived?: number }
}

export async function sessionInfo(id: string) {
  const response = await engine<EngineSession>(`/session/${id}`)
  expect(response.status, `GET /session/${id}`).toBe(200)
  return response.body
}

export async function sessionMessages(id: string) {
  const response = await engine<EngineMessage[]>(`/session/${id}/message`)
  expect(response.status, `GET /session/${id}/message`).toBe(200)
  return response.body
}

/** The text a message's own (not synthetic) text parts hold. */
export function messageText(message: EngineMessage) {
  return message.parts
    .filter((part) => part.type === "text" && !part.synthetic && !part.ignored)
    .map((part) => part.text ?? "")
    .join("\n")
}

/** The sessions the engine reports busy in `directory`. */
export async function busySessions(directory: string) {
  const response = await engine<Record<string, unknown>>(
    `/session/status?directory=${encodeURIComponent(directory)}`,
  )
  return Object.keys(response.body ?? {})
}

/** The scripted model server's own counters: replies still streaming, requests so far, queued replies left. */
export async function modelState(): Promise<{ open: number; hits: number; pending: number }> {
  return (await fetch(`${harness().model}/control/state`)).json()
}

/** The composer's submit button, which reads Stop while a turn runs and the composer is empty. */
export function submitButton(page: Page) {
  return page.locator('[data-action="prompt-submit"]').filter({ visible: true }).first()
}

/**
 * Runs one of the composer's built-in slash commands the way a user does: clear the composer (a command only opens the
 * popover at the start of an empty prompt), type `/name`, then pick it in the popover.
 */
export async function slash(page: Page, name: string) {
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await expect(composer(page)).toHaveText("")
  await page.keyboard.type(`/${name}`)
  // An item reads "/compact" then its description, so it is found by its exact command label.
  const item = page.locator("[data-slash-id]").filter({ has: page.getByText(`/${name}`, { exact: true }) })
  await expect(item).toHaveCount(1)
  await item.click()
}

/**
 * Picks `option` in the Settings select row whose title is exactly `row`, as a user does: click the row's list button,
 * then the option.
 */
export async function chooseSetting(settings: Locator, row: string, option: string) {
  const trigger = settings
    .locator(".settings-v2-row-modern")
    .filter({ has: settings.page().locator(".settings-v2-row-title").getByText(row, { exact: true }) })
    .locator('[data-component="select-v2"]')
  await trigger.click()
  const item = settings.page().getByRole("option", { name: option, exact: true })
  await expect(item, `the "${row}" list offers "${option}"`).toBeVisible()
  await item.click()
  await expect(trigger).toContainText(option)
}

/**
 * A loopback stand-in for a provider that reports real token counts: it passes every request to the scripted model
 * server, so the model fixture still records and answers it, and rewrites the usage in the reply's last chunk to
 * `tokens(lastUserText)`. The scripted server always reports 20 tokens, which never fills or empties a context.
 */
export async function usageProxy(tokens: (prompt: string) => number) {
  const target = new URL(harness().model)
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => {
      const body = Buffer.concat(chunks)
      const prompt = lastUser(body)
      const upstream = http.request(
        {
          host: target.hostname,
          port: target.port,
          path: request.url,
          method: request.method,
          headers: { ...request.headers, host: target.host },
        },
        (reply) => {
          response.writeHead(reply.statusCode ?? 500, reply.headers)
          reply.setEncoding("utf8")
          reply.on("data", (text: string) =>
            response.write(
              text.replace(/"usage":\{"prompt_tokens":\d+,"completion_tokens":\d+,"total_tokens":\d+\}/g, () => {
                const input = tokens(prompt)
                return `"usage":{"prompt_tokens":${input},"completion_tokens":8,"total_tokens":${input + 8}}`
              }),
            ),
          )
          reply.on("end", () => response.end())
        },
      )
      // A stopped run closes its request; the scripted server's stream ends with it.
      response.on("close", () => upstream.destroy())
      upstream.on("error", () => response.destroy())
      upstream.end(body)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as { port: number }).port
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

function lastUser(body: Buffer) {
  const parsed = (() => {
    try {
      return JSON.parse(body.toString()) as { messages?: { role: string; content: unknown }[] }
    } catch {
      return {}
    }
  })()
  const message = (parsed.messages ?? []).findLast((item) => item.role === "user")
  if (!message) return ""
  if (typeof message.content === "string") return message.content
  if (!Array.isArray(message.content)) return ""
  return message.content.map((part: { text?: unknown }) => (typeof part.text === "string" ? part.text : "")).join("\n")
}
