// What NewLayout (pages/layout-new.tsx) hands the Signature frame: its data and its openers. NewLayout stays the
// controller (it polls workspaces and runs, owns the drawers and dialogs); the frame only reads and calls. NewLayout
// is mounted once per window, so the bridge is one module-level value: provideShellBridge() in NewLayout,
// useShellBridge() anywhere (sidebar, header, places, overlays, commands).
import type { ServerConnection } from "@/context/server"
import { createSignal, onCleanup, type Accessor, type ComponentProps } from "solid-js"
import type { ModelSelectorModelState } from "@/components/dialog-select-model"
import type { WorkspaceNavigationItem } from "@/components/workspace-navigation"
import type { PendingUpdate } from "@/components/updater-action"
import type { TeamConversation } from "@/features/agents/agent-dashboard-model"
import type { AgentRuntime } from "@/features/agents/agent-runtime-copy"
import type { HostRow } from "@/features/agents/host-locally-model"
import type { ProgressStep } from "@/features/onboarding/onboarding"
import type { PullRequests } from "@/features/pull-requests/pull-requests"
import type { AgentTeam, ParallelWorkspaceRecord, SwarmRunRecord, TeamTopology } from "@/pages/layout-new"
import type { CollaborationShape } from "@/pages/layout-collaboration"
import type { RunModel } from "@/signature/screens/workflows/runs/model"
import type { WorkspaceMode } from "@/utils/workspace-mode"
import type { LocalStatus, VectorClient } from "@vectordevai/sdk/v2/client"

/** One value a screen reads and writes; NewLayout keeps it. */
export type Field<T> = { get: Accessor<T>; set(value: T): void }

/** The parts of a diff to merge: hunk ids, and whole files. */
export type MergeSelection = { hunkIds: string[]; files: string[] }

/** What was on screen: the desktop refuses when the work, or the branch a merge goes into, is another now. */
export type Expected = { diff?: string; branch?: string }

/**
 * What a person can do with an isolated agent workspace, by its id. Every call reports its own failure (a toast, or
 * `error`) and updates `parallelRecords`. None of them asks first: the screen does, before discard, merge and remove.
 */
export type WorkspaceActions = {
  /** The last failure of a workspace, a run or the launcher; "" when there is none. */
  error: Accessor<string>
  clearError(): void
  /** A merge, a commit, a pull request or a launch is under way. */
  busy: Accessor<boolean>
  /** The workspace the review sheet shows. */
  selected: Accessor<ParallelWorkspaceRecord | undefined>
  select(id: string): void
  /** Reads the workspace again with its diff, which the desktop computes only then. False when that failed. */
  refresh(id: string): Promise<boolean>
  stop(id: string): Promise<void>
  /** Runs a finished agent's task once more in its workspace. Its chat, when on screen, gives way to the new one. */
  run(id: string): Promise<void>
  /** Merges into the main working tree; with a message it commits there too. */
  merge(id: string, commitMessage?: string, expected?: Expected): Promise<void>
  mergeSelection(id: string, selection: MergeSelection, expected?: Expected): Promise<void>
  discard(id: string): Promise<void>
  /** The review sheet that `open.review` shows is on screen. Closing it leaves the page under it as it is. */
  reviewing: Accessor<boolean>
  closeReview(): void
  /**
   * Takes a finished workspace off the list and deletes its copy. `question`: what the desktop asked about files that
   * would go, as it is on screen at this press.
   */
  remove(id: string, question?: string): Promise<void>
  pullRequest(id: string, expected?: Pick<Expected, "diff">): Promise<void>
  /** The branch checked out now where a merge goes; undefined without Git. Rejects when it cannot be read. */
  branch(id: string): Promise<string | undefined>
  /** The main working tree's own diff, to set beside the agent's. Reads only. */
  mainDiff(id: string): Promise<string>
  /** The unsent message to an agent that runs on the person's own tools. */
  draft(id: string): string
  setDraft(id: string, text: string): void
  sendDraft(id: string): Promise<void>
  /** Sends the failed checks back to that agent. */
  fix(id: string): Promise<void>
  /** A message or a fix is being sent. */
  sending: Accessor<boolean>
  setModel(id: string, model: string | undefined): Promise<void>
}

