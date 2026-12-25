// The Workflows board's runs (U26A): two open agent workspaces, three coordinated runs and the coding agents of this
// computer. They come from the desktop bridge, so this puts a fake one on the page. It keeps its own records, writes
// down every call, and starts, merges and pushes nothing.

import type { Page } from "@playwright/test"
import { ExternalAgent } from "@vectordevai/schema/external-agent"
import baseScenario, { minutes, projects, WARN_ID, type Scenario, type ScenarioOptions } from "./base"
import { withHeader } from "./header"

export type WorkflowRunsOptions = ScenarioOptions & {
  /** "none" has the workspaces and no run; "over" a discarded run, which the drawer does not list, and a failed one. */
  runs?: "all" | "none" | "over"
  /** The groups an agent can join: one named after the first run, or none. */
  groups?: "one" | "none"
  /** This desktop has no way to share a checkout. */
  alone?: boolean
  /** Every run action, create, launch and the check for agents wait until `window.workflowRuns.release()`. */
  hold?: boolean
  /** Creating an agent or a run fails with this. */
  refuse?: string
  /** A new agent is made, but its start fails with this. */
  refuseStart?: string
  /** A new agent has no session of its own until a moment after its start, as the desktop does. */
  slowStart?: boolean
  /** The folder and session of a new agent that works in a plain copy, as from a repository with uncommitted changes. */
  copy?: { folder: string; session: string }
  /** Two agents of a group share that copy already, and one of them was discarded: where it stands in the list. */
  discarded?: "first" | "last"
  /** An agent that failed with nothing changed is in that copy: alone, or with another of its group. */
  failed?: "alone" | "shared"
  /** The open workspaces are the person's own agents, not workers of a run. */
  own?: boolean
  /** Codium Auto is the only model there is, so a run has no other to choose from. */
  oneModel?: boolean
  /** A worker of the failed run was sent more work in its own chat. */
  busyWorker?: boolean
  /** Why "Settings search fix" failed, as the desktop writes it. */
  reason?: string
  /** Stop, Resume, Discard and Merge fail with this. */
  refuseRun?: string
  /** The branch every run's work started from, as the folder it is put together in says. */
  startBranch?: string
  /** Saving who may message whom fails. */
  refusePairing?: boolean
  cores?: number
}

// The desktop's own records (packages/desktop/src/preload/types.ts), as far as these samples vary them.
type RunStatus = "planning" | "running" | "needs review" | "failed" | "canceled" | "merged" | "discarded"
type Task = ReturnType<typeof task>
type RunInput = {
  id: string
  name: string
  objective: string
  status: RunStatus
  currentStep: string
  progress: number
  tasks: Task[]
  createdAt?: string
  updatedAt?: string
  completedAt?: string
  changedFiles?: string[]
  diff?: string
}

const directory = projects[0]!.directory
const at = (ago: number) => new Date(minutes(ago)).toISOString()

