// The AgentDashboard board's installed agent (view=agent and view=opening, U25B), on top of the sidebar's data. The web
// build has no desktop, so `window.api.parallelWorkspaces` is a fake that holds one record and writes down what it is
// asked. No agent starts. The record is the desktop's shape (desktop/src/main/parallel-workspaces.ts); the runtime is
// the first one of the app's own catalog, so no product is named here.

import type { Page } from "@playwright/test"
import { chatIds } from "@vectordevai/schema/external-agent"
import { projects, type Scenario, type ScenarioOptions } from "./base"
import sidebar from "./sidebar"

type Turn = {
  id: string
  role: "user" | "agent"
  text: string
  at: string
  state: "running" | "done" | "failed" | "stopped"
  messages?: { id: string; text: string }[]
  activity?: { id: string; label: string; kind: "tool"; state: string }[]
  notices?: string[]
  cost?: string
}
type Check = {
  id: string
  label: string
  command: string
  args: string[]
  reason: string
  status: "passed" | "failed" | "skipped"
  exitCode?: number
  durationMs: number
  output: string
}

export type AgentSessionOptions = ScenarioOptions & {
  /** `missing`: the desktop has no such workspace, so opening it fails. `loading`: it has not answered yet. */
  workspace?: "ready" | "missing" | "loading"
  /** The engine can keep zero data retention, so the window asks it. */
  zeroDataRetention?: boolean
  /** What the engine's event stream sends; the window asks again every 500 ms. */
  events?: () => unknown[]
  /** Laid over the board's record. */
  record?: Partial<AgentWorkspace>
  /** Changes in the copy that the desktop finds when it next reads the workspace. */
  work?: Partial<AgentWorkspace>
}

export const WORKSPACE_ID = "ws_installer"
export const PARENT_ID = "ses_installer"
export const WORKTREE = "/home/dev/.vector/workspaces/installer-copy"
const repository = projects.find((item) => item.id === "proj_vector")!.directory
const at = (time: string) => `2026-12-09T${time}:00.000Z`
const route = `/parallel-workspaces/${WORKSPACE_ID}?${new URLSearchParams({ project: repository, parentSession: PARENT_ID })}`

