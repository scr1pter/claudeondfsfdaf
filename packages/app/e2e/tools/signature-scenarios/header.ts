// The header data the Chat board draws on top of the base sample (U10): the checkout's branch, six changed files, a
// Codium session (the usage pill reads "Codium", the context ring 38%), one background task while the agent works,
// and the board's four Live items. base.ts stays as it is; this file wraps it.

import type { Route } from "@playwright/test"
import baseScenario, { minutes, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"

export const BRANCH = "scope-evidence"
/** The provider id the app treats as Codium (Billing.isCodium). */
const CODIUM = "vector-plan"
const CHANGED = [
  "packages/app/src/vectorscope/ai-review.ts",
  "packages/app/src/vectorscope/pull-requests.tsx",
  "packages/app/src/vectorscope/evidence.ts",
  "packages/app/src/vectorscope/evidence.test.ts",
  "packages/app/src/i18n/en.ts",
  "packages/core/src/vectorscope/finding.ts",
]
/** The board's Live items that are not sessions of the sample (a Vectorscope review, a cloud run): shown as sessions. */
const LIVE_EXTRA = [
  // The board's row reads "Vectorscope review · PR #2184". The stores drop every session with that title (a review's
  // own sessions are internal), and the Live source that knows reviews is the sidebar's (data/live-items.ts), so the
  // header's stand-in is given an ordinary session to count as the fourth item. Session ids sort by when a session
  // was made, and the lists keep that order: these two come after the sample's ses_recheck, as on the board.
  { id: "ses_review_scope", title: "Review PR #2184 with Vectorscope", ago: 1 },
  { id: "ses_run_cloud", title: "Reproduce Windows packaging limit", ago: 4 },
]

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

/** Adds the header data to a scenario built by base.ts (or by a file that wraps it). */
export function withHeader(scenario: Scenario, options: ScenarioOptions = {}): Scenario {
  const open = projects[0]!
  const busy = options.status === "busy"
  const provider = scenario.mock.provider as {
    all: { id: string; models: Record<string, Record<string, unknown>> }[]
    connected: string[]
    default: Record<string, string>
  }
  const extra = LIVE_EXTRA.map((item) => ({
    id: item.id,
    slug: item.id.replace("ses_", ""),
    projectID: open.id,
    directory: open.directory,
    title: item.title,
    version: "dev",
    time: { created: minutes(item.ago + 30), updated: minutes(item.ago) },
  }))
  const sessions = [
    ...scenario.mock.sessions.map((row) =>
      row.id === WARN_ID
        ? {
            ...row,
            codiumSteps: 1,
            unpricedSteps: 1,
            tokensOwnOnly: true,
            subagentTokensOwnOnly: true,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          }
        : row,
    ),
    ...extra,
  ]
  const messages = scenario.mock.pageMessages
  const diff = CHANGED.map((file) => ({ file, patch: "", additions: 53, deletions: 5, status: "modified" }))
  return {
    ...scenario,
    mock: {
      ...scenario.mock,
      provider: {
        all: provider.all.map((item) => ({
          ...item,
          id: CODIUM,
          models: Object.fromEntries(
            Object.entries(item.models).map(([id, model]) => [id, { ...model, providerID: CODIUM }]),
          ),
        })),
        connected: [CODIUM],
        default: { [CODIUM]: "codium-auto" },
      },
      sessions,
      sessionStatus: {
        ...(scenario.mock.sessionStatus as Record<string, unknown>),
        ...Object.fromEntries(extra.map((item) => [item.id, { type: "busy" }])),
      },
      // 76,000 of the model's 200,000 tokens: the ring reads 38%.
      pageMessages: (id, limit, before) => {
        const page = messages(id, limit, before) as { items: { info: Record<string, unknown>; parts: unknown[] }[] }
        return {
          ...page,
          items: page.items.map((item) => ({
            ...item,
            info: {
              ...item.info,
              ...(item.info.role === "assistant"
                ? {
                    providerID: CODIUM,
                    tokens: { input: 75_800, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
                  }
                : { model: { providerID: CODIUM, modelID: "codium-auto" } }),
            },
          })),
        }
      },
      // The engine announces a session's changed files as it edits; the header counts them (Changes 6). The stream
      // is answered whole and reopened, so the announcement also lands after the app has loaded its lists.
      eventRetry: 200,
      events: () => [
        {
          directory: open.directory,
          payload: { type: "session.diff", properties: { sessionID: WARN_ID, diff } },
        },
      ],
      // One snapshot task runs while the agent works (the Tasks badge reads 1).
      taskList: ({ sessionID }) => ({
        tasks:
          busy && sessionID === WARN_ID
            ? [
                {
                  id: "ses_snapshot",
                  sessionID: "ses_snapshot",
                  parentSessionID: WARN_ID,
                  source: "subagent",
                  agent: "general",
                  title: "Snapshot the review panel",
                  status: "running",
                  startedAt: minutes(1),
                  elapsedMs: 60_000,
                  ownedPaths: [],
                  dependsOn: [],
                  resultAvailable: false,
                  attempt: 1,
                  background: true,
                  controls: { inspect: true, message: true, stop: true },
                },
              ]
            : [],
        truncated: false,
      }),
    },
    setup: async (page, baseURL) => {
      await scenario.setup?.(page, baseURL)
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(route, directory ? sessions.filter((row) => row.directory === directory) : sessions)
      })
      await page.route(/\/vcs(?:\?|$)/, (route) =>
        data(route) ? json(route, { branch: BRANCH, default_branch: "main" }) : route.fallback(),
      )
      await page.route(/\/vcs\/branches(?:\?|$)/, (route) =>
        data(route)
          ? json(route, {
              branches: ["main", BRANCH, "codium", "hands"].map((name) => ({ name, current: name === BRANCH })),
            })
          : route.fallback(),
      )
      await page.route(new RegExp(`/session/${WARN_ID}/diff(?:\\?|$)`), (route) =>
        data(route) ? json(route, diff) : route.fallback(),
      )
    },
  }
}

export default function scenario(options: ScenarioOptions = {}): Scenario {
  return withHeader(baseScenario(options), options)
}
