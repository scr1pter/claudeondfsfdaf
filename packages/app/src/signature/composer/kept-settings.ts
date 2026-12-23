// What the composer's chips showed when Send found no repository to run in. Choosing one opens the composer again, in
// that repository and with its settings; the message that waited goes out with the ones it was sent with, or stays.
import { startTransition, type Accessor } from "solid-js"
import type { PromptInputControls } from "@/components/prompt-input"
import type { createComposerMode, createSpeed } from "@/components/prompt-input/chip-state"
import type { Depth } from "@/features/research/research-model"
import type { Research } from "@vectordevai/schema/research"

type Chips = {
  controls: Accessor<Pick<PromptInputControls, "agents" | "model">>
  shell: Accessor<boolean>
  setShell: (shell: boolean) => void
  access: Pick<ReturnType<typeof createComposerMode>, "value" | "set">
  speed: Pick<ReturnType<typeof createSpeed>, "value" | "set" | "modes">
  depth: Accessor<Depth>
  setDepth: (depth: Depth) => void
  scope: Accessor<Research.Scope>
  setScope: (scope: Research.Scope) => void
}

export type KeptSettings = ReturnType<typeof keepSettings>

export function keepSettings(chips: Chips) {
  const model = chips.controls().model.selection.current()
  return {
    shell: chips.shell(),
    agent: chips.controls().agents.current,
    model: model && { providerID: model.provider.id, modelID: model.id },
    variant: model && chips.controls().model.selection.variant.current(),
    access: chips.access.value(),
    speed: chips.speed.value(),
    depth: chips.depth(),
    scope: chips.scope(),
  }
}

/** Sets every chip back that can be. False when one could not: the message must not go out then. */
export async function restoreSettings(chips: Chips, kept: KeptSettings) {
  // Terminal mode first and always: a command left in the box must not look like a message to a model.
  if (chips.access.value() !== kept.access) chips.access.set(kept.access)
  if (chips.shell() !== kept.shell) chips.setShell(kept.shell)
  chips.setDepth(kept.depth)
  chips.setScope(kept.scope)

  const agents = chips.controls().agents
  if (agents.current !== kept.agent && agents.options.includes(kept.agent)) agents.select(kept.agent)
  // A model and an effort are set in a transition of their own, one after the other: the effort belongs to the model.
  const selection = chips.controls().model.selection
  const current = selection.current()
  const same = current?.provider.id === kept.model?.providerID && current?.id === kept.model?.modelID
  if (kept.model && !same) selection.set(kept.model)
  await startTransition(() => {})
  if (kept.model && selection.variant.current() !== kept.variant) selection.variant.set(kept.variant)
  await startTransition(() => {})
  if (chips.speed.value() !== kept.speed && chips.speed.modes().some((mode) => mode.id === kept.speed))
    chips.speed.set(kept.speed)

  const now = keepSettings(chips)
  return (
    now.shell === kept.shell &&
    now.access === kept.access &&
    now.speed === kept.speed &&
    // A shell command runs with neither of these, and a message without a model picks one as any other does.
    (kept.shell || !kept.agent || now.agent === kept.agent) &&
    (kept.shell ||
      !kept.model ||
      (now.model?.providerID === kept.model.providerID &&
        now.model.modelID === kept.model.modelID &&
        now.variant === kept.variant))
  )
}
