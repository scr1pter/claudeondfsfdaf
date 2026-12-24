// The agents of the AgentDashboard board (U25A): the desktop's workspace records and the messages of one group, given to
// the page as a stand-in for the desktop bridge, on top of the sidebar's sessions. The cloud computer's session has no
// feed in a web build and comes from the sample storage (signature-states/AgentDashboard.ts).

import type { Route } from "@playwright/test"
import { ExternalAgent } from "@vectordevai/schema/external-agent"
import { minutes, projects, type Scenario } from "./base"
import sidebarScenario from "./sidebar"

export type AgentDashboardOptions = {
  /** No agent at all: the board's `view=empty`. */
  empty?: boolean
  /** Two agents changed menu.tsx. Default true. */
  conflict?: boolean
  /** The group wrote three messages. Default true. */
  messages?: boolean
  /** The engine offers Vectorscope reviews, and one waits for an answer (`ask`) or none was started (`start`). */
  review?: "ask" | "start"
}

const directory = projects[0]!.directory
const BASE = "a".repeat(40)
export const GROUP = "team_menu"
export const REVIEWED = "pw_warn"
const isolated = (id: string) => `${directory}-agents/${id}`

/** A Git diff with this many added and removed lines. */
const diff = (file: string, add: number, del: number) =>
  [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${del} +1,${add} @@`,
    ...Array.from({ length: del }, (_, index) => `-old ${index}`),
    ...Array.from({ length: add }, (_, index) => `+new ${index}`),
  ].join("\n")

const files = (folder: string, count: number) =>
  Array.from({ length: count }, (_, index) => `packages/app/src/${folder}/part-${index}.ts`)

const MENU = "packages/app/src/components/menu.tsx"

type Extra = { id: string; title: string; name?: string; ago: number; age: number; files?: string[] } & Record<
  string,
  unknown
>

function record({ id, title, name, ago, age, files = [], ...rest }: Extra) {
  return {
    id,
    revision: 1,
    name: name ?? title,
    taskPrompt: title,
    runtime: "vector",
    provider: "vector-plan",
    model: "Codium Auto",
    billing: "codium",
    sourcePath: directory,
    isolatedPath: isolated(id),
    isolation: "git-worktree",
    status: "complete",
    progress: 100,
    lastAction: "",
    createdAt: new Date(minutes(age)).toISOString(),
    lastActivityAt: new Date(minutes(ago)).toISOString(),
    changedFilesCount: files.length,
    changedFiles: files,
    riskLevel: "low",
    estimatedCost: "",
    finalSummary: "",
    mergeState: "none",
    logs: [],
    terminalOutput: [],
    browserResults: [],
    diff: "",
    ...rest,
  }
}

export function agentRecords(options: AgentDashboardOptions = {}) {
  if (options.empty) return []
  const conflict = options.conflict !== false
  const review = files("review", 15)
  return [
    record({
      id: "pw_swarm2",
      title: "",
      name: "Swarm worker 2",
      status: "editing",
      lastAction: "Editing menu.tsx",
      progress: 45,
      ago: 2,
      age: 9,
      swarmRole: "worker",
      teamId: GROUP,
      files: conflict ? [MENU, "packages/app/src/components/menu.css"] : [MENU],
      diff: diff(MENU, 142, 18),
    }),
    record({
      id: "pw_recheck",
      title: "Recheck keyboard focus across menu reads",
      status: "planning",
      lastAction: "Reading popover.tsx",
      progress: 60,
      ago: 1,
      age: 12,
      swarmRole: "worker",
      teamId: GROUP,
      files: conflict ? [MENU, ...files("focus", 3)] : files("focus", 4),
    }),
    record({
      id: "pw_p8",
      title: "Fix Codium P8 CI",
      status: "needs review",
      lastAction: "Wants to run pnpm install --frozen-lockfile",
      ago: 1,
      age: 2,
    }),
    record({
      id: "pw_packaging",
      title: "Give the packaging dry-run a Windows-sized limit",
      status: "failed",
      lastAction: "Checks failed · 3",
      ago: 3,
      age: 120,
    }),
    record({
      id: REVIEWED,
      title: "Warn on review model evidence",
      lastAction: "Ready to review",
      ago: 5,
      age: 65,
      files: review,
      diff: diff(review[0]!, 318, 32),
      pullRequestUrl: "https://github.com/example/vector/pull/2184",
      previewUrl: "http://localhost:4321",
      baseCommit: BASE,
    }),
    record({
      id: "pw_hands_review",
      title: "Review: Hands Windows fixes",
      lastAction: "1 finding",
      agent: "review",
      ago: 6,
      age: 18,
    }),
    record({
      id: "pw_installer",
      title: "Shorten Windows installer progress copy",
      runtime: ExternalAgent.chatIds[0],
      provider: "",
      model: "",
      billing: undefined,
      lastAction: "Done",
      ago: 7,
      age: 187,
      files: files("installer", 3),
    }),
  ]
}

const message = (id: string, from: [string, string], to: string, ago: number, text: string) => ({
  id,
  fromWorkspaceId: from[0],
  fromName: from[1],
  toWorkspaceId: to,
  text,
  createdAt: new Date(minutes(ago)).toISOString(),
})

const messages = [
  message(
    "m1",
    ["pw_swarm2", "Swarm worker 2"],
    "pw_recheck",
    8,
    "I’m changing the tab order in menu.tsx; leave lines 40-90 to me.",
  ),
  message(
    "m2",
    ["pw_recheck", "Recheck keyboard focus"],
    "pw_swarm2",
    7,
    "Understood, I’ll only read popover.tsx until you’re done.",
  ),
  message(
    "m3",
    ["pw_coordinator", "Coordinator"],
    "pw_swarm2",
    6,
    "Add a test for the new order before you hand back.",
  ),
]

export const RUN = {
  id: "cr_fixture",
  request: {
    id: "cr_fixture",
    to: "vectorscope",
    action: "review",
    requester: { kind: "user" },
    requestID: "message-fixture",
    directory: isolated(REVIEWED),
    target: { kind: "branch", base: BASE },
    background: true,
  },
  status: "running",
  time: { created: 1, started: 2 },
}

export const ASK = {
  id: "per_agent_review",
  sessionID: "ses_private_directory_anchor",
  permission: "connect_model",
  patterns: ["vector/codium-auto"],
  always: [],
  metadata: {
    directoryReview: true,
    directory: isolated(REVIEWED),
    runID: RUN.id,
    description: "Reviews send the diff to Vector Codium.",
  },
}

export const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: "application/json",
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": route.request().headers()["access-control-request-headers"] ?? "*",
    },
    body: JSON.stringify(body),
  })

export default function scenario(options: AgentDashboardOptions = {}): Scenario {
  const base = sidebarScenario({ header: true })
  const asks = base.mock.permissions as unknown[]
  return {
    ...base,
    mock: {
      ...base.mock,
      ...(options.review
        ? {
            capabilities: { connections: true },
            permissions: options.review === "ask" ? [...asks, ASK] : asks,
          }
        : {}),
    },
    setup: async (page, baseURL) => {
      await base.setup?.(page, baseURL)
      if (options.review)
        await page.route(/\/experimental\/connect(?:\/.*)?(?:\?|$)/, (route) => {
          if (options.review === "start") return json(route, [])
          return json(route, new URL(route.request().url()).pathname.endsWith("/runs") ? [RUN] : RUN)
        })
      await page.addInitScript(
        ({ records, groups, directory, parent }) => {
          // A test reads the calls, changes the records and has the next removal refused through this.
          const fake = {
            records,
            calls: [] as { method: string; id: string }[],
            refuse: "",
            // What it asks about files that would go: only a press that brings this back removes.
            ask: "",
            // Files an agent left changed that the desktop has not counted: it does so only when a workspace is read.
            work: {} as Record<string, string[]>,
            unreadable: "",
            hold: false,
          }
          Object.assign(window, { agentDashboard: fake })
          Object.defineProperty(window, "api", {
            configurable: true,
            value: {
              parallelWorkspaces: {
                // As the desktop (listParallelWorkspaces): a task that is named, also as undefined, leaves out all others.
                list: async (scope: { sourcePath?: string; parentSessionId?: string } = {}) =>
                  structuredClone(
                    fake.records.filter(
                      (item) =>
                        (!scope.sourcePath || item.sourcePath === scope.sourcePath) &&
                        (!("parentSessionId" in scope) || item.parentSessionId === scope.parentSessionId),
                    ),
                  ),
                // As the desktop: a refusal throws, and what is removed is gone from the next list.
                remove: async (id: string, shown?: { question: string }) => {
                  fake.calls.push({ method: "remove", id })
                  if (fake.refuse) throw new Error(fake.refuse)
                  if (fake.ask && shown?.question !== fake.ask) throw new Error(fake.ask)
                  fake.records = fake.records.filter((item) => item.id !== id)
                  return fake.records
                },
                refresh: async (id: string) => {
                  fake.calls.push({ method: "refresh", id })
                  while (fake.hold) await new Promise((resolve) => setTimeout(resolve, 50))
                  if (fake.unreadable) throw new Error(fake.unreadable)
                  const work = fake.work[id]
                  if (work) {
                    fake.records = fake.records.map((item) =>
                      item.id === id && item.changedFilesCount !== work.length
                        ? {
                            ...item,
                            revision: item.revision + 1,
                            changedFiles: work,
                            changedFilesCount: work.length,
                            status: "needs review",
                          }
                        : item,
                    )
                  }
                  const found = fake.records.find((item) => item.id === id)
                  if (!found) throw new Error("Parallel workspace was not found.")
                  return structuredClone(found)
                },
              },
              agentTeams: {
                list: async (scope?: { sourcePath?: string }) => (scope?.sourcePath === directory ? groups : []),
              },
            },
          })
        },
        {
          directory,
          parent: base.sessionID,
          records: agentRecords(options).map((item) => ({ ...item, parentSessionId: base.sessionID })),
          groups: options.empty
            ? []
            : [{ id: GROUP, name: "Menu keyboard pass", messages: options.messages === false ? [] : messages }],
        },
      )
    },
  }
}
