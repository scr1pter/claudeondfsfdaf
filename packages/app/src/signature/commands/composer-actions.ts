// What a command can ask of the composer on screen (build/features/commands.md 4). Commands cannot reach the editor, so
// the composer registers itself, as a model chip does with registerModelPickerOpener.
import { createSignal } from "solid-js"

export type ComposerActions = {
  /** Puts one Hands pill in the draft and keeps what is written. Opens setup when Hands needs it. */
  insertHands(): void
  setPlan(): void
  openCloud(text?: string): void
  /** Starts the draft with `/<trigger> ` and keeps what is written after it. */
  insertCommand(trigger: string): void
  shown(id: "computer" | "cloud" | "vectorscope"): boolean
}

const [registered, setRegistered] = createSignal<readonly ComposerActions[]>([])

/** Registers a composer until the returned function runs. The newest one on screen answers. */
export function registerComposerActions(actions: ComposerActions) {
  setRegistered((list) => [...list, actions])
  return () => {
    setRegistered((list) => list.filter((item) => item !== actions))
  }
}

/** The composer on screen, if there is one. Reactive. */
export const composerActions = () => registered().at(-1)
