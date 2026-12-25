// Saved workflows and Race (U26B), as the Workflows board draws them: the four saved workflows, a checked plan, and the
// three models of a race. It wraps the sidebar scenario; the shared files stay as they are.
//
// Fakes only: the mock server answers every workflow route, so nothing is ever started. `workflowRequests` keeps what
// the app sent, for the specs to read back.

import { WorkflowPlan } from "@vectordevai/core/orchestration/plan"
import type { WorkflowPlan as Plan, WorkflowSaved } from "@vectordevai/sdk/v2/client"
import { reply, type WorkflowRouteRequest } from "../../utils/mock-server"
import type { Scenario } from "./base"
import type { ZdrStatus } from "@vectordevai/sdk/v2/client"
import sidebarScenario from "./sidebar"

type Options = NonNullable<Parameters<typeof sidebarScenario>[0]> & {
  /** What the list answers. Default: the board's four. */
  saved?: "empty" | "many" | "long" | "error"
  /** The plan as the engine writes it, with models, places and warnings. Default: only what the board draws. */
  engine?: boolean
  /** What a check answers instead of a plan. */
  check?: "invalid" | "fails"
  /** What a start answers instead of a run. */
  start?: "busy" | "fails"
  /** The judge's model needs a bigger Codium plan. */
  locked?: boolean
  /** Zero data retention is on and keeps two models out of the list; one of them only needs an agreement. */
  zdr?: boolean
  /** With `zdr`: the open chat began under zero data retention, which is off by now. */
  zdrStarted?: boolean
}

export type WorkflowRequest = Pick<WorkflowRouteRequest, "action" | "sessionID" | "body">

const CODIUM = "vector-plan"
/** The lanes and the judge of the board's race. */
export const RACE_MODELS = [
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  { id: "gpt-6-1-sol-high", name: "GPT-6.1 Sol High" },
  { id: "gemini-4-argon", name: "Gemini 4 Argon" },
]

const ULTRA = { plan: "vector-200", name: "Ultra" }

const KEPT_OUT: ZdrStatus = {
  enabled: true,
  web: false,
  attested: [],
  forced: false,
  locked: false,
  held: [],
  problems: [],
  unreadable: [],
  legacy: [],
  review: { privacy: "standard", attested: [] },
  log: { directory: "/home/someone/.local/share/vector/local", retain_days: 30 },
  models: [
    {
      providerID: "vector",
      modelID: "openrouter/free",
      name: "Auto (free)",
      status: "not-available",
      refusal: "free-model",
    },
    {
      providerID: "anthropic",
      modelID: "claude-sonnet-5-5",
      name: "Claude Sonnet 5.5",
      status: "needs-agreement",
      refusal: "unattested-provider",
    },
  ],
}

const saved: WorkflowSaved[] = [
  {
    name: "release",
    title: "Release checklist",
    description: "Bumps versions, runs the packaging dry run, drafts the notes.",
    source: "repository",
    inputs: [{ name: "version", required: true }],
  },
  {
    name: "deps",
    title: "Dependency sweep",
    description: "Checks outdated packages and opens one pull request per group.",
    source: "user",
    inputs: [],
  },
  {
    // The board writes "docs". A Vector Playbook's name always starts with "vector-": that is how the app knows one.
    name: "vector-docs",
    title: "Docs drift check",
    description: "Finds docs pages that no longer match the code and drafts fixes.",
    source: "user",
    inputs: [],
  },
  {
    name: "docs",
    title: "Nightly docs check",
    description: "Checks every docs link and code sample each night.",
    source: "repository",
    inputs: [],
    issues: [{ path: "", message: "Input ‘branch’ has no default" }],
  },
]

const LONG = "Reproduce every packaging failure on macOS, Windows and Linux and write down what each one needs"
const lists = {
  empty: [],
  many: Array.from(
    { length: 24 },
    (_, index): WorkflowSaved => ({
      name: `sweep-${index + 1}`,
      title: `Sweep ${String(index + 1).padStart(2, "0")}`,
      description: "Checks one folder and drafts what it finds.",
      source: "user",
      inputs: [],
    }),
  ),
  long: [
    {
      name: "a-very-long-workflow-name-that-fills-the-whole-row-of-the-dialog",
      title: LONG,
      description: `${LONG}, then ${LONG.toLowerCase()}. ${"unbroken".repeat(14)}`,
      source: "repository",
      inputs: [
        { name: "platforms", description: "A list, as JSON", required: false, default: ["macos", "windows"] },
        { name: "branch", description: `Where the work starts. ${LONG}.`, required: true },
      ],
    },
  ] satisfies WorkflowSaved[],
}

const stage = (id: string, title: string, items: number) => ({
  id,
  title,
  phase: "",
  agent: "general",
  items,
  serial: false,
  writes: "",
  asks: [],
})

/** The board's plan. The engine adds each stage's model, place and asks (`engine`), which the board does not draw. */
const plan = (version: string): Plan => ({
  title: `Release checklist · ${version}`,
  stages: [
    stage("bump", "Bump versions in 6 packages", 1),
    stage("dry-run", "Run the packaging dry run on macOS and Windows", 2),
    stage("notes", "Draft the release notes from merged pull requests", 1),
  ],
  maxAgents: 4,
  concurrency: 2,
  steps: 160,
  perAgentSteps: 40,
  minutes: 30,
})

