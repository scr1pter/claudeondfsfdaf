// What the chat knows of the agent's use of the simulator, and when the pane opens by itself (shared.md 3).
import type { Message, Part } from "@vectordevai/sdk/v2"
import { simulatorAction, SIMULATOR_TOOL } from "@vectordevai/session-ui/message-part-group"
import type { Snapshot } from "@/features/simulator/types"

/** The narrowest window the pane opens in by itself. */
const WIDTH = 1100

/** Calls that only look at what there is, or let go of it: they do not use the simulator. */
const PASSIVE = new Set<unknown>(["list", "close"])

/** The simulator calls of the turn at work: those after the last message the person sent. */
export function simulatorCalls(messages: readonly Message[], parts: Record<string, Part[] | undefined>) {
  return messages
    .slice(messages.findLastIndex((message) => message.role === "user") + 1)
    .flatMap((message) => parts[message.id] ?? [])
    .flatMap((part) =>
      part.type === "tool" && part.tool === SIMULATOR_TOOL
        ? [{ action: simulatorAction(part), status: part.state.status }]
        : [],
    )
}

export function simulatorUse(input: {
  sessionID: string
  /** The session's turn is active. */
  working: boolean
  /** The permission the session waits on, if any. */
  permission?: string
  calls: ReturnType<typeof simulatorCalls>
  snapshot?: Snapshot
}) {
  const asking = input.permission === "simulator" || input.permission === "simulator_build"
  const lease = input.snapshot?.lease
  const mine = lease?.sessionID === input.sessionID
  const running = input.calls.filter((call) => call.status === "running")
  const building =
    input.snapshot?.build?.phase === "building" && (mine || running.some((call) => call.action === "run"))
  // A lease outlives the turn that took it, so on its own it does not mean this turn uses the simulator.
  const used = input.calls.some(
    (call) => (call.status === "running" || call.status === "completed") && !PASSIVE.has(call.action),
  )
  return {
    /** The pane's chip: the agent has the device, or its build runs. */
    driving: input.working && ((mine && lease?.control === "agent") || building),
    /** The work line. */
    line: input.working && (asking || running.length > 0 || building || (used && mine)),
    /** Past every ask and on the device: the moment the pane opens. */
    started: input.working && !asking && used && (mine || building),
  }
}

/**
 * Whether the pane opens by itself now. `run` names the session's busy stretch, and `handled` the last one in which the
 * pane has opened by itself or the person has closed it.
 */
export function opensSimulator(input: {
  started: boolean
  /** The pane can open. */
  available: boolean
  width: number
  run?: string
  handled?: string
}) {
  return (
    input.started && input.available && input.width >= WIDTH && input.run !== undefined && input.run !== input.handled
  )
}
