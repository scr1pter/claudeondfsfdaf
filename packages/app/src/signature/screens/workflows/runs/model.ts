// What the coordinated runs drawer and the agent launcher say about a run, a task or an installed agent. Pure: the
// words are copy keys, so the rules can be tested without a window.
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import type { HostRow } from "@/features/agents/host-locally-model"
import type { WorkspaceNavigationItem } from "@/components/workspace-navigation"
import type { ParallelWorkspaceRecord, SwarmRunRecord } from "@/pages/layout-new"
import type { VxsKey } from "../../../i18n"

type RunStatus = SwarmRunRecord["status"]
type Task = SwarmRunRecord["tasks"][number]

export type Tone = "running" | "needs" | "failed" | "ready" | "quiet"
export type TaskState = "done" | "running" | "waiting" | "failed" | "stopped"
/** One piece of a line: a copy key and its numbers. */
export type Phrase = { key: VxsKey; params?: Record<string, string | number> }

const STATUS: Record<RunStatus, { word: VxsKey; tone: Tone }> = {
  planning: { word: "vxs.runs.status.planning", tone: "running" },
  running: { word: "vxs.runs.status.running", tone: "running" },
  "needs review": { word: "vxs.runs.status.review", tone: "needs" },
  complete: { word: "vxs.runs.status.complete", tone: "ready" },
  failed: { word: "vxs.runs.status.failed", tone: "failed" },
  canceled: { word: "vxs.runs.status.stopped", tone: "quiet" },
  interrupted: { word: "vxs.runs.status.interrupted", tone: "quiet" },
  merged: { word: "vxs.runs.status.merged", tone: "ready" },
  discarded: { word: "vxs.runs.status.discarded", tone: "quiet" },
}

export const runStatus = (run: Pick<SwarmRunRecord, "status">) => STATUS[run.status] ?? STATUS.running
export const runWorking = (run: Pick<SwarmRunRecord, "status">) => run.status === "planning" || run.status === "running"
export const runResumable = (run: Pick<SwarmRunRecord, "status">) =>
  ["failed", "canceled", "interrupted"].includes(run.status)

/** A discarded run is gone: its workspaces are deleted and nothing can be done with it. */
export const shownRuns = <T extends Pick<SwarmRunRecord, "status">>(runs: readonly T[]) =>
  runs.filter((run) => run.status !== "discarded")

export function taskState(status: Task["status"]): TaskState {
  if (status === "complete") return "done"
  if (status === "failed" || status === "blocked") return "failed"
  if (status === "canceled" || status === "interrupted") return "stopped"
  return status === "planned" ? "waiting" : "running"
}

export function ago(from: string, now: number): Phrase {
  const minutes = Math.floor((now - Date.parse(from)) / 60_000)
  if (!Number.isFinite(minutes) || minutes < 1) return { key: "vxs.runs.ago.now" }
  if (minutes < 60) return { key: "vxs.runs.ago.minutes", params: { count: minutes } }
  if (minutes < 60 * 24) return { key: "vxs.runs.ago.hours", params: { count: Math.floor(minutes / 60) } }
  return { key: "vxs.runs.ago.days", params: { count: Math.floor(minutes / (60 * 24)) } }
}

/** The desktop keeps no field for it: resumeSwarmRun writes this line, with its time, in the run's log. */
export const RESUMED = "  Swarm resumed by the user."
const resumedAt = (run: Pick<SwarmRunRecord, "logs">) =>
  run.logs.findLast((line) => line.endsWith(RESUMED))?.slice(0, -RESUMED.length)

/**
 * "3 of 5 tasks" counts the tasks that started while the run works, and the finished ones after a stop,
 * a resume or the end.
 */
export function runProgress(run: Pick<SwarmRunRecord, "status" | "tasks" | "logs">): Phrase | undefined {
  if (!run.tasks.length) return undefined
  const states = run.tasks.map((task) => taskState(task.status))
  if (runWorking(run) && !resumedAt(run))
    return {
      key: "vxs.runs.tasks.started",
      params: { done: states.filter((state) => state !== "waiting").length, total: states.length },
    }
  return {
    key: "vxs.runs.tasks.done",
    params: { done: states.filter((state) => state === "done").length, total: states.length },
  }
}