/** The same for coordinated runs. */
export type RunActions = {
  /** The drawer that `open.coordinatedRuns` shows is on screen, and closing it. */
  showing: Accessor<boolean>
  hide(): void
  selected: Accessor<SwarmRunRecord | undefined>
  select(id: string): void
  stopping(id: string): boolean
  stop(id: string): Promise<void>
  resume(id: string): Promise<void>
  merge(id: string, expected?: Pick<Expected, "branch">): Promise<void>
  mergeSelection(id: string, selection: MergeSelection, expected?: Pick<Expected, "branch">): Promise<void>
  discard(id: string): Promise<void>
  /** As `workspaces.branch`: where the run's merge goes. */
  branch(id: string): Promise<string | undefined>
  /** The branch the run's work started from; undefined when the desktop has none. Rejects when it cannot be read. */
  startBranch(id: string): Promise<string | undefined>
}

/** The agent launcher's form. `error` and `busy` are the workspaces' own. */
export type LauncherForm = {
  /** Where its agents and runs work, and whose models they take: this computer, whichever server is open. */
  server: Accessor<ServerConnection.Any | undefined>
  /** One agent, or a coordinated run. */
  mode: Field<"agent" | "swarm">
  name: Field<string>
  prompt: Field<string>
  /** What the agent runs on: Vector, or one of the person's own tools. */
  runtime: Field<AgentRuntime>
  runtimeLabel(runtime: AgentRuntime): string
  /** The chosen runtime can start now. */
  runtimeReady: Accessor<boolean>
  /** Every tool Vector can start on this computer, with its state. */
  hosts: Accessor<HostRow[]>
  /** Why none of them starts: Vector Local or zero data retention on this computer, where they run. */
  hostsOff: {
    status: Accessor<LocalStatus | undefined>
    client: Accessor<VectorClient | undefined>
    zdr: Accessor<string | undefined>
  }
  checkHosts(): Promise<void>
  /** Opens the dialog that chooses, installs or signs in to one of them. */
  openHosts(): Promise<void>
  /** Vector's own models: false until a provider is connected. */
  providerReady: Accessor<boolean>
  /** What a Vector agent goes without: what the person set up (unusedByAgents), and `settings` of the repository's own. */
  unused: Accessor<{ servers: readonly string[]; plugins: boolean; settings: boolean }>
  /** The model of a coordinated run and of a Vector agent; `hostModel` is the chosen tool's own. */
  model: ModelSelectorModelState
  hostModel: ModelSelectorModelState
  /** The same work in every ready runtime, side by side. */
  compare: Field<boolean>
  compareRuntimes: Accessor<AgentRuntime[]>
  /** Coordinated runs. */
  strategy: Field<"economy" | "balanced" | "quality">
  /** The run uses the chosen model alone. Otherwise Vector plans and routes over `runModels` too. */
  onlyModel: Field<boolean>
  /** The other connected models a run may use beside the chosen one. */
  runModels: Accessor<RunModel[]>
  maxAgents: Field<number>
  concurrency: Field<number>
  /** Working alone, in one shared copy, or in the main working tree. */
  sharing: Field<TeamTopology>
  sharingAvailable: Accessor<boolean>
  /** The open groups an agent can join, and the one chosen. */
  groups: Accessor<AgentTeam[]>
  group: Field<string | undefined>
  /** Who may message whom. */
  roster: Accessor<{ id: string; name: string; pending: boolean }[]>
  pairing: Field<CollaborationShape>
  coordinator: Field<string | undefined>
  /** Keys from collaborationLinkKey(). */
  links: Field<string[]>
  /** Agents at work once this launch starts, and this computer's cores (0 when unknown). */
  total: Accessor<number>
  cores: Accessor<number>
  /** Why nothing starts for the session on screen, whatever is chosen. */
  off: Accessor<string | undefined>
  /** The form can be sent. */
  canLaunch: Accessor<boolean>
  launch(): Promise<void>
}

