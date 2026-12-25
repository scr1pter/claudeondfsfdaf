// The sample data the boards draw (Simulator.dc.html lines 921-1019, Chat's sidebar): hosts, projects, sessions, Live
// items and models. A state's `scenario` names a file in this folder; its default export builds a `Scenario` from the
// state's `scenarioOptions`. Units add their own scenario files for screens that need more; they import from here.
//
// The fake backend is e2e/utils/mock-server.ts (no network). This file adds what it lacks: several projects, sessions
// listed per directory, and one fixed clock so "12m" and "3h" read the same in every shot.

import type { Page, Route } from "@playwright/test"
import { base64Encode } from "@vectordevai/core/util/encode"
import { mockVectorServer, type MockServerConfig } from "../../utils/mock-server"
import { answerMemory } from "./memory"

/** The clock every shot runs on. Session times below are offsets from it. */
export const NOW = Date.parse("2026-12-09T10:00:00.000Z")
export const minutes = (count: number) => NOW - count * 60_000

export type Status = "idle" | "busy"
export type ScenarioOptions = {
  /** The session the route opens: `idle` (Ready to review) or `busy` (Running). Default idle. */
  status?: Status
  /** A permission dock on the open session. */
  permission?: boolean
  /** `false` gives the models no effort levels, so the composer shows no effort chip. Default true. */
  effort?: boolean
}

export type Scenario = {
  /** The project the app opens in. */
  directory: string
  sessionID: string
  mock: MockServerConfig
  /** localStorage entries the scenario needs (the project list the sidebar reads, onboarding done). */
  storage: Record<string, string>
  /** Extra routes registered after the mock (they win over it). */
  setup?: (page: Page, baseURL: string) => Promise<void> | void
  paths: { home: string; session: string; "new-session": string }
}

export type Host = { id: string; name: string; kind: "mac" | "cloud" }
export type Project = { id: string; name: string; branch?: string; directory: string; host: string }
export type SessionRow = {
  id: string
  project: string
  title: string
  state: "running" | "needs" | "failed" | "ready" | "queued" | "done"
  /** Minutes since the last update. */
  ago: number
  add?: number
  del?: number
  parent?: string
  unread?: boolean
  line2?: string
}
export type LiveItem = { title: string; state: "needs" | "running"; kind?: "scope" | "cloud"; ago?: number }

export const hosts: Host[] = [
  { id: "mac", name: "This Mac", kind: "mac" },
  { id: "cloud", name: "Cloud computer", kind: "cloud" },
]

const root = "/Users/you"
export const projects: Project[] = [
  { id: "proj_vector", name: "vector", directory: `${root}/vector`, host: "mac" },
  { id: "proj_codium", name: "vector-codium", branch: "codium", directory: `${root}/vector-codium`, host: "mac" },
  { id: "proj_hands", name: "vector-hands", branch: "hands", directory: `${root}/vector-hands`, host: "mac" },
  { id: "proj_site", name: "vectordev.ai", directory: `${root}/vectordev.ai`, host: "mac" },
]

export const WARN_ID = "ses_warn"
export const WARN_TITLE = "Warn on review model evidence"

