import type { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import type { ToolPart } from "@vectordevai/sdk/v2"
import { computerRunLine } from "@vectordevai/session-ui/computer-labels"
import { isComputerTool } from "@vectordevai/session-ui/message-part-group"
import { cardModel, holderRun } from "@/features/background-tasks/computer-card-model"
import type { useLanguage } from "@/context/language"

type Translate = ReturnType<typeof useLanguage>["t"]

/**
 * What the Hands row of a conversation says while the computer is in its hands: the desktop's own step, or why it
 * waits. Nothing once the run is over or another conversation holds the computer; the row then reads its own parts.
 */
export function handsLive(state: Computer.ComputerState | undefined, sessionID: string | undefined, t: Translate) {
  const card = cardModel(state, sessionID)
  if (card?.kind !== "holder" || !card.dot) return
  if (card.pause)
    return {
      held: true,
      text:
        card.pause.key === "computer.pause.control"
          ? t("vxs.commands.hands.paused")
          : t(card.pause.key, { name: Hands.NAME, app: card.pause.app ?? "" }),
    }
  if (card.phase === "asking" || card.phase === "handoff") return { held: true, text: t(card.status) }
  return { held: false, text: card.step }
}

/** The open conversation's run waits: the person has the computer, or it is their turn. Read as the Tasks card reads it. */
export function handsPaused(state: Computer.ComputerState | undefined, sessionID: string | undefined) {
  const card = cardModel(state, sessionID)
  return card?.kind === "holder" && (card.phase === "paused" || card.phase === "handoff")
}

/**
 * The conversation's last turn ended with a stopped run, as its row in the chat says. The desktop forgets a run seconds
 * after its end, so this reads the turn itself; the next message starts a new turn.
 */
export function handsStopped(input: Omit<Parameters<typeof holderRun>[0], "working">, t: Translate) {
  const tools = (holderRun({ ...input, working: false }) ?? []).filter((part): part is ToolPart => isComputerTool(part))
  return computerRunLine(tools, { active: false, t }).state === "stopped"
}
