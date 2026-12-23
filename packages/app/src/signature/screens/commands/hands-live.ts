import type { Computer } from "@vectordevai/schema/computer"
import { Hands } from "@vectordevai/schema/hands"
import { cardModel } from "@/features/background-tasks/computer-card-model"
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