export const sessions: SessionRow[] = [
  {
    id: "ses_recheck",
    project: "proj_vector",
    title: "Recheck keyboard focus across menu reads",
    state: "running",
    ago: 12,
  },
  {
    id: "ses_swarm2",
    project: "proj_vector",
    title: "Swarm worker 2",
    state: "running",
    ago: 2,
    add: 142,
    del: 18,
    parent: "ses_recheck",
  },
  {
    id: "ses_hands_review",
    project: "proj_vector",
    title: "Review: Hands Windows fixes",
    state: "ready",
    ago: 12,
    parent: "ses_recheck",
  },
  { id: WARN_ID, project: "proj_vector", title: WARN_TITLE, state: "ready", ago: 5, add: 318, del: 32 },
  {
    id: "ses_packaging",
    project: "proj_vector",
    title: "Give the packaging dry-run a Windows-sized limit",
    state: "failed",
    ago: 120,
    line2: "Checks failed · 3",
  },
  {
    id: "ses_installer",
    project: "proj_vector",
    title: "Shorten Windows installer progress copy",
    state: "done",
    ago: 180,
    unread: true,
  },
  ...[
    "Tidy the release notes script",
    "Cache the lint results",
    "Rename the sync helpers",
    "Trim the launch screen",
    "Check the update channel",
    "Move the shortcuts table",
    "Fix the dock spacing",
  ].map(
    (title, index): SessionRow => ({
      id: `ses_older_${index}`,
      project: "proj_vector",
      title,
      state: "done",
      ago: 1500 + index * 90,
    }),
  ),
  {
    id: "ses_p8",
    project: "proj_codium",
    title: "Fix Codium P8 CI",
    state: "needs",
    ago: 2,
    line2: "Wants to run pnpm install --frozen-lockfile",
  },
  ...[
    "Port the hover cards",
    "Check the Windows click path",
    "Add the scroll step",
    "Trim the Hands copy",
    "Retry the focus step",
  ].map(
    (title, index): SessionRow => ({
      id: `ses_hands_${index}`,
      project: "proj_hands",
      title,
      state: "done",
      ago: 2000 + index * 60,
    }),
  ),
  ...["Upgrade the site’s framework on vectordev.ai", "Fix the pricing table"].map(
    (title, index): SessionRow => ({
      id: `ses_site_${index}`,
      project: "proj_site",
      title,
      state: "done",
      ago: 3000 + index * 60,
    }),
  ),
]

export const live: LiveItem[] = [
  { title: "Fix Codium P8 CI", state: "needs" },
  { title: "Recheck keyboard focus across menu reads", state: "running", ago: 12 },
  { title: "Vectorscope review · PR #2184", state: "running", kind: "scope", ago: 1 },
  { title: "Reproduce Windows packaging limit", state: "running", kind: "cloud", ago: 4 },
]

// Codium is the app's own provider (`vector-plan`), and Codium Auto its `vector/codium-auto` model: any other id is
// not a provider the app offers, and the composer would ask for a model instead of showing one.
const CODIUM = "vector-plan"
const AUTO = "vector/codium-auto"