/** The board's plans of the two workflows that ask for nothing. */
const others: Record<string, Partial<Plan>> = {
  deps: {
    stages: [
      stage("find", "Find outdated packages in every workspace", 1),
      stage("open", "Open one pull request per package group", 2),
    ],
    maxAgents: 3,
    concurrency: 3,
  },
  "vector-docs": {
    stages: [
      stage("compare", "Compare the docs with pull requests merged since the last release", 1),
      stage("draft", "Draft fixes for the pages that drifted", 1),
    ],
    maxAgents: 2,
    concurrency: 1,
  },
}

const enginePlan = (version: string): Plan => {
  const base = plan(version)
  const [bump, dryRun, notes] = base.stages
  return {
    ...base,
    tokens: 2_000_000,
    usd: 5,
    stages: [
      {
        ...bump!,
        model: `${CODIUM}/claude-sonnet-5-5`,
        effort: "default",
        writes: "in this checkout, one at a time",
        asks: [],
      },
      {
        ...dryRun!,
        model: `${CODIUM}/gpt-6-1-sol-high`,
        effort: "high",
        writes: "each in its own worktree",
        asks: ["bash"],
      },
      {
        ...notes!,
        agent: "explore",
        model: `${CODIUM}/claude-haiku-5-5`,
        effort: "low",
        writes: "read only; verifier: read only",
        asks: [],
        verify: { agent: "review", maxRounds: 2 },
      },
    ] as Plan["stages"],
  }
}

const WARNING = {
  path: "/stages/0",
  message:
    "Codium: one request on claude-sonnet-5-5 with this prompt and a long answer is estimated at 2–5% of your month. Tool steps, added context and repeated items use more.",
}
const failure = (status: number, code: string, message: string, issues?: { path: string; message: string }[]) =>
  reply(status, { code, message, ...(issues ? { issues } : {}) })

function validate(options: Options, body: { name?: string; spec?: string; inputs?: Record<string, unknown> }) {
  if (options.check === "fails") return failure(500, "other", "The engine could not read this workflow.")
  if (options.check === "invalid")
    return {
      ok: false,
      issues: [
        { path: "/stages/1/agent", message: 'Agent "release" is unavailable. Permitted agents: general, explore.' },
      ],
      warnings: [],
    }
  if (body.spec) {
    const built = WorkflowPlan.build(body.spec, {
      agents: [
        { name: "general", allowed: true, writes: true },
        { name: "review", allowed: true, writes: false },
      ],
      source: "owner",
      cpus: 8,
      modelAllowed: () => true,
    })
    return { ok: built.ok, issues: built.issues, warnings: built.warnings, plan: built.plan }
  }
  const version = String(body.inputs?.version ?? "")
  const title = saved.find((item) => item.name === body.name)?.title
  const answer = options.engine ? enginePlan(version) : plan(version)
  return {
    ok: true,
    issues: [],
    warnings: options.engine ? [WARNING] : [],
    plan: version ? answer : { ...answer, ...others[body.name ?? ""], title: title ?? answer.title },
  }
}

export default function scenario(options: Options = {}): Scenario & { workflowRequests: WorkflowRequest[] } {
  const inner = sidebarScenario({ ...options, header: true })
  // The scenario's routes serve these same rows, so the mark goes on the row itself.
  if (options.zdrStarted)
    Object.assign(inner.mock.sessions.find((row) => row.id === inner.sessionID)!, {
      metadata: { "vector.zdr": { since: 1 } },
    })
  const workflowRequests: WorkflowRequest[] = []
  const provider = inner.mock.provider as { all: { models: Record<string, Record<string, unknown>> }[] }
  const [codium] = provider.all
  const like = codium!.models["claude-sonnet-5-5"]!
  return {
    ...inner,
    workflowRequests,
    setup: async (page, baseURL) => {
      await inner.setup?.(page, baseURL)
      if (!options.zdr) return
      await page.route(/\/zdr(?:\?|$)/, (route) => {
        if (route.request().method() !== "GET" || !["fetch", "xhr"].includes(route.request().resourceType()))
          return route.fallback()
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "access-control-allow-origin": "*" },
          body: JSON.stringify({ ...KEPT_OUT, enabled: !options.zdrStarted }),
        })
      })
    },
    mock: {
      ...inner.mock,
      provider: {
        ...provider,
        all: [
          {
            ...codium!,
            models: {
              ...codium!.models,
              ...Object.fromEntries(RACE_MODELS.map((model) => [model.id, { ...like, ...model }])),
              ...(options.locked
                ? { [RACE_MODELS[2]!.id]: { ...like, ...RACE_MODELS[2]!, codium: { locked: ULTRA } } }
                : {}),
            },
          },
        ],
      },
      capabilities: { backgroundSubagents: true, workflows: true, ...(options.zdr ? { zeroDataRetention: true } : {}) },
      workflow: (request) => {
        const body = (request.body ?? {}) as { name?: string; spec?: string; inputs?: Record<string, unknown> }
        if (request.method !== "GET")
          workflowRequests.push({ action: request.action, sessionID: request.sessionID, body })
        if (request.action === "saved") {
          if (options.saved === "error")
            return failure(500, "other", "Cannot list saved workflows: the folder is not readable.")
          return { workflows: options.saved ? lists[options.saved] : saved }
        }
        if (request.action === "validate") return validate(options, body)
        if (request.action !== "start") return undefined
        if (options.start === "busy") return failure(409, "busy", "The session is working.")
        if (options.start === "fails") return failure(429, "limit", "This conversation already runs a workflow.")
        const title = body.spec ? "Model race" : (saved.find((item) => item.name === body.name)?.title ?? "Workflow")
        return { runID: "ses_run", title, plan: plan("2.0.1") }
      },
    },
  }
}