export function runWhen(run: Pick<SwarmRunRecord, "status" | "createdAt" | "updatedAt" | "completedAt" | "logs">): {
  key: VxsKey
  at: string
} {
  if (runWorking(run)) {
    const resumed = resumedAt(run)
    if (resumed) return { key: "vxs.runs.when.resumed", at: resumed }
    return { key: "vxs.runs.when.started", at: run.createdAt }
  }
  const at = run.completedAt ?? run.updatedAt
  if (run.status === "merged") return { key: "vxs.runs.when.merged", at }
  if (runResumable(run)) return { key: "vxs.runs.when.stopped", at }
  return { key: "vxs.runs.when.finished", at }
}

const ROLE: Record<Task["role"], VxsKey> = {
  explore: "vxs.runs.role.explore",
  implement: "vxs.runs.role.implement",
  debug: "vxs.runs.role.debug",
  test: "vxs.runs.role.test",
  review: "vxs.runs.role.review",
  security: "vxs.runs.role.security",
  docs: "vxs.runs.role.docs",
}
export const roleKey = (role: Task["role"]) => ROLE[role] ?? ROLE.implement

/** The worker's name beside its role, unless it only repeats the task: Vector names most workers "run · task". */
export function workerName(task: Pick<Task, "title" | "role">, workspace: string | undefined) {
  if (task.role !== "implement" || !workspace || workspace.endsWith(task.title)) return undefined
  return workspace
}

/** A workspace's dot, as today's drawer colours it. */
export function workspaceTone(status: string): Tone {
  if (["running", "queued", "planning", "editing", "running commands", "testing"].includes(status)) return "running"
  if (["waiting for approval", "needs review", "complete"].includes(status)) return "needs"
  if (status === "failed") return "failed"
  return status === "stopped" ? "quiet" : "ready"
}

/** The open workspaces in the order the person gave them, each with its record. */
export const openWorkspaces = (
  items: readonly WorkspaceNavigationItem[],
  records: readonly ParallelWorkspaceRecord[],
) =>
  items.flatMap((item) => {
    const record = records.find((entry) => entry.id === item.id)
    return record ? [{ item, record }] : []
  })

export type RunModel = {
  providerID: string
  providerName: string
  modelID: string
  modelName: string
  codium?: { locked: boolean; manualOnly: boolean; auto: boolean }
}

/**
 * The connected models a run may use beside the chosen one, as the desktop picks them (swarmModelPool in
 * desktop/src/main/swarm-plan.ts; model.test.ts compares the two): Codium's only when a Codium model was chosen, and
 * never Auto, a locked one or one that is only used when a person picks it.
 */
export const otherRunModels = <T extends RunModel>(
  models: readonly T[],
  chosen: { providerID: string; modelID: string },
) =>
  models.filter((item) => {
    if (item.providerID === chosen.providerID && item.modelID === chosen.modelID) return false
    if (item.providerID !== ModelPlanStatus.PROVIDER_ID) return true
    return (
      chosen.providerID === ModelPlanStatus.PROVIDER_ID &&
      item.modelID !== ModelPlanStatus.AUTO_ID &&
      !item.codium?.auto &&
      !item.codium?.locked &&
      !item.codium?.manualOnly
    )
  })

const NAMED = 4
/** Those models in words: each by name while they are few, then the first ones and how many more, and from whom. */
export function runModelNames(models: readonly RunModel[]) {
  const names = models.map((item) => `${item.modelName} (${item.providerName})`)
  const shown = names.slice(0, names.length > NAMED ? NAMED - 1 : NAMED)
  return {
    names: shown.join(", "),
    more: names.length - shown.length,
    providers: [...new Set(models.slice(shown.length).map((item) => item.providerName))].join(", "),
    all: names.join(", "),
  }
}

/** An agent row's second line in the launcher's list. */
export function hostStatus(row: HostRow): VxsKey {
  if (row.state === "ready")
    return row.agent.tier === "chat" ? "vxs.launcher.hosts.ready" : "vxs.launcher.hosts.terminal"
  if (row.state === "signed-out") return "vxs.launcher.hosts.signIn"
  if (row.state === "not-installed") return "vxs.launcher.hosts.missing"
  if (row.state === "checking") return "vxs.launcher.hosts.checkingOne"
  if (!row.detection?.installed) return "vxs.launcher.hosts.unknown"
  return row.agent.tier === "chat" ? "vxs.launcher.hosts.unchecked" : "vxs.launcher.hosts.uncheckedTerminal"
}

// Two names the app fills in itself (pages/layout-new.tsx) use a word the redesign never shows (D6).
export const groupName = (name: string) => (["Agent group", "Agent team"].includes(name) ? undefined : name)
export const memberName = (name: string) => (name === "Teammate" ? undefined : name)