export const models = [
  { id: AUTO, name: "Codium Auto" },
  { id: "deepseek-v4-1-flash", name: "DeepSeek V4.1 Flash 1017" },
  { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
  { id: "gpt-6-luna", name: "GPT-6 Luna" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  { id: "kimi-k3-1-pro", name: "Kimi K3.1 Pro" },
]

const provider = (effort: boolean) => ({
  all: [
    {
      id: CODIUM,
      name: "Vector Codium",
      source: "api",
      models: Object.fromEntries(
        models.map((model) => [
          model.id,
          {
            ...model,
            providerID: CODIUM,
            limit: { context: 200_000 },
            cost: { input: 0, output: 0 },
            // Light, Balanced, Extra and Max; "Default" is the composer's own first level.
            variants: effort ? { low: {}, medium: {}, high: {}, xhigh: {} } : {},
          },
        ]),
      ),
    },
  ],
  connected: [CODIUM],
  default: { [CODIUM]: AUTO },
})

const project = (item: Project) => ({
  id: item.id,
  worktree: item.directory,
  vcs: "git",
  name: item.name,
  time: { created: minutes(10_000), updated: minutes(10_000) },
  sandboxes: [],
})

const session = (row: SessionRow) => {
  const owner = projects.find((item) => item.id === row.project)!
  return {
    id: row.id,
    slug: row.id.replace("ses_", ""),
    projectID: owner.id,
    directory: owner.directory,
    title: row.title,
    version: "dev",
    ...(row.parent ? { parentID: row.parent } : {}),
    ...(row.add ? { summary: { additions: row.add, deletions: row.del ?? 0, files: 2 } } : {}),
    time: { created: minutes(row.ago + 30), updated: minutes(row.ago) },
  }
}

// The effort the open session was last sent with: Balanced.
const model = { providerID: CODIUM, modelID: AUTO, variant: "medium" }

/** The Warn session's transcript: a prompt, a search, a missing file, an edit and a typecheck. */
function transcript(id: string, busy: boolean, directory: string) {
  const user = "msg_1000_user"
  const assistant = "msg_1001_assistant"
  const t0 = minutes(30)
  const part = (suffix: string, body: Record<string, unknown>, messageID: string) => ({
    id: `prt_${suffix}`,
    sessionID: id,
    messageID,
    ...body,
  })
  const tool = (suffix: string, name: string, input: Record<string, unknown>, state: Record<string, unknown>) =>
    part(suffix, { type: "tool", callID: `call_${suffix}`, tool: name, state: { input, ...state } }, assistant)
  const times = { start: t0 + 1000, end: t0 + 2000 }
  return [
    {
      info: {
        id: user,
        sessionID: id,
        role: "user",
        time: { created: t0 },
        summary: { diffs: [] },
        agent: "build",
        model,
      },
      parts: [
        part(
          "user_text",
          {
            type: "text",
            text: "Warn in the Vectorscope review panel when a finding’s model evidence is missing or older than the diff. Keep the panel layout as it is.",
          },
          user,
        ),
      ],
    },
    {
      info: {
        id: assistant,
        sessionID: id,
        role: "assistant",
        time: { created: t0 + 500, ...(busy ? {} : { completed: t0 + 60_000 }) },
        parentID: user,
        modelID: model.modelID,
        providerID: model.providerID,
        mode: "build",
        agent: "build",
        path: { cwd: directory, root: directory },
        cost: 0,
        tokens: { input: 100, output: 200, reasoning: 0, cache: { read: 0, write: 0 } },
      },
      parts: [
        part(
          "a_text1",
          {
            type: "text",
            text: "I’ll find where Vectorscope builds findings, add an evidence check, then show a warning row in the panel.",
          },
          assistant,
        ),
        tool(
          "a_grep",
          "grep",
          { pattern: "evidence" },
          { status: "completed", output: "2 matches", title: "evidence", metadata: {}, time: times },
        ),
        tool(
          "a_read",
          "read",
          { filePath: "packages/app/src/vectorscope/findings.ts" },
          {
            status: "error",
            error: "File not found: packages/app/src/vectorscope/findings.ts",
            metadata: {},
            time: times,
          },
        ),
        part("a_text2", { type: "text", text: "That path moved; findings are built in `ai-review.ts`." }, assistant),
        tool(
          "a_shell",
          "bash",
          { command: "pnpm --filter @vector/app typecheck" },
          {
            status: busy ? "running" : "completed",
            ...(busy
              ? {
                  title: "pnpm --filter @vector/app typecheck",
                  metadata: { command: "pnpm --filter @vector/app typecheck", output: "" },
                  time: { start: t0 + 3000 },
                }
              : {
                  output: "passed",
                  title: "pnpm --filter @vector/app typecheck",
                  metadata: { command: "pnpm --filter @vector/app typecheck", output: "passed" },
                  time: { start: t0 + 3000, end: t0 + 44_000 },
                }),
          },
        ),
        ...(busy
          ? []
          : [
              part(
                "a_text3",
                {
                  type: "text",
                  text: "Findings now carry an evidence state: checked, missing or stale. The review card shows a note for missing and stale evidence.",
                },
                assistant,
              ),
            ]),
      ],
    },
  ]
}

export default function scenario(options: ScenarioOptions = {}): Scenario {
  const open = projects[0]!
  const busy = options.status === "busy"
  const rows = sessions.map(session)
  const status: Record<string, unknown> = { ses_recheck: { type: "busy" }, ses_swarm2: { type: "busy" } }
  if (busy) status[WARN_ID] = { type: "busy" }
  const permission = (sessionID: string, command: string) => ({
    id: `per_${sessionID}`,
    sessionID,
    permission: "bash",
    patterns: [command],
    always: [command.split(" ")[0] + " *"],
    metadata: {},
  })
  const asks = [
    permission("ses_p8", "pnpm install --frozen-lockfile"),
    ...(options.permission ? [permission(WARN_ID, "pnpm --filter @vector/core test model-evidence")] : []),
  ]
  const base = base64Encode(open.directory)
  return {
    directory: open.directory,
    sessionID: WARN_ID,
    mock: {
      directory: open.directory,
      project: project(open),
      provider: provider(options.effort !== false),
      // The research agent is what puts Deep research in the speed menu.
      agents: [
        { name: "build", mode: "primary" },
        { name: "research", mode: "all" },
      ],
      sessions: rows,
      sessionStatus: status,
      permissions: asks,
      pageMessages: (id) => ({ items: id === WARN_ID ? transcript(WARN_ID, busy, open.directory) : [] }),
    },
    storage: {
      "vector.onboarding.v1": JSON.stringify({ tour: true, dismissed: true }),
      "vector.global.dat:server": JSON.stringify({
        projects: { local: projects.map((item, index) => ({ worktree: item.directory, expanded: index < 2 })) },
        lastProject: { local: open.directory },
      }),
      // Codium is never picked on its own, so a new session takes the model and the effort used last: Codium Auto at
      // Balanced.
      "vector.global.dat:model": JSON.stringify({
        user: [],
        recent: [{ providerID: CODIUM, modelID: AUTO }],
        variant: { [`${CODIUM}/${AUTO}`]: "medium" },
      }),
      // The Codium ring has no account bridge on the web build; in development the chip reads these two numbers:
      // the share of the month left and when the plan renews (1 December).
      "vector.signature.fake.codium.v1": `0.64 ${Date.parse("2027-12-01T12:00:00.000Z")}`,
    },
    setup: async (page) => {
      // The mock answers one project and one session list for every directory; these answer per directory.
      // Only data requests: a page address can end in /session too.
      const data = (route: Route) =>
        route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())
      await page.route(/\/project(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify(projects.map(project)),
        })
      })
      // The boards write paths from the home folder (~/vector); the mock's own home is not under /Users/you.
      await page.route(/\/path(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({
            state: open.directory,
            config: open.directory,
            worktree: open.directory,
            directory: open.directory,
            home: root,
          }),
        })
      })
      await page.route(/\/session(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        const list = directory ? rows.filter((row) => row.directory === directory) : rows
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify(list),
        })
      })
    },
    paths: { home: "/", session: `/${base}/session/${WARN_ID}`, "new-session": `/${base}/session` },
  }
}

