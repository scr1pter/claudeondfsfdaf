// What was picked beside a message box, for when its page is built again: Settings and the other places are pages in
// this design, and today's Settings, a dialog, leaves the page behind it alone. For this window only.
import type { SpeedPick } from "@/components/prompt-input/chip-state"
import type { useLocal } from "@/context/local"
import type { Depth } from "@/features/research/research-model"
import type { Research } from "@vectordevai/schema/research"

type Picks = {
  speed?: SpeedPick
  depth?: Depth
  scope?: Research.Scope
  /** A draft's agent, model and effort. A conversation keeps its own. */
  choices?: ReturnType<ReturnType<typeof useLocal>["session"]["draft"]>
}

const left = new Map<string, Picks>()

/** `key`: the conversation, or the draft in the repository it is in. Another one starts with its own. */
export const leftPicks = (key: string): Picks => left.get(key) ?? {}

export const leavePicks = (key: string, picks: Picks) => void left.set(key, { ...left.get(key), ...picks })

export const draftPicksKey = (draftID: string, server: string, directory: string) =>
  [draftID, server, directory].join("\0")