const block = (path: string, added: number, removed: number) =>
  [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${removed + 1} +1,${added + 1} @@`,
    " // Progress copy",
    ...Array.from({ length: removed }, (_, index) => `-old line ${index + 1}`),
    ...Array.from({ length: added }, (_, index) => `+new line ${index + 1}`),
  ].join("\n")

const FILES = [
  { path: "packages/desktop/build/installer-copy.ts", added: 6, removed: 11 },
  { path: "packages/desktop/build/installer.nsh", added: 4, removed: 6 },
  { path: "packages/desktop/build/installer-copy.test.ts", added: 2, removed: 2 },
]
const PROMPT = "Shorten the Windows installer’s progress copy to one line per step."
const REPLY = "I’ll shorten each step’s copy and keep the step names."

// The parts of a workspace record the page reads. Importing the app's own type would pull the app into this check.
type AgentWorkspace = {
  openedPath?: string
  agentSessionId?: string
  id: string
  revision: number
  name: string
  taskPrompt: string
  runtime: string
  runtimeModel?: string
  provider: string
  model: string
  sourcePath: string
  parentSessionId?: string
  teamId?: string
  isolatedPath: string
  isolation: "git-worktree" | "copy"
  gitBranch?: string
  baseCommit?: string
  externalSessionId?: string
  status: string
  progress: number
  lastAction: string
  createdAt: string
  lastActivityAt: string
  changedFilesCount: number
  riskLevel: "low" | "medium" | "high"
  estimatedCost: string
  finalSummary: string
  mergeState: "none" | "merged" | "discarded"
  logs: string[]
  terminalOutput: string[]
  browserResults: string[]
  changedFiles: string[]
  diff: string
  turns?: Turn[]
  validationReport?: { hadChecks: boolean; passed: boolean; checks: Check[] }
  error?: string
  pullRequestUrl?: string
  refusedRuntimeModel?: { model: string; at: string }
  contextFiles?: string[]
  contextIndexedFiles?: number
  contextTokenEstimate?: number
}

export const boardRecord: AgentWorkspace = {
  id: WORKSPACE_ID,
  revision: 1,
  name: "Shorten Windows installer progress copy",
  taskPrompt: PROMPT,
  runtime: chatIds[0]!,
  provider: "external",
  model: "default",
  sourcePath: repository,
  parentSessionId: PARENT_ID,
  isolatedPath: WORKTREE,
  isolation: "git-worktree",
  gitBranch: "installer-copy",
  baseCommit: "1111111",
  externalSessionId: "conversation-1",
  status: "needs review",
  progress: 100,
  lastAction: "Checks passed",
  createdAt: at("07:48"),
  lastActivityAt: at("07:52"),
  changedFilesCount: FILES.length,
  riskLevel: "low",
  estimatedCost: "",
  finalSummary: REPLY,
  mergeState: "none",
  logs: ["Edited installer-copy.ts"],
  terminalOutput: ["$ bun test installer"],
  browserResults: [],
  changedFiles: FILES.map((file) => file.path),
  diff: FILES.map((file) => block(file.path, file.added, file.removed)).join("\n"),
  contextFiles: FILES.map((file) => file.path),
  contextIndexedFiles: 1840,
  contextTokenEstimate: 3200,
  turns: [
    { id: "turn-1", role: "user", text: PROMPT, at: at("07:48"), state: "done" },
    {
      id: "turn-2",
      role: "agent",
      text: REPLY,
      at: at("07:48"),
      state: "done",
      messages: [{ id: "message-1", text: REPLY }],
      activity: [],
    },
  ],
  validationReport: {
    hadChecks: true,
    passed: true,
    checks: [
      {
        id: "test",
        label: "Tests",
        command: "bun",
        args: ["test", "installer"],
        reason: "The package has a test script.",
        status: "passed",
        exitCode: 0,
        durationMs: 22_000,
        output: "14 pass · 0 fail · 22s",
      },
    ],
  },
}

/** The fake desktop bridge. A test reads and changes it as `window.agentSession`. */
async function bridge(page: Page, options: AgentSessionOptions) {
  await page.addInitScript(
    ({ record, state, work }) => {
      const fake = {
        record,
        calls: [] as { method: string; args: unknown[] }[],
        state,
        // What reading the workspace finds: the desktop computes the changed files and the diff only then.
        work,
        /** The desktop's refusal, by method. */
        refuse: {} as Record<string, string>,
      }
      const answer =
        (method: string, change?: (...args: string[]) => void) =>
        (...args: string[]) => {
          fake.calls.push({ method, args })
          if (fake.state === "loading") return new Promise(() => {})
          if (fake.state === "missing")
            return Promise.reject(
              new Error(
                `Error invoking remote method 'parallel-workspaces:${method}': Error: Parallel workspace was not found.`,
              ),
            )
          if (fake.refuse[method])
            return Promise.reject(
              new Error(`Error invoking remote method 'parallel-workspaces:${method}': Error: ${fake.refuse[method]}`),
            )
          change?.(...args)
          // The window takes a record only when its revision has moved on, as the desktop's does with every change.
          if (change) fake.record.revision += 1
          return Promise.resolve(structuredClone(fake.record))
        }
      const turn = (role: "user" | "agent", text: string, running: boolean) => ({
        id: `turn-${(fake.record.turns?.length ?? 0) + 1}`,
        role,
        text,
        at: new Date().toISOString(),
        state: running ? ("running" as const) : ("done" as const),
        messages: [],
        activity: [],
      })
      Object.assign(window, {
        agentSession: fake,
        api: {
          ...(window as { api?: object }).api,
          parallelWorkspaces: {
            // As the desktop: the workspaces of the task that is asked about, and no other's.
            list: async (scope?: { sourcePath?: string; parentSessionId?: string }) =>
              fake.state === "ready" &&
              // Also by the folder inside the repository that its task was opened in.
              scope?.sourcePath &&
              [fake.record.sourcePath, fake.record.openedPath].includes(scope.sourcePath) &&
              scope.parentSessionId === fake.record.parentSessionId
                ? [structuredClone(fake.record)]
                : [],
            refresh: (id: string) => {
              const found = fake.work
              if (!found || fake.state !== "ready" || fake.refuse.refresh) return answer("refresh")(id)
              fake.work = undefined
              return answer("refresh", () => {
                const working = fake.record.status === "editing"
                Object.assign(fake.record, found, working ? {} : { status: "needs review" })
              })(id)
            },
            followUp: answer("followUp", (_, text) => {
              fake.record.status = "editing"
              fake.record.turns = [...(fake.record.turns ?? []), turn("user", text!, false)]
              fake.record.turns = [...fake.record.turns, turn("agent", "", true)]
            }),
            repair: answer("repair", () => {
              fake.record.status = "editing"
            }),
            stop: answer("stop", () => {
              fake.record.status = "stopped"
              fake.record.turns = fake.record.turns?.map((item) =>
                item.state === "running" ? { ...item, state: "stopped" as const } : item,
              )
            }),
            setRuntimeModel: answer("setRuntimeModel", (_, model) => {
              fake.record.runtimeModel = model
            }),
            discard: answer("discard", () => {
              fake.record.status = "discarded"
              fake.record.mergeState = "discarded"
            }),
            merge: answer("merge", () => {
              fake.record.status = "merged"
              fake.record.mergeState = "merged"
            }),
            pullRequest: answer("pullRequest", () => {
              fake.record.pullRequestUrl = "https://github.com/example/vector/pull/7"
            }),
          },
        },
      })
    },
    { record: { ...boardRecord, ...options.record }, state: options.workspace ?? "ready", work: options.work },
  )
}

export default function scenario(options: AgentSessionOptions = {}): Scenario {
  const base = sidebar({})
  return {
    ...base,
    sessionID: PARENT_ID,
    mock: {
      ...base.mock,
      ...(options.zeroDataRetention ? { capabilities: { zeroDataRetention: true } } : {}),
      ...(options.events ? { events: options.events, eventRetry: 500 } : {}),
      fileContent: () => ({ type: "text", content: "// Progress copy\n" }),
      fileList: (path) =>
        path
          ? []
          : [{ name: "README.md", path: "README.md", absolute: `${WORKTREE}/README.md`, type: "file", ignored: false }],
    },
    paths: { ...base.paths, session: route },
    setup: async (page, baseURL) => {
      await base.setup?.(page, baseURL)
      // The files view asks for a list of problems in the open file.
      await page.route("**/lsp/**", (route) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: "[]",
        }),
      )
      await bridge(page, options)
    },
  }
}
