// The data behind the More board's dialogs and its Help drawer (U36), on top of the sidebar's: the account's free-model
// acceptance, the release notes a new version reads, a third agent at work, and the desktop app's own way of sending a
// report. It wraps what sidebar.ts builds; nothing here reaches a network.

import type { Page, Route } from "@playwright/test"
import type { Scenario, ScenarioOptions } from "./base"
import sidebarScenario from "./sidebar"

type Options = ScenarioOptions & {
  /** The window was last opened by an older version, so the release notes show. */
  notes?: boolean
  /** Agents at work, which the restart into an update would stop. The sample has two. */
  agents?: 3
  /** `window.api.reportBug` as the desktop app has it: it answers that the report arrived, and sends nothing. */
  desktopReport?: boolean
}

/** The notes the board draws, without the retired page its second one names. */
export const NOTES = [
  {
    title: "A calmer window",
    description:
      "One sidebar for every repository and host, smaller header buttons, and panels beside the chat for changes, the browser, plans and artifacts.",
  },
  {
    title: "Less-used tools live under More",
    description: "Agent Dashboard, coordinated runs, MCP and plugins now open from More in the sidebar.",
  },
  {
    title: "Codium as a share of your month",
    description: "The ring under the message box shows how much of this month’s Codium is left.",
  },
]

const HEADERS = { "access-control-allow-origin": "*" }
const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: "application/json", headers: HEADERS, body: JSON.stringify(body) })

/** Answers the changelog the app reads from the website with these notes, for whatever version this build has. */
export async function routeNotes(
  page: Page,
  notes: readonly Record<string, unknown>[] = NOTES,
  ready?: () => Promise<unknown>,
) {
  await page.route("https://vectordev.ai/changelog.json", async (route) => {
    await ready?.()
    await json(route, { releases: [{ tag: "v1000.0.0", highlights: [{ source: "Desktop", items: notes }] }] })
  })
}

export default function scenario(options: Options = {}): Scenario {
  const inner = sidebarScenario(options)
  const status = inner.mock.sessionStatus as Record<string, unknown>
  return {
    ...inner,
    mock: {
      ...inner.mock,
      // A session of another window: counted, and not one of the tree's rows.
      sessionStatus: { ...status, ...(options.agents === 3 ? { ses_elsewhere: { type: "busy" } } : {}) },
    },
    storage: { ...inner.storage, ...(options.notes ? { "highlights.v1": JSON.stringify({ version: "0.0.1" }) } : {}) },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      // The board's states open the More menu first and close it with Escape; the notes wait for that.
      if (options.notes) {
        await page.addInitScript(() => {
          window.addEventListener(
            "keydown",
            (event) => {
              if (event.key === "Escape") document.documentElement.dataset.notesDue = ""
            },
            true,
          )
        })
        await routeNotes(page, NOTES, () => page.waitForSelector("html[data-notes-due]"))
      }
      if (options.desktopReport)
        await page.addInitScript(() => {
          Object.assign(window, { api: { reportBug: async () => ({ delivered: true, tracked: true }) } })
        })
      // An engine from before zero data retention has no such route, as its missing flags say.
      await page.route(/\/zdr(?:\?|$)/, (route) =>
        ["fetch", "xhr"].includes(route.request().resourceType())
          ? route.fulfill({ status: 404, headers: HEADERS, json: { error: "Not found" } })
          : route.fallback(),
      )
      await page.route(/\/provider\/free-models\/consent(?:\?|$)/, (route) => {
        if (!["fetch", "xhr"].includes(route.request().resourceType())) return route.fallback()
        return json(route, { training: route.request().method() === "GET" })
      })
    },
  }
}