/** What the opened session changed and nobody has committed yet: the header counts the checkout's files. */
function uncommitted(scenario: Scenario, events: unknown[]) {
  const id = scenario.paths.session.split("/").at(-1)
  const sent = (events as { payload: { type: string; properties: { sessionID?: string; diff?: unknown[] } } }[]).find(
    (event) => event.payload.type === "session.diff" && event.payload.properties.sessionID === id,
  )
  const summary = scenario.mock.sessions.find((session) => session.id === id)?.summary as { files: number } | undefined
  return (
    sent?.payload.properties.diff ??
    Array.from({ length: summary?.files ?? 0 }, (_, index) => ({
      file: `src/changed-${index + 1}.ts`,
      additions: 0,
      deletions: 0,
      status: "modified",
    }))
  )
}

/** Registers the fake backend and the scenario's extra routes on a page. Call before `page.goto`. */
export async function installScenario(page: Page, scenario: Scenario, baseURL: string) {
  // The engine sends every agent with its rules, which Settings › Permissions reads.
  const agents = (scenario.mock.agents ?? [{ name: "build", mode: "primary" }]).map((agent) => ({
    permission: [{ permission: "*", pattern: "*", action: "allow" }],
    options: {},
    ...(agent as object),
  }))
  // Some scenarios give each event once, so what is read here still reaches the page, with its first answer. What that
  // says by itself is said once: a second "server.connected" would be a reconnect.
  const read = scenario.mock.events
  const first = [...(read?.() ?? [])]
  const answer = (now: unknown[]) => {
    const said = new Set(now.map((event) => JSON.stringify(event)))
    return [...first.splice(0).filter((event) => !said.has(JSON.stringify(event))), ...now]
  }
  const vcsStatus =
    scenario.mock.vcsStatus ?? (scenario.mock.vcsDiff?.length ? scenario.mock.vcsDiff : uncommitted(scenario, first))
  await mockVectorServer(page, {
    ...scenario.mock,
    ...(read ? { events: () => answer(read()) } : {}),
    vcsStatus,
    agents,
    baseURL,
  })
  await answerMemory(page)
  await scenario.setup?.(page, baseURL)
}
