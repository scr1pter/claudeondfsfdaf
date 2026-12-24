// What an installed agent's session needs from the window: NewLayout (pages/layout-new.tsx) keeps the workspace
// records, polls them and talks to the desktop, so it provides this once and the session only reads and calls. Like the
// shell bridge, it is one module-level value, because NewLayout is mounted once per window.
import { createSignal, onCleanup, type JSX } from "solid-js"
import type { ServerConnection } from "@/context/server"
import type { ExternalAgentWorkspaceView } from "@/features/agents/external-agent-workspace-model"
import type { RuntimeModelPick } from "@/features/agents/external-runtime-models"
import type { ExternalRuntime } from "@/features/agents/external-runtimes"
import type { ParallelWorkspaceRecord } from "@/pages/layout-new"

export type AgentRecord = ParallelWorkspaceRecord

export type InstalledAgentHost = {
  record(id: string): AgentRecord | undefined
  running(record: AgentRecord): boolean
  /** The last thing that went wrong while a workspace was read; empty when nothing did. The window's poll clears it. */
  error(): string
  /** Why the person's last action on this agent failed, until their next one. */
  problem(id: string): string | undefined
  /** Reads the record again with its diff, which the desktop computes only then. True when that worked. */
  read(id: string): Promise<boolean>
  /** The same as an action of the person's, so the last `problem` goes. */
  refresh(id: string): Promise<boolean>
  /** The server on this computer, where the agent's copy is: not always the one that is open in the window. */
  server(): ServerConnection.Key
  connection(): ServerConnection.Any | undefined
  /** The folder the agent works in. */
  directory(record: AgentRecord): string
  /** The view the address names, and the way to change it. */
  view(): ExternalAgentWorkspaceView
  openView(record: AgentRecord, view: ExternalAgentWorkspaceView): void
  draft(id: string): string
  setDraft(id: string, value: string): void
  sending(): boolean
  send(id: string): void
  stop(id: string): void
  /** Sends a failed check to the agent as the user's message. */
  tryFix(id: string): void
  recentModels(runtime: ExternalRuntime): readonly RuntimeModelPick[] | undefined
  /** Why no installed agent may start now (Vector Local, zero data retention, a remote server), in words. */
  refusal(): string | undefined
  /** `undefined` is the agent's own default. Refused with those words while `refusal` has any. */
  setModel(id: string, value: string | undefined): void
  /** Shown in place of the message box while a policy keeps installed agents off. */
  unavailable(record: AgentRecord): JSX.Element | undefined
  /** Today's diff review with its Agent, Main and Split modes and its selective merge. */
  review(record: () => AgentRecord): JSX.Element
  finish: {
    openPullRequest(record: AgentRecord): void
    discard(record: AgentRecord): void
    merge(record: AgentRecord): void
    /** No merge or pull request may start now: one is on its way, for this agent or another. */
    busy(id: string): boolean
    /** Something is being done with this agent's own work. */
    stepping(id: string): boolean
    /** Rewinding is a step too: until `run` is done nothing else starts, and it does not start during another. */
    rewind(id: string, run: () => Promise<void>): Promise<void>
    merging(id: string): boolean
  }
  /** Two clicks for what can't be undone: the first arms `key` for a few seconds, the second runs. */
  /** With the agent, a second press on other changes than the first one asked about does nothing. */
  confirm(key: string, run: () => void, record?: AgentRecord): void
  armed(key: string): boolean
}

const [current, setCurrent] = createSignal<InstalledAgentHost>()

/** Called once by NewLayout. */
export function provideInstalledAgentHost(host: InstalledAgentHost) {
  setCurrent(() => host)
  onCleanup(() => setCurrent((value) => (value === host ? undefined : value)))
}

export const installedAgentHost = current
