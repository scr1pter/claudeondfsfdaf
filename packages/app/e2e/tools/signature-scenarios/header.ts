// Header data the Chat board draws on top of base.ts (U10, FRAME 4-5): the branch "scope-evidence", six changed files,
// a Codium session (the usage chip reads "Codium", the context ring 38%), four Live items (one needs you, three
// running) and, while the session runs, one running background task (the Tasks badge "1").
//
// The board's Live list has a Vectorscope review and a Cloud computer run; the app's header counts sessions, so those
// two are root sessions here with the board's titles.

import type { Route } from "@playwright/test"
import base, { minutes, projects, WARN_ID, type ScenarioOptions } from "./base"

export const BRANCH = "scope-evidence"
const TASK_ID = "ses_warn_task"
const extra = [
  { id: "ses_scope_review", title: "Vectorscope review · PR #2184", ago: 1 },
  { id: "ses_cloud_repro", title: "Reproduce Windows packaging limit", ago: 4 },
]
const files = [
  "packages/app/src/features/pull-requests/ai-review.ts",
  "packages/app/src/features/pull-requests/pull-requests.tsx",
  "packages/app/src/features/pull-requests/evidence.ts",
  "packages/app/src/features/pull-requests/evidence.test.ts",
  "packages/app/src/features/pull-requests/review-card.tsx",
  "packages/app/src/features/pull-requests/review-card.css",
]

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })

export default function scenario(options: ScenarioOptions = {}) {
  const scenario = base(options)
  const busy = options.status === "busy"
  const owner = projects.find((item) => item.id === "proj_codium")!
  const mock = scenario.mock
  const zero = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }

  const sessions = mock.sessions.map((item) =>
    item.id === WARN_ID
      ? { ...item, codiumSteps: 3, tokensOwnOnly: true, tokens: zero, subagentTokensOwnOnly: true, subagentTokens: zero }
      : item,
  )
  for (const item of extra)
    sessions.push({
      id: item.id,
      slug: item.id.replace("ses_", ""),
      projectID: owner.id,
      directory: owner.directory,
      title: item.title,
      version: "dev",
      time: { created: minutes(item.ago + 30), updated: minutes(item.ago) },
    })
  if (busy)
    sessions.push({
      id: TASK_ID,
      slug: "warn-task",
      projectID: "proj_vector",
      directory: scenario.directory,
      title: "Check the evidence timestamps (@explore subagent)",
      version: "dev",
      parentID: WARN_ID,
      time: { created: minutes(3), updated: minutes(1) },
    })

  const status = { ...(mock.sessionStatus as Record<string, unknown>) }
  for (const item of extra) status[item.id] = { type: "busy" }
  if (busy) status[TASK_ID] = { type: "busy" }

  const pageMessages = mock.pageMessages
  return {
    ...scenario,
    mock: {
      ...mock,
      sessions,
      sessionStatus: status,
      capabilities: { backgroundSubagents: true },
      // The last assistant message holds 76k of the model's 200k context: the ring reads 38%.
      pageMessages: (id: string, limit: number, before?: string) => {
        const page = pageMessages(id, limit, before)
        return {
          ...page,
          items: page.items.map((item) => {
            const message = item as { info?: { role?: string; tokens?: unknown } }
            if (message.info?.role !== "assistant") return item
            return { ...message, info: { ...message.info, tokens: { ...zero, input: 76_000 } } }
          }),
        }
      },
      taskList: ({ sessionID }: { sessionID: string }) =>
        busy && sessionID === WARN_ID
          ? {
              truncated: false,
              tasks: [
                {
                  sessionID: TASK_ID,
                  parentSessionID: WARN_ID,
                  source: "subagent",
                  agent: "explore",
                  title: "Check the evidence timestamps",
                  status: "running",
                  startedAt: minutes(3),
                  elapsedMs: 180_000,
                  ownedPaths: [],
                  dependsOn: [],
                  resultAvailable: false,
                  attempt: 1,
                  background: true,
                  controls: { inspect: true, message: true, stop: true },
                },
              ],
            }
          : { tasks: [], truncated: false },
    },
    setup: async (page: Parameters<NonNullable<typeof scenario.setup>>[0], baseURL: string) => {
      await scenario.setup?.(page, baseURL)
      const data = (route: Route) =>
        route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())
      // base.ts answers the session list from its own rows; answer it from this scenario's (Codium fields, extra
      // Live sessions, the running task).
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(route, directory ? sessions.filter((row) => row.directory === directory) : sessions)
      })
      await page.route(/\/session\/[^/?]+(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const id = new URL(route.request().url()).pathname.split("/").pop()
        const row = sessions.find((item) => item.id === id)
        return row ? json(route, row) : route.fallback()
      })
      await page.route(/\/vcs(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        return json(route, { branch: BRANCH, default_branch: "main" })
      })
      await page.route(new RegExp(`/session/${WARN_ID}/diff(?:\\?|$)`), (route) => {
        if (!data(route)) return route.fallback()
        return json(
          route,
          files.map((file, index) => ({ file, additions: 20 + index, deletions: index, status: "modified" })),
        )
      })
    },
  }
}
