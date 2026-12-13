// The model chip. It opens the model popover itself, with the open state held here, so the "Choose model" command
// opens the same popover from the keyboard.

import { Show, createSignal, onCleanup } from "solid-js"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { ModelSelectorPopoverV2, type ModelSelectorModelState } from "@/components/dialog-select-model"
import { registerModelPickerOpener } from "@/components/model-picker-state"
import { useLanguage } from "@/context/language"

export function ModelChip(props: {
  name: string
  /** The hover line: "Choose model", with the free-model note when there is one. */
  title: string
  /** The "Choose model" shortcut. */
  keys: string
  selection: ModelSelectorModelState
  /** The name's width in px while it is truncated (row steps 2 to 4). */
  truncate?: number
  /** Only the glyph shows (row step 5); the chevron then waits for hover, focus or open. */
  glyph: boolean
  onClose: () => void
}) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  onCleanup(registerModelPickerOpener(() => setOpen(true)))
  return (
    <VxsTooltip label={props.glyph ? `${props.name} · ${props.title}` : props.title} keys={props.keys} placement="top">
      <ModelSelectorPopoverV2
        model={props.selection}
        open={open()}
        onOpenChange={setOpen}
        placement="top-end"
        triggerAs="button"
        triggerProps={{
          type: "button",
          "data-component": "vxs-chip",
          "data-kind": "blend",
          "data-chip": "model",
          "data-action": "prompt-model",
          "data-cc": props.glyph ? "" : undefined,
          "aria-label": language.t("vxs.composer.model.aria", { name: props.name }),
        }}
        onClose={props.onClose}
      >
        <span data-slot="glyph" aria-hidden="true">
          <VxsIcon name="generic-provider" size={14} />
        </span>
        <Show when={!props.glyph}>
          <span
            data-slot="label"
            data-truncated={props.truncate === undefined ? undefined : ""}
            style={props.truncate === undefined ? undefined : { "max-width": `${props.truncate}px` }}
          >
            {props.name}
          </span>
        </Show>
        <span data-slot="chevron" aria-hidden="true">
          <VxsIcon name="chevron-down" size={12} />
        </span>
      </ModelSelectorPopoverV2>
    </VxsTooltip>
  )
}
