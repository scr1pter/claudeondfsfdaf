// What NewLayout (pages/layout-new.tsx) hands the Signature frame: its data and its openers. NewLayout stays the
// controller (it polls workspaces and runs, owns the drawers and dialogs); the frame only reads and calls. NewLayout
// is mounted once per window, so the bridge is one module-level value: provideShellBridge() in NewLayout,
// useShellBridge() anywhere (sidebar, header, places, commands). No later unit edits layout-new.tsx.
import { createSignal, onCleanup, type Accessor } from "solid-js"
import type { WorkspaceNavigationItem } from "@/components/workspace-navigation"
import type { PendingUpdate } from "@/components/updater-action"
import type { ParallelWorkspaceRecord, SwarmRunRecord } from "@/pages/layout-new"
import type { WorkspaceMode } from "@/utils/workspace-mode"

export type ShellBridge = {
  /** Isolated agent workspaces of the open repository, polled by NewLayout. */
  parallelRecords: Accessor<ParallelWorkspaceRecord[]>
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
  open: {
    home(): void
    newSession(): void
    find(): void
    /** The agent launcher (new isolated workspace). */
    launcher(): void
    coordinatedRuns(): void
    /** The review sheet of an agent workspace. */
    review(workspaceID: string): void
    workspace(workspaceID: string): void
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
    settings(): void
    account(): void
  }
}

const noop = () => {}
const empty: ShellBridge = {
  parallelRecords: () => [],
  swarmRuns: () => [],
  coordinatedRuns: () => ({ total: 0, running: 0 }),
  workspaceItems: () => [],
  workspaceMode: () => "agent",
  projectName: () => undefined,
  macDesktop: () => false,
  update: { pending: () => undefined, install: noop, runningAgents: () => 0 },
  open: {
    home: noop,
    newSession: noop,
    find: noop,
    launcher: noop,
    coordinatedRuns: noop,
    review: noop,
    workspace: noop,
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