export type ShellBridge = {
  /** Isolated agent workspaces of the open repository, polled by NewLayout. */
  parallelRecords: Accessor<ParallelWorkspaceRecord[]>
  /** The desktop has said which agents there are, or could not. */
  recordsRead: Accessor<boolean>
  /** Coordinated runs (swarms). */
  swarmRuns: Accessor<SwarmRunRecord[]>
  coordinatedRuns: Accessor<{ total: number; running: number }>
  /** Today's sidebar items for agent workspaces (main agent plus isolated ones). */
  workspaceItems: Accessor<WorkspaceNavigationItem[]>
  workspaceMode: Accessor<WorkspaceMode>
  projectName: Accessor<string | undefined>
  macDesktop: Accessor<boolean>
  update: {
    pending: () => PendingUpdate | undefined
    install: () => void
    runningAgents: () => number | Promise<number>
  }
  workspaces: WorkspaceActions
  runs: RunActions
  launcher: LauncherForm
  /** What agents that share their work have written to each other. Read when asked, not on the poll. */
  conversations: { list: Accessor<TeamConversation[]>; refresh(): Promise<void> }
  /** What today's Pull Requests panel is given: running a review, reading changes, applying a fix, asking the agent. */
  review: Omit<ComponentProps<typeof PullRequests>, "open" | "onClose" | "projectPath">
  /** The folder every one of these works in. A task in a worktree has its own; undefined when none is known. */
  reviewFolder: Accessor<string | undefined>
  /**
   * The repository the open session or draft belongs to; undefined when none is open, while it is not known, and once
   * its folder is gone from this computer. Undefined as well while it is on another server than the one in use.
   */
  repository: Accessor<string | undefined>
  /** Whether a session, a draft or an agent workspace is open, or covered by the place on screen. */
  taskOpen: Accessor<boolean>
  /**
   * Where that session or draft is when it is on another server than the one in use, also once that server was removed
   * from the list. Only for what goes to that server (settings/server-scope.tsx): the same path here is another folder.
   */
  elsewhere: Accessor<{ server: ServerConnection.Key; repository?: string; directory?: string } | undefined>
  /** The repository the person worked in last, whatever is open now; undefined once its folder is gone. */
  lastRepository: Accessor<string | undefined>
  /** The folder that session runs in, when it may be an agent workspace apart from the repository. */
  sessionDirectory: Accessor<string | undefined>
  /**
   * `loading` or `failed` while the task is an agent workspace whose folder is not known: `sessionDirectory` is
   * undefined then, and the repository must not stand in for it.
   */
  sessionDirectoryState: Accessor<"known" | "loading" | "failed">
  gettingStarted: { steps: Accessor<ProgressStep[]>; done: Accessor<number>; dismiss(): void }
  /** The openers. Each goes through its door (doors.ts): the new place or overlay when there is one, else today's. */
  open: {
    home(): void
    /** `worktree: "create"` starts the draft in a new workspace of its repository. */
    newSession(input?: { worktree?: "create" }): void
    /** Starts the draft on this host of the sidebar, by its key, and gives the draft's id once there is one. */
    sessionOn(host: string): string | undefined
    /** Chooses folders on this host of the sidebar, else on the connected one, and opens a draft in the first. */
    folder(host?: string): void
    find(): void
    /** The agent launcher (new isolated workspace). */
    launcher(): void
    coordinatedRuns(): void
    /** The review sheet of an agent workspace. */
    review(workspaceID: string): void
    workspace(workspaceID: string): void
    /** Coordinated runs, at this one. */
    run(runID: string): void
    mainAgent(): void
    agentMode(): void
    codeEditor(): void
    agentDashboard(): void
    vectorscope(): void
    browser(): void
    mcp(): void
    plugins(): void
    help(): void
    reportBug(): void
    gettingStarted(): void
    tour(): void
    /** `page` is a Settings page id ("usage", "shortcuts"). */
    settings(page?: string): void
    account(): void
  }
}

