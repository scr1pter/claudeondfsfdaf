// The Commands board's session on top of the tree's data (U43A): "Put the Codium bugs in a note" in the vector project
// with its first prompt and answer (Commands.dc.html, "Conversation"), the commands the engine lists, and saved
// workflows. sidebar.ts and simulator.ts stay as they are: this file takes the simulator session's place in them.

import type { Page, Route } from "@playwright/test"
import { installFakeComputer } from "../../utils/fake-computer"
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
  /** Hands on this computer, not set up unless the script says so. Left out, the app is a web build without it. */
  hands?: Parameters<typeof installFakeComputer>[1]
  /** The engine's own answer for Hands. */
  engineHands?: { available: boolean; reason?: string; protocol?: number }
  /** A plan with the cloud computer. `refuse` answers Start with a refusal. */
  cloud?: { refuse?: boolean }
  /** The engine's answer for zero data retention, read again on each request; undefined is a read that failed. Left out, the engine has none. */
  zeroDataRetention?: () => object | undefined | Promise<object | undefined>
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

export type HostedCall = { kind: string; prompt?: string }

/**
 * The cloud computer of a desktop build, answered here. A web build has no `platform.hosted`, so the page's own entry
 * module is served with the fake in its platform object; nothing in the app knows about it.
 */
async function installHosted(page: Page, options: { refuse?: boolean }) {
  await page.addInitScript((refuse) => {
    const calls: { kind: string; prompt?: string }[] = []
    const now = Date.now()
    const answers: Record<string, unknown> = {
      status: {
        available: true,
        access: "start",
        plan: { computers: 1, hours: 20, jobMinutes: 240, diskDays: 7, sizes: ["standard"], browser: true },
        hours: { used: 0.25 },
        sessions: [],
      },
      start: {
        session: {
          id: `hs_${"a".repeat(26)}`,
          state: "starting",
          computer: 1,
          size: "standard",
          source: "desktop",
          title: "Job",
          createdAt: now,
          deadline: now + 3_600_000,
        },
      },
    }
    Object.assign(window, {
      __hostedCalls: calls,
      __hostedPlatform: {
        hosted: {
          request: async (input: { kind: string; prompt?: string }) => {
            calls.push(input)
            if (input.kind === "start" && refuse) return { ok: false, status: 409, message: "Not now." }
            return { ok: true, body: answers[input.kind] ?? {} }
          },
        },
        vectorAccount: {
          status: async () => ({ authenticated: false }),
          onChange: () => () => {},
          codium: async () => ({
            signedIn: true,
            listed: ["computer"],
            // What every board's ring shows.
            plan: { left: 0.64, renewsAt: Date.parse("2027-12-01T12:00:00.000Z") },
            entitlements: { hosted: { computers: 1, hours: 20, jobMin: 240, diskDays: 7, sizes: ["standard"] } },
          }),
        },
      },
    })
  }, options.refuse === true)
  await page.route(/\/src\/entry\.tsx(?:\?|$)/, async (route) => {
    // The dev server closes a connection it did not use for five seconds. One used again in that moment breaks: ask again.
    const response = await route.fetch({ maxRetries: 3 })
    const body = (await response.text()).replace(/const platform(?:: Platform)? = \{/, "$& ...window.__hostedPlatform,")
    if (!body.includes("__hostedPlatform")) throw new Error("entry.tsx no longer declares its platform object")
    return route.fulfill({ response, body })
  })
}

export const hostedCalls = (page: Page) =>
  page.evaluate(() => (window as Window & { __hostedCalls?: HostedCall[] }).__hostedCalls ?? [])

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
      capabilities: {
        workflows: true,
        ...(options.zeroDataRetention ? { zeroDataRetention: true } : {}),
        ...(options.engineHands ? { computer: options.engineHands } : {}),
      },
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
      if (options.hands) await installFakeComputer(page, options.hands)
      if (options.cloud) await installHosted(page, options.cloud)
      const retention = options.zeroDataRetention
      if (retention) await page.route(/\/zdr(?:\?|$)/, async (route) => {
        const answer = await retention()
        return answer ? json(route, answer) : route.abort()
      })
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
