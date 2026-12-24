// What the Agent Dashboard board draws of each agent, on top of today's own model (features/agents/agent-dashboard-model):
// where it runs, the look of its state, what it changed, and the messages agents send each other. Pure, so the rules
// run without the app around them.
import { isExternalRuntime } from "@/features/agents/external-runtimes"
import { subagentIdentity } from "@/features/agents/identities"
import {
  agentCostLabel,
  elapsedLabel,
  filterAgents,
  groupAgents,
  isRunning,
  needsAttention,
  orderConversation,
  type AgentFilters,
  type DashboardAgentInput,
  type DashboardAgentStatus,
  type TeamConversation,
} from "@/features/agents/agent-dashboard-model"
import type { VxsKey } from "../../i18n"

/** The runtime of a cloud computer's own session, which has no workspace on this computer. */
export const CLOUD_RUNTIME = "cloud"

export type DashboardAgent = DashboardAgentInput & {
  /** The unified diff of a Git workspace. */
  diff?: string
  isolation?: "git-worktree" | "copy"
}

export type Where = "here" | "cloud" | "installed"

export function whereOf(agent: Pick<DashboardAgent, "runtime">): Where {
  if (agent.runtime === CLOUD_RUNTIME) return "cloud"
  return isExternalRuntime(agent.runtime) ? "installed" : "here"
}

export type Look = "running" | "needs" | "failed" | "ready" | "done"

/**
 * An agent of Vector's own that finished is ready to review. An installed agent's work, and a workspace that is closed
 * or was stopped, is just done.
 */
export function lookOf(agent: DashboardAgent): Look {
  if (isRunning(agent.status)) return "running"
  if (agent.status === "failed" || agent.error) return "failed"
  if (needsAttention(agent)) return "needs"
  if (agent.status === "complete" && whereOf(agent) !== "installed") return "ready"
  return "done"
}

export const isLookFinished = (look: Look) => look === "ready" || look === "done"

/** An agent without a task of its own goes by its name. */
export const titleOf = (agent: DashboardAgent) => agent.taskPrompt.trim() || agent.name

/** Its part in a coordinated run, else the specialist it is. Vector's general agent is neither. */
export function roleOf(agent: DashboardAgent) {
  if (agent.swarmRole) return agent.swarmRole
  const specialist = subagentIdentity(agent.agent)
  return specialist && specialist.id !== "general" ? specialist.id : undefined
}

/** The largest unit alone: "12m", "3h". */
export const shortElapsed = (agent: DashboardAgent, now: number) => elapsedLabel(agent, now).split(" ")[0]!

/** The most lines of a new file the desktop puts in a workspace's diff (desktop/src/main/parallel-workspaces.ts). */
const NEW_FILE_LINES = 300

/**
 * Lines added and removed, or undefined where the diff cannot say: a copied folder has two previews in place of a
 * diff, and a long new file is cut short.
 */
export function diffStat(agent: Pick<DashboardAgent, "diff" | "isolation">) {
  if (!agent.diff || agent.isolation === "copy") return
  const totals = { add: 0, del: 0 }
  // Lines of the hunk being read, -1 outside a hunk. Git writes "@@ -1,2 +1,3 @@"; a new file's preview a bare "@@".
  let preview = -1
  let hunk = false
  for (const line of agent.diff.split("\n")) {
    if (line.startsWith("diff --")) {
      hunk = false
      preview = -1
      continue
    }
    if (line.startsWith("@@")) {
      hunk = true
      preview = line === "@@" ? 0 : -1
      continue
    }
    if (!hunk) continue
    if (line.startsWith("+")) totals.add++
    if (line.startsWith("-")) totals.del++
    if (preview >= 0 && ++preview >= NEW_FILE_LINES) return
  }
  return totals.add || totals.del ? totals : undefined
}

export const changedCount = (agent: DashboardAgent) =>
  Math.max(agent.changedFilesCount, new Set(agent.changedFiles).size)

export type Changes = { stat?: { add: number; del: number }; files: number }

/** Lines when the diff gives them, else files. */
export function changesOf(agent: DashboardAgent): Changes | undefined {
  const stat = diffStat(agent)
  const files = changedCount(agent)
  if (!stat && !files) return
  return { stat, files }
}

