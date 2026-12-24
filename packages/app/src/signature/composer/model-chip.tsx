// The model chip. It opens the model popover itself, with the open state held here, so the "Choose model" command
// opens the same popover from the keyboard.

import { Show, createSignal } from "solid-js"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import { ModelSelectorPopoverV2, type ModelSelectorModelState } from "@/components/dialog-select-model"
import { useLanguage } from "@/context/language"
import { otherModelOpen } from "./other-model-open"

export function ModelChip(props: {
  /** The models are being read, so there is no name to show yet. */
  loading: boolean
  name: string
  /** No model is chosen: the name asks for one, in the accent colour. */
  missing?: boolean
  /** There is no model to choose from: the chip opens this instead of its picker. */
  onConnect?: () => void
  /** The hover line: "Choose model", with the free-model note when there is one. */
  title: string
  /** A line under it: zero data retention, while it holds here. */
  note?: string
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
  const show = (next: boolean) => {
    if (next && props.onConnect) return props.onConnect()
    setOpen(next)
  }
  const label = () => {
    if (props.onConnect) return language.t("vxs.composer.model.connect")
    return props.glyph ? `${props.name} · ${props.title}` : props.title
  }
  return (
    // Opening the picker reads the models again, and after a read that failed that is a first read. The chip stays for
    // it: without the chip its picker would close at once.
    <Show when={!props.loading || open()}>
      <VxsTooltip
        label={
          <>
            {label()}
            <Show when={props.note}>{(note) => <span data-slot="zdr">{note()}</span>}</Show>
          </>
        }
        keys={props.onConnect ? undefined : props.keys}
        placement="top"
      >
        <ModelSelectorPopoverV2
          model={props.selection}
          open={open()}
          onOpenChange={show}
          placement="top-end"
          triggerAs="button"
          triggerProps={{
            type: "button",
            "data-component": "vxs-chip",
            "data-kind": "blend",
            "data-chip": "model",
            "data-action": "prompt-model",
            "data-cc": props.glyph ? "" : undefined,
            "data-missing": props.missing ? "" : undefined,
            "data-other-open": otherModelOpen() ? "" : undefined,
            "aria-label": props.missing ? props.name : language.t("vxs.composer.model.aria", { name: props.name }),
            "aria-description": props.note,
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
    </Show>
  )
}
