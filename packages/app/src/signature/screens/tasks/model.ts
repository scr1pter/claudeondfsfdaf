import {
  countAgents,
  formatDuration,
  type TaskAgent,
  type TaskCard,
  type TaskPhase,
} from "@/features/background-tasks/subagent-model"
import { taskCost } from "@/features/background-tasks/task-board-model"
import { cardModel, type CardModel, type HolderCard } from "@/features/background-tasks/computer-card-model"
import type { Computer } from "@vectordevai/schema/computer"
import type { QuestionRequest } from "@vectordevai/sdk/v2"
import type { SignatureSample } from "@/signature/data/sample"
import { tasks } from "@/signature/i18n/tasks"

/** "1m 48s", and "4m" on the whole minute, as the boards write it. */
export const duration = (ms: number | undefined) => formatDuration(ms).replace(/ 00[sm]$/, "")

/** "18 KB" and "2.1 MB": one decimal only where it says something. */
export function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, "")} KB`
  return `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`
}

/** What a card is: a run, a swarm or an outside agent keeps today's label; the rest are subagents or specialists. */
export function kindOf(card: Pick<TaskCard, "runID" | "kindLabel" | "agents">) {
  if (card.runID || /^(Swarm|External agent)$/.test(card.kindLabel)) return card.kindLabel
  return card.agents.length > 0 && card.agents.every((agent) => agent.kind === "specialist")
    ? tasks["vxs.tasks.specialist"]
    : tasks["vxs.tasks.subagent"]
}

/** The helper count and spend under the kind. One agent alone has neither line: its card is the agent. */
export function countsOf(card: Pick<TaskCard, "agents">) {
  const count = countAgents(card.agents)
  return count > 1 ? { count, spend: taskCost(card.agents) } : undefined
}

/** One mark per agent of a stage while they fit; a longer stage draws its shares as one bar. */
export const MAX_SEGMENTS = 12
export type Segment = "done" | "failed" | "skipped" | "running" | "waiting" | "pending"
export function stageCounts(stage: {
  total?: number
  done: number
  failed: number
  skipped: number
  running: number
  waiting: number
}) {
  const settled = stage.done + stage.failed + stage.skipped + stage.running + stage.waiting
  const total = Math.max(stage.total ?? 0, settled)
  const counts: [Segment, number][] = [
    ["done", stage.done],
    ["failed", stage.failed],
    ["skipped", stage.skipped],
    ["running", stage.running],
    ["waiting", stage.waiting],
    ["pending", total - settled],
  ]
  return { total, counts: counts.filter((entry) => entry[1] > 0) }
}

export function segments(stage: Parameters<typeof stageCounts>[0]): { kind: Segment; grow: number }[] {
  const { total, counts } = stageCounts(stage)
  if (total > MAX_SEGMENTS) return counts.map(([kind, grow]) => ({ kind, grow }))
  return counts.flatMap(([kind, count]) => Array.from({ length: count }, () => ({ kind, grow: 1 })))
}

/**
 * The Hands card. Today's pane shows it only in the conversation that holds the computer; the board also shows what
 * another conversation is doing with it, so there it reads "From <that conversation>". A conversation that waits for
 * the computer keeps the waiting card, and a run that has ended shows only where it ran.
 */
export function handsCard(
  state: Computer.ComputerState | undefined,
  rootID: string | undefined,
): { card: CardModel; from?: string } | undefined {
  const own = cardModel(state, rootID)
  if (own) return { card: own }
  if (!state?.holder || !rootID) return
  const other = cardModel(state, state.holder.sessionID)
  return other?.kind === "holder" && other.stop ? { card: other, from: state.holder.title } : undefined
}

/** The person's Stop, or Deny (`app` is what they denied), on the Hands card, with the run as it was then. */
export type HandsPress = { card: HolderCard; from?: string; at: number; app?: string }

/**
 * What became of the run the person pressed Stop or Deny on. The desktop forgets a run once it has ended, so the card
 * says how it ended. "over" is that; "none" is a run that finished by itself, went on after Deny, or made way for
 * another one, and then neither sentence would be true.
 */
export function handsOutcome(state: Computer.ComputerState, press: HandsPress): "running" | "over" | "none" {
  const holder = state.holder
  if (!holder) return press.app === undefined && state.phase === "done" ? "none" : "over"
  if (holder.sessionID !== press.card.holder.sessionID || holder.startedAt !== press.card.startedAt) return "none"
  if (press.app === undefined) return "running"
  const asksAgain = !!state.ask && state.ask.requestID !== press.card.ask?.requestID
  return asksAgain || holder.actions > press.card.actions ? "none" : "running"
}

/**
 * A subagent's question the card can answer in place: one question, one choice, plain options. Everything else (typed
 * answers, several questions, Hands' own hand-off and check-in) is answered in its conversation.
 */
export function inlineQuestion(agent: Pick<TaskAgent, "waiting">, requests: readonly QuestionRequest[] | undefined) {
  if (agent.waiting?.kind !== "question") return
  const request = requests?.length === 1 ? requests[0] : undefined
  const question = request?.questions.length === 1 ? request.questions[0] : undefined
  if (!request || !question || request.metadata || question.multiple || question.options.length === 0) return
  return { id: request.id, text: question.question, options: question.options }
}

/** `note` is why a phase never ran; only a phase without agents has one. */
export type Phase = TaskPhase & { note?: string }

/**
 * Dev builds only: the engine sends a specialist's agents without the review's name, its description or its phases, so
 * the board's sample gives them, by card key. With no sample (always, in production) the card comes back unchanged.
 */
export function withSample(card: TaskCard, sample: SignatureSample["tasks"]): TaskCard & { phases: Phase[] } {
  const extra = sample?.cards?.[card.key]
  if (!extra) return card
  return {
    ...card,
    title: extra.title,
    description: extra.description,
    phases: extra.phases.map((phase, index): Phase => {
      const agents = card.agents.filter((agent) => phase.agents.includes(agent.title))
      return {
        key: phase.name,
        index: index + 1,
        name: phase.name,
        note: phase.note,
        agents,
        done: agents.filter((agent) => agent.status === "done").length,
        total: agents.length,
        status: agents.some((agent) => agent.status === "running") ? "running" : agents.length ? "done" : "pending",
      }
    }),
  }
}