export const costOf = (agent: DashboardAgent) =>
  agentCostLabel({ ...agent, running: isRunning(agent.status) }) || undefined

export const activityOf = (agent: DashboardAgent) => agent.error || agent.lastAction || agent.status

export const statusKeys: Record<DashboardAgentStatus, VxsKey> = {
  queued: "vxs.agents.status.queued",
  planning: "vxs.agents.status.planning",
  editing: "vxs.agents.status.editing",
  "running commands": "vxs.agents.status.commands",
  testing: "vxs.agents.status.testing",
  "needs review": "vxs.agents.status.review",
  failed: "vxs.agents.status.failed",
  complete: "vxs.agents.status.complete",
  merged: "vxs.agents.status.merged",
  stopped: "vxs.agents.status.stopped",
  discarded: "vxs.agents.status.discarded",
}

const statusOrder = Object.keys(statusKeys) as DashboardAgentStatus[]

/** The states some agent is in, in the order work goes through them. */
export const statusesOf = (agents: readonly DashboardAgent[]) =>
  statusOrder.filter((status) => agents.some((agent) => agent.status === status))

export const groupKey = (agent: DashboardAgent) => agent.swarmRunId ?? agent.teamId

/**
 * The groups agents work in, by their own name: a coordinated run's, or the one their messages carry. A run without
 * either is named after its coordinator, a group after its members.
 */
export function groupsOf(agents: readonly DashboardAgent[], names: ReadonlyMap<string, string>, fallback: string) {
  return groupAgents(agents)
    .filter((group) => group.swarm)
    .map((group) => {
      const run = group.agents.some((agent) => agent.swarmRunId)
      const nameless = run && !group.agents.some((agent) => agent.swarmRole === "coordinator")
      return { id: group.id, label: names.get(group.id) || (nameless ? fallback : group.label) }
    })
}

export type Filters = Omit<AgentFilters, "runtimes"> & { where?: Where[] }

/** Today's filters, with places for runtimes, and a search that also reads the words a card shows. */
export function matchAgents(
  agents: readonly DashboardAgent[],
  filters: Filters,
  words: (agent: DashboardAgent) => (string | undefined)[],
) {
  const needle = filters.query?.trim().toLowerCase() ?? ""
  return filterAgents(agents, { statuses: filters.statuses, groups: filters.groups, pullRequest: filters.pullRequest })
    .map((agent) => agent as DashboardAgent)
    .filter((agent) => !filters.where?.length || filters.where.includes(whereOf(agent)))
    .filter(
      (agent) =>
        !needle ||
        [agent.name, agent.taskPrompt, activityOf(agent), agent.runtime, agent.model, ...words(agent)].some((text) =>
          text?.toLowerCase().includes(needle),
        ),
    )
}

export const filterCount = (filters: Filters) =>
  (filters.statuses?.length ?? 0) +
  (filters.groups?.length ?? 0) +
  (filters.where?.length ?? 0) +
  (filters.pullRequest ? 1 : 0)

export type MessageRow = { id: string; from: string; to?: string; replied: boolean; text: string; at: string }

/**
 * A group's messages, oldest first. A message to one agent that wrote to its sender before is a reply; any other names
 * who it is for. One to the whole group names nobody.
 */
export function messageRows(conversation: TeamConversation, names: ReadonlyMap<string, string>): MessageRow[] {
  const ordered = orderConversation(conversation.messages)
  return ordered.map((message, index) => {
    const replied =
      !!message.toWorkspaceId &&
      ordered
        .slice(0, index)
        .some(
          (before) =>
            before.fromWorkspaceId === message.toWorkspaceId &&
            (!before.toWorkspaceId || before.toWorkspaceId === message.fromWorkspaceId),
        )
    const to = message.toWorkspaceId
    return {
      id: message.id,
      from: message.fromName,
      to:
        to && !replied
          ? (ordered.find((other) => other.fromWorkspaceId === to)?.fromName ?? names.get(to))
          : undefined,
      replied,
      text: message.text,
      at: message.createdAt,
    }
  })
}
