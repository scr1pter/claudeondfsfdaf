// What the Agent Dashboard lists: the agent workspaces NewLayout polls, and the cloud computer's own sessions.
import { createEffect, createMemo, createSignal, on, onCleanup, onMount } from "solid-js"
import { usePlatform } from "@/context/platform"
import type { TeamConversation } from "@/features/agents/agent-dashboard-model"
import {
  computerShown,
  decodeHostedStatus,
  handoffLine,
  isLive,
  stateLabel,
  type HostedSession,
} from "@/features/cloud/hosted/hosted-model"
import { signatureSample } from "../../data/sample"
import { useShellBridge, type ShellBridge } from "../../frame/shell-bridge"
import { CLOUD_RUNTIME, type DashboardAgent } from "./model"

const CLOUD_POLL_MS = 15_000
const cloudKey = "cloud:"

const cloudAgent = (
  id: string,
  rest: Pick<DashboardAgent, "taskPrompt" | "status" | "lastAction" | "createdAt"> & Partial<DashboardAgent>,
): DashboardAgent => ({
  id: cloudKey + id,
  name: rest.taskPrompt,
  runtime: CLOUD_RUNTIME,
  provider: "",
  model: "",
  progress: 0,
  lastActivityAt: rest.createdAt,
  changedFilesCount: 0,
  changedFiles: [],
  estimatedCost: "",
  mergeState: "none",
  ...rest,
})

/** A session that waits for a person needs them; every other live one is working. */
const fromSession = (session: HostedSession, unnamed: string) =>
  cloudAgent(session.id, {
    taskPrompt: session.title ?? unnamed,
    status: session.handoff ? "needs review" : session.state === "starting" ? "queued" : "running commands",
    lastAction: handoffLine(session.handoff) ?? stateLabel(session),
    createdAt: new Date(session.runningAt ?? session.createdAt).toISOString(),
  })

/** The cloud session an agent stands for, when it is one. */
export const cloudSessionOf = (id: string) => (id.startsWith(cloudKey) ? id.slice(cloudKey.length) : undefined)

/** The cloud computer's live sessions, read while the dashboard is open. A web build has no cloud computer. */
function createCloudAgents(unnamed: string) {
  const platform = usePlatform()
  const [sessions, setSessions] = createSignal<HostedSession[]>([])
  const read = async () => {
    if (!platform.hosted || document.visibilityState === "hidden") return
    const plan = await platform.vectorAccount?.codium?.().catch(() => undefined)
    if (!computerShown(plan)) return setSessions([])
    const answer = await platform.hosted.request({ kind: "status" }).catch(() => undefined)
    const status = answer?.ok ? decodeHostedStatus(answer.body) : undefined
    // An answer that failed says nothing about the sessions: the last known ones stay.
    if (status) setSessions(status.sessions.filter((session) => isLive(session) && session.mode !== "download"))
  }
  onMount(() => {
    void read()
    const timer = setInterval(() => void read(), CLOUD_POLL_MS)
    onCleanup(() => clearInterval(timer))
  })
  // Development builds only (data/sample.ts): the board's cloud agent, which the gate seeds.
  const sample = (signatureSample().agents?.cloud ?? []).map((item, index) =>
    cloudAgent(`sample-${index}`, {
      taskPrompt: item.title,
      status: "running commands",
      lastAction: item.activity,
      progress: item.progress,
      billing: "codium",
      createdAt: new Date(Date.now() - item.age * 60_000).toISOString(),
    }),
  )
  return createMemo(() => [...sessions().map((session) => fromSession(session, unnamed)), ...sample])
}

/** U07B adds the messages to the bridge. Until it lands they are read here, the way NewLayout reads them. */
type Conversations = { list: () => TeamConversation[]; refresh(): Promise<void> }
type GroupsApi = {
  list(scope: {
    sourcePath: string
  }): Promise<{ id: string; name: string; messages?: TeamConversation["messages"] }[]>
}

function createConversations(bridge: ShellBridge & { conversations?: Conversations }) {
  const [own, setOwn] = createSignal<TeamConversation[]>([])
  const source = createMemo(() => bridge.parallelRecords()[0]?.sourcePath)
  createEffect(
    on(source, async (sourcePath) => {
      if (bridge.conversations) return bridge.conversations.refresh()
      const api = (globalThis.window as Window & { api?: { agentTeams?: GroupsApi } })?.api?.agentTeams
      if (!api || !sourcePath) return setOwn([])
      const list = await api.list({ sourcePath }).catch(() => [])
      if (source() !== sourcePath) return
      setOwn(list.map((group) => ({ teamId: group.id, teamName: group.name, messages: group.messages ?? [] })))
    }),
  )
  return () => bridge.conversations?.list() ?? own()
}

export function createAgentsFeed(cloudName: string) {
  const bridge = useShellBridge()
  const cloud = createCloudAgents(cloudName)
  const conversations = createConversations(bridge)
  return {
    agents: createMemo((): DashboardAgent[] => [...bridge.parallelRecords(), ...cloud()]),
    conversations,
    /** What each group is called: the run's own name, or the one its messages carry. */
    groupNames: createMemo(
      () =>
        new Map([
          ...conversations().map((item) => [item.teamId, item.teamName] as const),
          ...bridge.swarmRuns().map((run) => [run.id, run.name] as const),
        ]),
    ),
  }
}