const noop = () => {}
const idle = async () => {}
const field = <T,>(value: T): Field<T> => ({ get: () => value, set: noop })
const noModel: ModelSelectorModelState = { list: () => [], visible: () => false, current: () => undefined, set: noop }
const empty: ShellBridge = {
  parallelRecords: () => [],
  recordsRead: () => true,
  swarmRuns: () => [],
  coordinatedRuns: () => ({ total: 0, running: 0 }),
  workspaceItems: () => [],
  workspaceMode: () => "agent",
  projectName: () => undefined,
  macDesktop: () => false,
  update: { pending: () => undefined, install: noop, runningAgents: () => 0 },
  workspaces: {
    error: () => "",
    clearError: noop,
    busy: () => false,
    selected: () => undefined,
    select: noop,
    refresh: async () => false,
    stop: idle,
    run: idle,
    merge: idle,
    mergeSelection: idle,
    discard: idle,
    reviewing: () => false,
    closeReview: noop,
    remove: idle,
    pullRequest: idle,
    branch: async () => undefined,
    mainDiff: async () => "",
    draft: () => "",
    setDraft: noop,
    sendDraft: idle,
    fix: idle,
    sending: () => false,
    setModel: idle,
  },
  runs: {
    showing: () => false,
    hide: noop,
    selected: () => undefined,
    select: noop,
    stopping: () => false,
    branch: async () => undefined,
    startBranch: async () => undefined,
    stop: idle,
    resume: idle,
    merge: idle,
    mergeSelection: idle,
    discard: idle,
  },
  launcher: {
    server: () => undefined,
    mode: field<"agent" | "swarm">("agent"),
    name: field(""),
    prompt: field(""),
    runtime: field<AgentRuntime>("vector"),
    runtimeLabel: (runtime) => runtime,
    runtimeReady: () => false,
    hosts: () => [],
    hostsOff: { status: () => undefined, client: () => undefined, zdr: () => undefined },
    checkHosts: idle,
    openHosts: idle,
    providerReady: () => false,
    unused: () => ({ servers: [], plugins: false, settings: false }),
    model: noModel,
    hostModel: noModel,
    compare: field(false),
    compareRuntimes: () => [],
    strategy: field<"economy" | "balanced" | "quality">("balanced"),
    onlyModel: field(false),
    runModels: () => [],
    maxAgents: field(8),
    concurrency: field(4),
    sharing: field<TeamTopology>("isolated"),
    sharingAvailable: () => false,
    groups: () => [],
    group: field<string | undefined>(undefined),
    roster: () => [],
    pairing: field<CollaborationShape>("all"),
    coordinator: field<string | undefined>(undefined),
    links: field<string[]>([]),
    total: () => 0,
    cores: () => 0,
    off: () => undefined,
    canLaunch: () => false,
    launch: idle,
  },
  conversations: { list: () => [], refresh: idle },
  review: { onReview: async () => undefined },
  reviewFolder: () => undefined,
  repository: () => undefined,
  taskOpen: () => false,
  elsewhere: () => undefined,
  lastRepository: () => undefined,
  sessionDirectory: () => undefined,
  sessionDirectoryState: () => "known",
  gettingStarted: { steps: () => [], done: () => 0, dismiss: noop },
  open: {
    home: noop,
    newSession: noop,
    sessionOn: () => undefined,
    folder: noop,
    find: noop,
    launcher: noop,
    coordinatedRuns: noop,
    review: noop,
    workspace: noop,
    run: noop,
    mainAgent: noop,
    agentMode: noop,
    codeEditor: noop,
    agentDashboard: noop,
    vectorscope: noop,
    browser: noop,
    mcp: noop,
    plugins: noop,
    help: noop,
    reportBug: noop,
    gettingStarted: noop,
    tour: noop,
    settings: noop,
    account: noop,
  },
}

const [current, setCurrent] = createSignal<ShellBridge>()

/** Called once by NewLayout. */
export function provideShellBridge(bridge: ShellBridge) {
  setCurrent(() => bridge)
  onCleanup(() => setCurrent((value) => (value === bridge ? undefined : value)))
}

/** NewLayout's bridge, or one that does nothing (fixtures, tests, before NewLayout mounts). */
export function useShellBridge(): ShellBridge {
  return current() ?? empty
}

/** True once NewLayout has provided the bridge. */
export const shellBridgeReady = () => current() !== undefined
