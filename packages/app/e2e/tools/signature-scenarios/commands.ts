// The Commands board's session on top of the tree's data (U43A): "Put the Codium bugs in a note" in the vector project
// with its first prompt and answer (Commands.dc.html, "Conversation"), the commands the engine lists, and saved
// workflows. sidebar.ts and simulator.ts stay as they are: this file takes the simulator session's place in them.

import type { Route } from "@playwright/test"
import type { Scenario, ScenarioOptions } from "./base"
import sidebarScenario from "./sidebar"
import { SIM_ID } from "./simulator"

export const COMMANDS_TITLE = "Put the Codium bugs in a note"

/** What the engine lists before the user's own commands (packages/engine/src/command/index.ts). */
export const ENGINE_COMMANDS: EngineCommand[] = [
  { name: "init", description: "guided AGENTS.md setup", source: "command" },
  {
    name: "review",
    description: "review changes [commit|branch|pr], defaults to uncommitted",
    source: "command",
  },
  {
    name: "vectorscope",
    description: "review changes with VectorScope [uncommitted|staged|branch <base>], defaults to uncommitted",
    source: "command",
  },
]

type EngineCommand = { name: string; description?: string; source?: "command" | "mcp" | "skill" }
type Options = ScenarioOptions & {
  /** The user's own commands, after the engine's. */
  yours?: EngineCommand[]
}

const PROMPT = "Put the five Codium bugs from today’s review into a new note called “Codium bugs” in Notes."
const ANSWER = "I can’t use your apps yet. Type /computer and I’ll do it in Notes, or I can write the list here."

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

export default function scenario(options: Options = {}): Scenario {
  const inner = sidebarScenario({ ...options, panels: true, open: "sim" })
  const rename = <T extends { id: string }>(row: T) => (row.id === SIM_ID ? { ...row, title: COMMANDS_TITLE } : row)
  const sessions = inner.mock.sessions.map(rename)
  const messages = inner.mock.pageMessages
  type Item = { info: { role?: string }; parts: { type: string; text?: string }[] }
  return {
    ...inner,
    mock: {
      ...inner.mock,
      sessions,
      capabilities: { workflows: true },
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: Item[] }
        if (id !== SIM_ID) return page
        return {
          ...page,
          items: page.items.map((item) => ({
            ...item,
            parts: item.parts.map((part) => ({ ...part, text: item.info.role === "user" ? PROMPT : ANSWER })),
          })),
        }
      },
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.route(/\/command(?:\?|$)/, (route) =>
        data(route) ? json(route, [...ENGINE_COMMANDS, ...(options.yours ?? [])]) : route.fallback(),
      )
      // sidebar.ts answers the list itself, with the simulator session's title.
      const roots = sessions.filter((row) => !(row as { parentID?: string }).parentID)
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(
          route,
          directory ? roots.filter((row) => (row as { directory?: string }).directory === directory) : roots,
        )
      })
    },
  }
}