/** A one-file diff with this many added and removed lines. */
const diff = (file: string, added: number, removed: number) =>
  [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${removed} +1,${added} @@`,
    ...Array.from({ length: removed }, (_, index) => `-  before(${index})`),
    ...Array.from({ length: added }, (_, index) => `+  after(${index})`),
  ].join("\n")

const workspace = (input: {
  id: string
  name: string
  files: string[]
  added: number
  removed: number
  ago: number
  action: string
  /** The session of the base scenario this workspace runs in. */
  session: string
  /** A finished run's worker: its changes are already in the run's own result. */
  merged?: string
}) => ({
  id: input.id,
  name: input.name,
  taskPrompt: input.name,
  runtime: "vector",
  provider: "vector-plan",
  model: "vector/codium-auto",
  sourcePath: directory,
  parentSessionId: input.merged ? `swarm:${input.merged}` : WARN_ID,
  agentSessionId: input.session,
  isolatedPath: `${directory}-agents/${input.id}`,
  isolation: "git-worktree",
  gitBranch: `agent/${input.id}`,
  swarmRunId: input.merged ?? "run_menu",
  swarmRole: "worker",
  status: input.merged ? "merged" : "editing",
  progress: input.merged ? 100 : 50,
  lastAction: input.action,
  createdAt: at(input.ago),
  lastActivityAt: at(0),
  changedFilesCount: input.files.length,
  riskLevel: "low",
  estimatedCost: "",
  finalSummary: "",
  mergeState: input.merged ? "merged" : "none",
  logs: [] as string[],
  terminalOutput: [],
  browserResults: [],
  changedFiles: input.files,
  diff: diff(input.files[0]!, input.added, input.removed),
})

export const workspaces = () => [
  workspace({
    id: "ws_swarm2",
    name: "Swarm worker 2",
    files: ["packages/ui/src/menu.tsx", "packages/ui/src/menu.css", "packages/ui/src/focus.ts"],
    added: 142,
    removed: 18,
    ago: 12,
    action: "Editing menu.tsx",
    session: "ses_swarm2",
  }),
  workspace({
    id: "ws_recheck",
    name: "Recheck keyboard focus across menu reads",
    files: ["packages/ui/src/popover.tsx", "packages/ui/src/popover.css"],
    added: 36,
    removed: 9,
    ago: 11,
    action: "Reading popover.tsx",
    session: "ses_recheck",
  }),
  workspace({
    id: "ws_windows",
    name: "Windows packaging limit · Raise the Windows limit and keep macOS as it is",
    files: ["scripts/package-check.ts"],
    added: 4,
    removed: 2,
    ago: 30,
    action: "Changed 2 files",
    session: "ses_packaging",
    merged: "run_windows",
  }),
  workspace({
    id: "ws_search_index",
    name: "Settings search fix · Index rows inside collapsed sections",
    files: ["packages/app/src/settings-search.ts"],
    added: 12,
    removed: 3,
    ago: 45,
    action: "Changed settings-search.ts",
    session: "ses_installer",
    merged: "run_search",
  }),
  workspace({
    id: "ws_search_tests",
    name: "Settings search fix · Run the search tests",
    files: ["packages/app/src/search.test.ts"],
    added: 20,
    removed: 1,
    ago: 20,
    action: "2 tests failed in search.test.ts",
    session: "ses_installer",
    merged: "run_search",
  }),
]

const task = (
  id: string,
  title: string,
  role: "explore" | "implement" | "test" | "review",
  status: "complete" | "running" | "planned" | "failed",
  lastAction: string,
  workspaceId?: string,
) => ({
  id,
  title,
  prompt: title,
  role,
  dependsOn: [] as string[],
  fileHints: [],
  provider: "vector-plan",
  model: "vector/codium-auto",
  status,
  lastAction,
  changedFilesCount: 0,
  riskLevel: "low",
  summary: "",
  ...(workspaceId ? { workspaceId } : {}),
})

const run = (input: RunInput) => ({
  sourcePath: directory,
  parentSessionId: WARN_ID,
  strategy: "balanced",
  maxAgents: 8,
  maxConcurrency: 4,
  modelPool: [{ provider: "vector-plan", model: "vector/codium-auto" }],
  plannerProvider: "vector-plan",
  plannerModel: "vector/codium-auto",
  planSummary: "",
  createdAt: at(14),
  updatedAt: at(1),
  changedFiles: [] as string[],
  diff: "",
  riskLevel: "low",
  summary: "",
  logs: [] as string[],
  ...input,
})

export const OBJECTIVE =
  "Make every menu reachable and usable with the keyboard alone. Keep the visual design as it is."

export const runs = () => [
  run({
    id: "run_menu",
    name: "Menu keyboard pass",
    objective: OBJECTIVE,
    status: "running",
    progress: 62,
    currentStep: "Swarm worker 2: editing menu.tsx",
    tasks: [
      task("menu_1", "Map every menu’s keyboard path", "explore", "complete", "Found 9 menus"),
      task("menu_2", "Fix focus order in menu.tsx", "implement", "running", "Editing menu.tsx", "ws_swarm2"),
      task(
        "menu_3",
        "Recheck keyboard focus across menu reads",
        "implement",
        "running",
        "Reading popover.tsx",
        "ws_recheck",
      ),
      task("menu_4", "Add focus tests", "test", "planned", "Starts when both fixes are done"),
      task("menu_5", "Review the merged result", "review", "planned", "Starts when the tests pass"),
    ],
  }),
  run({
    id: "run_windows",
    name: "Windows packaging limit",
    objective: "Give the packaging dry run a Windows-sized limit and prove it on the Windows runner.",
    status: "needs review",
    progress: 100,
    currentStep: "Ready to merge",
    createdAt: at(40),
    updatedAt: at(6),
    completedAt: at(6),
    changedFiles: ["scripts/package-check.ts"],
    diff: diff("scripts/package-check.ts", 4, 2),
    tasks: [
      task(
        "win_1",
        "Find where the dry run sets its size limit",
        "explore",
        "complete",
        "Found the limit in package-check.ts",
      ),
      task(
        "win_2",
        "Raise the Windows limit and keep macOS as it is",
        "implement",
        "complete",
        "Changed 2 files",
        "ws_windows",
      ),
      task("win_3", "Run the packaging dry run on Windows", "test", "complete", "Passed in 6m 12s"),
      task("win_4", "Review the merged result", "review", "complete", "No findings"),
    ],
  }),
  run({
    id: "run_search",
    name: "Settings search fix",
    objective: "Make Settings search find rows inside collapsed sections.",
    status: "failed",
    progress: 40,
    currentStep: "2 tests failed in search.test.ts",
    createdAt: at(50),
    updatedAt: at(8),
    completedAt: at(8),
    tasks: [
      task(
        "search_1",
        "Find why search skips collapsed sections",
        "explore",
        "complete",
        "Found the filter in settings-search.ts",
      ),
      task(
        "search_2",
        "Index rows inside collapsed sections",
        "implement",
        "complete",
        "Changed settings-search.ts",
        "ws_search_index",
      ),
      task("search_3", "Run the search tests", "test", "failed", "2 tests failed in search.test.ts", "ws_search_tests"),
      task("search_4", "Fix what the tests found", "implement", "planned", "Did not start"),
      task("search_5", "Review the merged result", "review", "planned", "Did not start"),
    ],
  }),
]

const group = () => ({
  id: "group_menu",
  name: "Menu keyboard pass",
  topology: "collaborative",
  sourcePath: directory,
  parentSessionId: WARN_ID,
  sharedPath: `${directory}-agents/group_menu`,
  memberIds: ["ws_swarm2", "ws_recheck"],
  createdAt: at(14),
  messages: [],
})

// The first agents of the catalog, in the three states the board draws.
const chat = ExternalAgent.catalog.filter((agent) => agent.tier === "chat")
const detections = [
  { state: "ready", installed: true, signedIn: true, version: "2.1.0" },
  { state: "signed-out", installed: true, signedIn: false },
  { state: "not-installed", installed: false },
].flatMap((fields, index) => {
  const agent = chat[index]
  return agent
    ? [{ id: agent.id, name: agent.name, cli: agent.binaries[0]?.name ?? agent.id, tier: agent.tier, ...fields }]
    : []
})
export const READY_AGENT = chat[0]!
export const SIGNED_OUT_AGENT = chat[1]!

export type FakeRuns = {
  calls: () => { method: string; input?: unknown }[]
  release: () => void
  change: (id: string, patch: { progress?: number }) => void
}

const given = (options: WorkflowRunsOptions) => {
  if (options.runs === "none") return []
  if (options.runs !== "over") return runs()
  return runs().flatMap((item) => {
    if (item.id === "run_windows") return [{ ...item, status: "discarded" as const }]
    return item.id === "run_search" ? [item] : []
  })
}

/** Puts the fake desktop bridge on the page, before the app loads. */
export async function installRuns(page: Page, options: WorkflowRunsOptions = {}) {
  await page.addInitScript(
    (input) => {
      Object.defineProperty(navigator, "hardwareConcurrency", { configurable: true, get: () => input.cores })
      const calls: { method: string; input?: unknown }[] = []
      const held = Promise.withResolvers<void>()
      const note = async (method: string, value?: unknown, wait = false) => {
        calls.push({ method, input: structuredClone(value) })
        if (wait && input.hold) await held.promise
      }
      const runs = input.runs
      const spaces = input.workspaces
      const groups = input.groups
      const change = (id: string, patch: Partial<(typeof runs)[number]>) => {
        const run = runs.find((item) => item.id === id)
        if (!run) throw new Error(`no run ${id}`)
        Object.assign(run, patch, { updatedAt: new Date().toISOString() })
        return structuredClone(run)
      }
      const changeSpace = async (method: string, id: string, patch: Partial<(typeof spaces)[number]>) => {
        await note(`workspace.${method}`, id)
        const space = spaces.find((item) => item.id === id)
        if (!space) throw new Error(`no workspace ${id}`)
        Object.assign(space, patch, { updatedAt: new Date().toISOString() })
        return structuredClone(space)
      }
      const act = async (method: string, id: string, patch: Parameters<typeof change>[1], value: unknown = id) => {
        await note(`run.${method}`, value, true)
        if (input.refuseRun) throw new Error(input.refuseRun)
        return change(id, patch)
      }
      const swarmOrchestrator = {
        list: async () => structuredClone(runs),
        create: async (value: { name?: string; prompt?: string; objective?: string }) => {
          await note("run.create", value, true)
          if (input.refuse) throw new Error(input.refuse)
          const run = {
            ...structuredClone(input.template),
            id: "run_new",
            name: value.name || "New run",
            status: "planning" as const,
            progress: 0,
            currentStep: "Planning the work",
            tasks: [],
          }
          runs.unshift(run)
          return structuredClone(run)
        },
        stop: (id: string) => act("stop", id, { status: "canceled", currentStep: "Stopped by you" }),
        // As the desktop: what is not done is planned again, and the log says when.
        resume: (id: string) => {
          const run = runs.find((item) => item.id === id)
          return act("resume", id, {
            status: "running",
            currentStep: "Running again",
            completedAt: undefined,
            logs: [...(run?.logs ?? []), `${new Date().toISOString()}  Swarm resumed by the user.`],
            tasks: run?.tasks.map((task) =>
              task.status === "complete" ? task : { ...task, status: "planned" as const, lastAction: "Ready to retry" },
            ),
          })
        },
        merge: async (id: string, _force?: boolean, expected?: unknown) => {
          await note("run.merge.expected", expected)
          const summary = "Merged 2 changed files into the repository. Not merged and too large to copy: data/big.db."
          return act("merge", id, { status: "merged", currentStep: "Merged", summary })
        },
        mergeSelection: (id: string, selection: unknown) =>
          act("mergeSelection", id, { status: "merged", currentStep: "Merged" }, { id, selection }),
        discard: (id: string) => act("discard", id, { status: "discarded", currentStep: "Discarded" }),
      }
      const parallelWorkspaces = {
        // As the desktop: a task's own workspaces, or one run's workers for the scope `swarm:<run>`.
        list: async (scope?: { parentSessionId?: string }) => {
          await note("workspace.list")
          const parent = scope?.parentSessionId
          // As the desktop: the folder a run is put together in is listed under the run, never under the task.
          const run = runs.find((item) => parent === `swarm:${item.id}`)
          const staging = {
            ...spaces[0]!,
            id: `staging_${run?.id}`,
            parentSessionId: parent,
            swarmRunId: run?.id,
            swarmRole: "coordinator",
            sourceBranch: input.startBranch,
          }
          if (run && input.startBranch)
            return structuredClone([...spaces.filter((space) => space.parentSessionId === parent), staging])
          return structuredClone(parent ? spaces.filter((space) => space.parentSessionId === parent) : spaces)
        },
        refresh: async (id: string) => structuredClone(spaces.find((item) => item.id === id)),
        create: async (value: { name?: string; parentSessionId?: string }) => {
          await note("workspace.create", value, true)
          if (input.refuse) throw new Error(input.refuse)
          const record = {
            ...structuredClone(spaces[0]!),
            id: `ws_new_${calls.length}`,
            name: value.name || "New agent",
            parentSessionId: value.parentSessionId ?? spaces[0]!.parentSessionId,
            ...(input.copy
              ? {
                  isolation: "copy" as const,
                  isolatedPath: input.copy.folder,
                  agentSessionId: input.copy.session,
                }
              : {}),
            ...(input.slowStart ? { agentSessionId: undefined as unknown as string } : {}),
            swarmRunId: "",
            swarmRole: "",
            changedFilesCount: 0,
            changedFiles: [],
            diff: "",
          }
          spaces.push(record)
          return structuredClone(record)
        },
        run: async (id: string) => {
          await note("workspace.run", id)
          if (input.refuseStart) throw new Error(input.refuseStart)
          if (input.slowStart)
            setTimeout(() => {
              const started = spaces.find((item) => item.id === id)
              if (started) Object.assign(started, { agentSessionId: "ses_swarm2", revision: 1 })
            }, 1_500)
          return structuredClone(spaces.find((item) => item.id === id))
        },
        stop: async (id: string) => changeSpace("stop", id, { status: "canceled" }),
        merge: async (id: string) => changeSpace("merge", id, { mergeState: "merged" }),
        mergeSelection: async (id: string) => changeSpace("mergeSelection", id, { mergeState: "merged" }),
        discard: async (id: string) => changeSpace("discard", id, { mergeState: "discarded" }),
        // As the desktop: what is left is the answer.
        remove: async (id: string) => {
          await note("workspace.remove", id)
          spaces.splice(
            spaces.findIndex((item) => item.id === id),
            1,
          )
          return structuredClone(spaces)
        },
        mainDiff: async () => structuredClone(spaces[0]!.diff),
      }
      const agentTeams = {
        list: async () => structuredClone(groups),
        get: async (id: string) => structuredClone(groups.find((item) => item.id === id)),
        create: async (value: { name: string; topology: "collaborative" | "shared-main" }) => {
          await note("group.create", value)
          const created = { ...structuredClone(input.group), ...value, id: "group_new", memberIds: [] as string[] }
          groups.push(created)
          return structuredClone(created)
        },
        addMember: async (id: string, workspaceId: string) => {
          await note("group.addMember", { id, workspaceId })
          const found = groups.find((item) => item.id === id)
          found?.memberIds.push(workspaceId)
          return structuredClone(found)
        },
        getGraph: async () => ({ explicit: false, graph: { links: [] } }),
        setGraph: async (id: string, graph: unknown) => {
          await note("group.setGraph", { id, graph })
          return input.refusePairing ? { ok: false, errors: ["No such member."] } : { ok: true, errors: [] }
        },
      }
      const externalAgents = {
        detect: async (value?: unknown) => {
          await note("agents.detect", value, (value as { refresh?: boolean } | undefined)?.refresh === true)
          return structuredClone(input.detections)
        },
        commands: async (id: string) => ({
          id,
          platform: "darwin",
          docsUrl: "https://example.invalid",
          install: [],
        }),
        models: async (id: string) => ({ id, source: "catalog", models: [] }),
        launchTerminal: async (value: unknown) => {
          await note("agents.launchTerminal", value)
          throw new Error("The fake starts no agent.")
        },
      }
      Object.defineProperty(window, "api", {
        configurable: true,
        value: { parallelWorkspaces, swarmOrchestrator, externalAgents, ...(input.alone ? {} : { agentTeams }) },
      })
      Object.defineProperty(window, "workflowRuns", {
        configurable: true,
        value: { calls: () => calls, release: () => held.resolve(), change },
      })
    },
    {
      runs: given(options).map((item) =>
        item.id === "run_search" && options.reason ? { ...item, error: options.reason } : item,
      ),
      template: runs()[0]!,
      workspaces: [
        ...workspaces().map((item) => {
          if (options.own) return { ...item, swarmRunId: "", swarmRole: "" }
          if (!options.busyWorker || item.id !== "ws_search_tests") return item
          return { ...item, agentSessionId: "ses_swarm2", status: "needs review", mergeState: "none" }
        }),
        ...sharing(options),
      ],
      groups: options.groups === "none" ? [] : [group()],
      group: group(),
      detections,
      alone: options.alone === true,
      hold: options.hold === true,
      refuse: options.refuse ?? "",
      refuseStart: options.refuseStart ?? "",
      slowStart: options.slowStart === true,
      copy: options.copy,
      refuseRun: options.refuseRun ?? "",
      startBranch: options.startBranch ?? "",
      refusePairing: options.refusePairing === true,
      cores: options.cores ?? 12,
    },
  )
}

function sharing(options: WorkflowRunsOptions) {
  if (!options.copy || !(options.discarded || options.failed)) return []
  const open = {
    ...workspaces()[0]!,
    id: "ws_sharing",
    name: "Fix the footer links",
    isolation: "copy",
    isolatedPath: options.copy.folder,
    agentSessionId: options.copy.session,
    swarmRunId: "",
    swarmRole: "",
  }
  const gone = {
    ...open,
    id: "ws_discarded",
    name: "Try another footer",
    agentSessionId: "ses_discarded",
    mergeState: "discarded",
  }
  const failed = {
    ...open,
    id: "ws_failed",
    name: "Try the footer in a grid",
    agentSessionId: "ses_failed",
    status: "failed",
    changedFilesCount: 0,
    changedFiles: [],
    diff: "",
  }
  if (options.failed) return options.failed === "alone" ? [failed] : [open, failed]
  return options.discarded === "first" ? [gone, open] : [open, gone]
}

export default function scenario(options: WorkflowRunsOptions = {}): Scenario {
  const base = withHeader(baseScenario(options), options)
  const provider = base.mock.provider as { all: { models: Record<string, unknown> }[] }
  const one = {
    ...provider,
    all: provider.all.map((item) => ({ ...item, models: Object.fromEntries(Object.entries(item.models).slice(0, 1)) })),
  }
  return {
    ...base,
    mock: options.oneModel ? { ...base.mock, provider: one } : base.mock,
    setup: async (page, baseURL) => {
      await base.setup?.(page, baseURL)
      await installRuns(page, options)
    },
  }
}
