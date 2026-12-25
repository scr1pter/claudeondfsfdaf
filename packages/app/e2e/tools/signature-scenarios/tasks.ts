// The Tasks board's data (U19): the subagents, workflow, commands, interrupted and finished work of the open
// conversation, the Hands run another conversation holds, and that conversation's latest screenshot. The cloud
// computer and the review's named phases have no engine feed on the web build; the states seed them as the dev sample
// (`tasks` in src/signature/data/sample.ts, built by `tasksSample` below).

import baseScenario, { minutes, NOW, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import { agentWorkspaces, chatReviews, chatTurn, type Item } from "./conversation"
import { withHeader } from "./header"
import { routeReviews } from "./reviews"
import type { FakeComputerScript } from "../../../src/features/computer/fake-platform"

export const RECHECK_ID = "ses_recheck"
export const RECHECK_TITLE = "Recheck keyboard focus across menu reads"
export const SUB_ID = "ses_sub"
export const CLOUD_ID = "hs_aaaaaaaaaaaaaaaaaaaaaaaaaa"
const ASK_ID = "per_hands"
const APP = { key: "app:macos:dev.vector.app", name: "Vector Dev" }
const seconds = (count: number) => NOW - count * 1000

export type TasksOptions = ScenarioOptions & {
  hands?: "working" | "needs" | "paused" | "off"
  /** The folder Hands works in, when it is not the open conversation's. */
  handsFolder?: string
  empty?: boolean
  /** The sessions of the stopped helper and of the review's helpers are there, so their rows open them. */
  opens?: boolean
  /** The conversation is the board's: its files, and the review with one finding to act on. */
  finding?: boolean
  /** Engine flags, e.g. `{ workflows: true }`. */
  capabilities?: Record<string, unknown>
  /** The tokens each helper used so far, by its id: these run on a key of the person. The other helpers are Codium. */
  tokens?: Record<string, number>
}

const task = (id: string, input: Record<string, unknown>) => ({
  id,
  sessionID: id,
  parentSessionID: WARN_ID,
  source: "subagent",
  agent: "general",
  status: "running",
  startedAt: minutes(1),
  elapsedMs: 60_000,
  billing: "codium",
  ownedPaths: [],
  dependsOn: [],
  resultAvailable: false,
  attempt: 1,
  background: true,
  model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
  controls: { inspect: true, message: true, stop: true },
  ...input,
})
const ended = { background: false, controls: { inspect: true, message: false, stop: false } }

export const tasks = () => [
  task("ses_scope_review", {
    batchID: "scope",
    agent: "review",
    title: "Review the changes since 9f8e7d6",
    status: "completed",
    startedAt: seconds(60),
    completedAt: seconds(22),
    ...ended,
  }),
  task("ses_scope_88", {
    batchID: "scope",
    agent: "review",
    title: "Verify review.render.ts:88",
    status: "completed",
    startedAt: seconds(32),
    completedAt: seconds(10),
    ...ended,
  }),
  task("ses_scope_97", {
    batchID: "scope",
    agent: "review",
    title: "Verify review.render.ts:97",
    startedAt: seconds(9),
  }),
  task("wfr_release", {
    title: "Release checklist",
    startedAt: seconds(150),
    workflow: {
      role: "run",
      runID: "wfr_release",
      title: "Release checklist",
      agents: { launched: 3, max: 7, running: 1 },
      stages: [
        {
          id: "bump",
          title: "Bump versions",
          phase: "Bump",
          total: 1,
          done: 1,
          failed: 0,
          skipped: 0,
          running: 0,
          waiting: 0,
        },
        {
          id: "dry",
          title: "Packaging dry run",
          phase: "Dry run",
          total: 4,
          done: 2,
          failed: 0,
          skipped: 0,
          running: 1,
          waiting: 0,
        },
        {
          id: "notes",
          title: "Draft the notes",
          phase: "Notes",
          total: 2,
          done: 0,
          failed: 0,
          skipped: 0,
          running: 0,
          waiting: 0,
        },
      ],
    },
  }),
  task(SUB_ID, {
    title: "List every place that renders evidence",
    status: "waiting_on_user",
    startedAt: minutes(3),
    waiting: { kind: "question", since: minutes(3), requestID: "que_sub" },
  }),
  task("ses_worker3", {
    title: "Swarm worker 3",
    status: "stopped",
    startedAt: minutes(40),
    completedAt: minutes(30),
    interrupted: { at: minutes(30), cause: "shutdown" },
    ...ended,
    controls: { inspect: true, message: false, stop: false, resume: true },
  }),
  task("ses_fin_scope", {
    agent: "review",
    title: "Vectorscope review · Your changes",
    status: "completed",
    startedAt: minutes(5) - 130_000,
    completedAt: minutes(5),
    ...ended,
  }),
  task("ses_fin_find", {
    title: "Find where findings get their evidence",
    status: "completed",
    startedAt: minutes(6) - 48_000,
    completedAt: minutes(6),
    ...ended,
  }),
  task("ses_fin_tests", {
    title: "Run the evidence tests on Windows",
    status: "failed",
    reason: "Exited with code 1",
    startedAt: minutes(7) - 72_000,
    completedAt: minutes(7),
    ...ended,
  }),
]

export const shells = () => [
  {
    id: "sh_dev",
    title: "pnpm --filter @vector/app dev",
    command: "pnpm --filter @vector/app dev",
    status: "running",
    startedAt: minutes(9),
    outputPath: `${projects[0]!.directory}/.vector/out/dev.log`,
    outputBytes: Math.round(2.1 * 1024 * 1024),
  },
  {
    id: "sh_test",
    title: "pnpm --filter @vector/core test model-evidence",
    command: "pnpm --filter @vector/core test model-evidence",
    status: "completed",
    startedAt: minutes(8),
    completedAt: minutes(7),
    exitCode: 0,
    outputPath: `${projects[0]!.directory}/.vector/out/test.log`,
    outputBytes: 18 * 1024,
  },
]

// The board draws the watched window with plain boxes; this is the same markup as a picture.
const line = (width: string, color: string, style = "") =>
  `<div style="height:3px;width:${width};border-radius:2px;background:${color};${style}"></div>`
const row = (width: string, on = false) =>
  `<div style="${on ? "" : "margin-top:var(--gap,0px);"}display:flex;align-items:center;justify-content:space-between;gap:6px;height:13px;padding:0 4px;border-radius:3px;${
    on
      ? "background:rgba(182,159,247,0.10);box-shadow:0 0 0 1px #B69FF7,0 0 0 3px rgba(182,159,247,0.22)"
      : "background:rgba(255,255,255,0.03)"
  }">${line(width, on ? "rgba(236,235,239,0.42)" : "rgba(255,255,255,0.16)")}<div style="width:28px;height:7px;box-sizing:border-box;border-radius:2px;border:1px solid ${
    on ? "rgba(236,235,239,0.4)" : "rgba(255,255,255,0.14)"
  }"></div></div>`
const light = (color: string) => `<div style="width:3px;height:3px;border-radius:50%;background:${color}"></div>`
const dim = "rgba(255,255,255,0.12)"
export const SHOT = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="158" height="98" viewBox="0 0 158 98"><foreignObject width="158" height="98"><div xmlns="http://www.w3.org/1999/xhtml" style="display:flex;width:158px;height:98px;background:#1A191E">` +
    `<div style="flex:none;width:40px;padding:7px 5px;box-sizing:border-box;display:flex;flex-direction:column;gap:5px;background:#222127;box-shadow:inset -1px 0 0 rgba(255,255,255,0.06)">` +
    `<div style="display:flex;gap:2px;margin-bottom:3px">${light("#FF5F57")}${light("#FEBC2E")}${light("#28C840")}</div>` +
    line("78%", dim) +
    line("62%", dim) +
    line("70%", dim) +
    `<div style="height:7px;margin:0 -2px;border-radius:2px;background:rgba(255,255,255,0.10);display:flex;align-items:center;padding:0 2px">${line("70%", "rgba(236,235,239,0.5)")}</div>` +
    line("66%", dim) +
    line("54%", dim) +
    `</div><div style="flex:1;min-width:0;padding:9px;display:flex;flex-direction:column;gap:5px">` +
    `<div style="height:5px;width:50%;border-radius:2px;background:rgba(236,235,239,0.55)"></div>` +
    line("78%", "rgba(255,255,255,0.10)") +
    `<div style="--gap:2px">${row("38%")}</div>${row("44%", true)}${row("32%")}</div></div></foreignObject></svg>`,
)}`

/** The holder's conversation: one prompt and one finished computer step with its screenshot. */
const holderMessages = () => ({
  items: [
    {
      info: {
        id: "msg_h1_user",
        sessionID: RECHECK_ID,
        role: "user",
        time: { created: minutes(2) },
        agent: "build",
        model: { providerID: "vector-plan", modelID: "vector/codium-auto" },
      },
      parts: [
        {
          id: "prt_h_user",
          sessionID: RECHECK_ID,
          messageID: "msg_h1_user",
          type: "text",
          text: "Recheck keyboard focus.",
        },
      ],
    },
    {
      info: {
        id: "msg_h2_assistant",
        sessionID: RECHECK_ID,
        role: "assistant",
        time: { created: minutes(2) + 500 },
        parentID: "msg_h1_user",
        modelID: "vector/codium-auto",
        providerID: "vector-plan",
        mode: "build",
        agent: "build",
        path: { cwd: projects[0]!.directory, root: projects[0]!.directory },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      },
      parts: [
        {
          id: "prt_h_shot",
          sessionID: RECHECK_ID,
          messageID: "msg_h2_assistant",
          type: "tool",
          callID: "call_h_shot",
          tool: "computer",
          state: {
            status: "completed",
            input: { actions: [{ type: "screenshot" }] },
            output: "",
            title: "Computer",
            metadata: { action: "screenshot" },
            time: { start: minutes(1), end: minutes(1) + 500 },
            attachments: [
              {
                id: "prt_h_image",
                sessionID: RECHECK_ID,
                messageID: "msg_h2_assistant",
                type: "file",
                mime: "image/svg+xml",
                url: SHOT,
              },
            ],
          },
        },
      ],
    },
  ],
})

export function computerScript(
  hands: NonNullable<TasksOptions["hands"]>,
  directory = projects[0]!.directory,
): FakeComputerScript | undefined {
  if (hands === "off") return undefined
  const phase = hands === "needs" ? "asking" : hands === "paused" ? "paused" : "working"
  return {
    prefs: { enabled: true, consentedAt: 1 },
    state: {
      phase,
      backend: "local-macos",
      mode: "foreground",
      holder: {
        sessionID: RECHECK_ID,
        directory,
        title: RECHECK_TITLE,
        startedAt: seconds(108),
        actions: 9,
      },
      apps: [APP],
      step: "Pressing Tab through Settings › Default models in Vector Dev",
      ...(hands === "paused" ? { pause: "button" as const } : {}),
      ...(hands === "needs"
        ? {
            ask: {
              requestID: ASK_ID,
              directory,
              kind: "app" as const,
              title: "Allow Vector Hands to use Vector Dev?",
              canAlways: true,
              shownAt: seconds(30),
            },
          }
        : {}),
    },
  }
}

const appAsk = {
  id: ASK_ID,
  sessionID: RECHECK_ID,
  permission: "computer_app",
  patterns: [APP.key],
  always: [APP.key],
  metadata: {
    action: "use_app",
    level: "interact",
    target: { appName: APP.name, appKey: APP.key, platform: "macos", verified: true, category: "general" },
    canAlways: true,
  },
}

export const question = {
  id: "que_sub",
  sessionID: SUB_ID,
  questions: [
    {
      header: "Scope",
      question: "Should the list include the command line’s review output, or only the desktop app?",
      options: [
        { label: "Desktop app only", description: "" },
        { label: "Include the command line", description: "" },
      ],
    },
  ],
}

/** The dev sample's `tasks`: the review's phases and the cloud computer's answers. */
export function tasksSample(cloud: "working" | "control" | "needs" | "off", empty = false) {
  const session = {
    id: CLOUD_ID,
    state: cloud === "control" ? "takeover" : "running",
    computer: 1,
    size: "standard",
    title: "Reproduce Windows packaging limit",
    createdAt: minutes(5),
    runningAt: minutes(4),
    deadline: NOW + 60 * 60_000,
    ...(cloud === "control" ? { takeover: { since: minutes(3), until: NOW + 12 * 60_000 } } : {}),
    ...(cloud === "needs" ? { handoff: { reason: "credential", since: minutes(1) } } : {}),
  }
  return {
    cards: {
      "batch:scope": {
        title: "Vectorscope review · PR #2184",
        description: "Review the changes since 9f8e7d6 and double-check what it finds.",
        phases: [
          { name: "Review", agents: ["Review the changes since 9f8e7d6"] },
          { name: "Security", note: "No sensitive files changed", agents: [] },
          { name: "Double-check", agents: ["Verify review.render.ts:88", "Verify review.render.ts:97"] },
        ],
      },
    },
    hosted: {
      status: {
        access: "start",
        available: true,
        hours: { used: 0.03 },
        sessions: cloud === "off" || empty ? [] : [session],
      },
      jobs: {
        queue: "open",
        available: true,
        jobs: [
          {
            id: "jb_aaaaaaaaaaaaaaaaaaaaaaaaaa",
            state: "queued",
            title: "Upgrade the site’s framework on vectordev.ai",
            prompt: "Upgrade the site’s framework on vectordev.ai",
            criteria: [],
            size: "standard",
            jobMinutes: 120,
            deliverBy: Date.parse("2026-12-10T06:00:00.000Z"),
            startAfter: Date.parse("2026-12-09T22:00:00.000Z"),
            createdAt: minutes(60),
          },
        ],
      },
      links: { [CLOUD_ID]: "ses_packaging" },
    },
  }
}

export default function scenario(options: TasksOptions = {}): Scenario {
  const base = withHeader(baseScenario(options), options)
  const hands = options.empty ? "off" : (options.hands ?? "working")
  const messages = base.mock.pageMessages
  const permissions = base.mock.permissions as unknown[]
  const child = {
    id: SUB_ID,
    slug: "sub",
    projectID: projects[0]!.id,
    directory: projects[0]!.directory,
    parentID: WARN_ID,
    title: "List every place that renders evidence",
    version: "dev",
    time: { created: minutes(3), updated: minutes(3) },
  }
  return {
    ...base,
    mock: {
      ...base.mock,
      sessions: options.empty
        ? base.mock.sessions
        : [
            ...base.mock.sessions,
            child,
            ...(options.opens
              ? [
                  { ...child, id: "ses_worker3", slug: "worker3", title: "Swarm worker 3" },
                  { ...child, id: "ses_scope_review", slug: "scope-review", title: "Review the changes since 9f8e7d6" },
                  { ...child, id: "ses_scope_97", slug: "scope-97", title: "Verify review.render.ts:97" },
                ]
              : []),
          ],
      capabilities: {
        backgroundShells: true,
        taskResume: true,
        subagentLimits: true,
        vectorscopeRuns: options.finding,
        ...options.capabilities,
      },
      permissions: hands === "needs" ? [...permissions, appAsk] : permissions,
      questions: options.empty ? [] : [question],
      pageMessages: (id, limit, before) => {
        if (id === RECHECK_ID) return holderMessages()
        const page = messages(id, limit, before) as { items: Item[] }
        if (id !== WARN_ID || !options.finding) return page
        return { ...page, items: chatTurn(page.items, projects[0]!.directory, minutes(30)) }
      },
      taskList: ({ sessionID }) =>
        sessionID === WARN_ID && !options.empty
          ? {
              tasks: tasks().map((item) => {
                const total = options.tokens?.[item.id]
                return total === undefined
                  ? item
                  : {
                      ...item,
                      billing: undefined,
                      model: { providerID: "own", modelID: "coder" },
                      usage: { total, tokensOwnOnly: true },
                    }
              }),
              limits: { running: 3, queued: 1, maxRunning: 8, launched: 5, maxPerRequest: 12 },
              shells: shells(),
              truncated: false,
            }
          : { tasks: [], shells: [], truncated: false },
      // What Details reads, in the engine's shape (Task.InspectResult).
      taskRoute: (request) => {
        const found = request.action === "inspect" && tasks().find((item) => item.id === request.taskID)
        if (!found) return undefined
        return {
          task: found,
          steps: [{ tool: "read", status: "completed", text: "Read packages/core/src/review.render.ts" }],
          output: "",
          truncated: false,
        }
      },
    },
    setup: async (page, baseURL) => {
      await base.setup?.(page, baseURL)
      if (options.finding) {
        await agentWorkspaces(page)
        await routeReviews(page, WARN_ID, () => chatReviews(minutes(30)))
      }
      // The hosted jobs that report back to a conversation: a list, empty here. Morning's dialog reads it.
      await page.route(/\/experimental\/session\/[^/]+\/hosted-jobs(?:\?|$)/, (route) =>
        route.request().method() === "GET"
          ? route.fulfill({
              status: 200,
              contentType: "application/json",
              headers: { "access-control-allow-origin": "*" },
              body: "[]",
            })
          : route.fallback(),
      )
      const script = computerScript(hands, options.handsFolder)
      if (!script) return
      await page.addInitScript((computer) => {
        const target = window as Window & { __vectorE2E?: Record<string, unknown> }
        target.__vectorE2E = { ...target.__vectorE2E, computer }
      }, script)
    },
  }
}
