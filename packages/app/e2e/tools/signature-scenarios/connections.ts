// What the Connections board draws (Connections.dc.html 1026-1090), on top of the sidebar's data: the engine's connected
// members, five MCP servers (two of them plugins'), a saved workflow that runs in the Warn session, four learned skills,
// the review settings and Vector Local. Fakes only. What a web build cannot read (the desktop's Hands, cloud computer
// and GitHub readers) comes from the dev sample: signature-states/Connections.ts.

import type { Route } from "@playwright/test"
import { LocalPolicy } from "@vectordevai/core/local-mode/policy"
import { LocalSources } from "@vectordevai/core/local-mode/sources"
import { minutes, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import sidebar from "./sidebar"

type Options = ScenarioOptions & {
  /** Vector Local is on. */
  local?: boolean
  /** The engine's connected workspace is off (an older engine, or the switch). */
  connections?: boolean
}

const json = (route: Route, body: unknown) =>
  route.fulfill({
    status: 200,
    contentType: "application/json",
    headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify(body),
  })
const data = (route: Route) =>
  route.request().method() === "GET" && ["fetch", "xhr"].includes(route.request().resourceType())

const AUTO = "vector-plan/vector/codium-auto"

export const members = [
  {
    id: "vectorscope",
    kind: "agent",
    title: "Vectorscope",
    summary: "Reviews changes.",
    owner: "vectorscope",
    place: "local",
    reach: "connect",
    state: "ready",
    sendsTo: "vector-codium",
    actions: [{ id: "review", title: "Review changes", effects: ["read"], background: true, result: "review" }],
  },
  {
    id: "research",
    kind: "tool",
    title: "Deep research",
    summary: "Researches and writes cited reports.",
    owner: "main",
    place: "local",
    reach: "research",
    state: "ready",
    sendsTo: "vector-codium",
  },
]

const config = {
  model: AUTO,
  // The board has six specialists on; the two it does not draw are off here.
  agent: { review: { model: AUTO }, judge: { disable: true }, migration: { disable: true } },
  connect: { review: { after_run: "off", before_commit: "offer", max_rounds: 2, max_cost_usd: 2 } },
}

export const mcp = {
  filesystem: { type: "local", command: ["./tools/mcp-files", "--stdio"], enabled: true },
  docs: { type: "remote", url: "https://mcp.example.com/sse", enabled: true },
  tickets: { type: "local", command: ["./tools/mcp-tickets", "--stdio"], enabled: false },
  issues: { type: "local", command: ["./tools/mcp-issues", "--stdio"], enabled: true },
  errors: { type: "local", command: ["./tools/mcp-errors", "--stdio"], enabled: true },
}

const skill = (index: number) => ({
  id: `mem_skill_${index}`,
  status: "active",
  stale: false,
  updatedAt: minutes(600 + index),
  skill: { name: `skill-${index}`, description: "A learned skill." },
})

const SENT = {
  requests: 0,
  helper_requests: 0,
  model_calls: {},
  pages: 0,
  hosts: 0,
  searches: 0,
  blocked: {},
  carried: { personal: 0, documents: 0, repository: 0 },
}

const refusal = LocalPolicy.decide(
  { ...LocalPolicy.OFF, enabled: true },
  { purpose: "mcp", source: "mcp-remote", url: "https://docs.example.com/mcp" },
).reason

const local = (enabled: boolean) => ({
  policy: { ...LocalPolicy.OFF, enabled },
  locked: [],
  log: { directory: "/Users/you/.local/share/vector/local", retain_days: 30 },
  agent: false,
  sources: LocalSources.SOURCES.map((source) => ({
    id: source.id,
    purpose: source.purpose,
    hosts: [...source.hosts],
    sends: source.sends,
    why: source.why,
    local: source.local,
    where: source.where,
    ...(source.note ? { note: source.note } : {}),
  })),
})

/** The engine's answer for a repository that has learned skills and remembers nothing else. */
/** What the engine says of a memory with nothing in it. */
export const NO_MEMORY = {
  entries: [],
  stats: { active: 0, review: 0, archived: 0, rules: 0, learned: 0, digestTokens: 0, learning: true },
  files: { memory: "", rules: "", repository: [] },
  held: false,
}

export default function scenario(options: Options = {}): Scenario {
  const inner = sidebar(options)
  const open = projects[0]!
  return {
    ...inner,
    mock: {
      ...inner.mock,
      // The workflow runs in the Warn session, so that session works here; the sidebar is not part of this gate.
      sessionStatus: {
        ...(inner.mock.sessionStatus as Record<string, unknown>),
        [WARN_ID]: { type: "busy" },
      },
      // For the side panel, which opening the browser from this screen brings up.
      vcsDiff: [],
      fileList: () => [],
      capabilities: { connections: options.connections !== false, workflows: true },
      globalConfig: config,
      directoryConfig: { ...config, mcp },
      mcpStatus: {
        filesystem: { status: "connected" },
        // The engine asks Vector Local about a remote server's host before it connects.
        docs: options.local ? { status: "failed", error: `Off in Vector Local: ${refusal}` } : { status: "needs_auth" },
        tickets: { status: "disabled" },
        issues: { status: "connected" },
        errors: { status: "needs_auth" },
      },
      workflow: (request) =>
        request.action === "saved"
          ? {
              workflows: [{ name: "release-checklist", title: "Release checklist", source: "repository", inputs: [] }],
            }
          : {},
      taskList: (request) =>
        request.sessionID === WARN_ID
          ? {
              tasks: [
                {
                  id: "job_release",
                  sessionID: "ses_release_run",
                  parentSessionID: WARN_ID,
                  title: "Release checklist",
                  source: "workflow",
                  agent: "workflow",
                  status: "running",
                  startedAt: minutes(5),
                  elapsedMs: 300_000,
                  ownedPaths: [],
                  dependsOn: [],
                  resultAvailable: false,
                  attempt: 1,
                  background: true,
                  controls: { inspect: true, message: true, stop: true },
                  workflow: { role: "run", runID: "wfr_release", title: "Release checklist" },
                },
              ],
            }
          : { tasks: [] },
    },
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      await page.route(/\/experimental\/connect(?:\/runs)?(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        return json(route, new URL(route.request().url()).pathname.endsWith("/runs") ? [] : members)
      })
      await page.route(/\/memory\/skills(?:\?|$)/, (route) => {
        if (!data(route)) return route.fallback()
        const directory = new URL(route.request().url()).searchParams.get("directory")
        return json(route, { skills: directory === open.directory ? [0, 1, 2, 3].map(skill) : [] })
      })
      // Settings › Memory, which opens from the learned skills: nothing but them.
      await page.route(/\/memory(?:\?|$)/, (route) => (data(route) ? json(route, NO_MEMORY) : route.fallback()))
      // Settings › Vector Local, which opens from here, counts what this session sent: nothing.
      await page.route(/\/local\/egress\/summary(?:\?|$)/, (route) =>
        data(route) ? json(route, SENT) : route.fallback(),
      )
      await page.route(/\/local(?:\?|$)/, (route) =>
        data(route) ? json(route, local(options.local === true)) : route.fallback(),
      )
    },
  }
}
