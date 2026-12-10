// Model chip (FRAME 8.2): glyph, name, chevron. Opens today's popover picker (ModelSelectorPopoverV2) with a
// controlled open, so `model.choose` (⌘', /model) opens it too (model-picker.ts). The picker's own look is U24's.
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { ModelSelectorPopoverV2 } from "@/components/dialog-select-model"
import type { useLocal } from "@/context/local"
import { useLanguage } from "@/context/language"
import { Chevron, ModelGlyph } from "./glyphs"
import { registerModelPicker } from "./model-picker"

export function ModelChip(props: {
  model: ReturnType<typeof useLocal>["model"]
  name: string
  /** "Choose model  ⌘'" plus the may-train label for free models. */
  title: string
  /** Compaction step 5: the glyph only, the name moves into the title. */
  glyphOnly: boolean
  /** Compaction step 2 and up: the name span's width, faded at its end. */
  nameWidth?: number
  /** Compact composers cap the name at 96. */
  compact?: boolean
  onClose?: () => void
}) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  onMount(() => onCleanup(registerModelPicker(() => setOpen(true))))
  const title = () =>
    props.glyphOnly ? language.t("vxs.composer.model.glyphTitle", { model: props.name, title: props.title }) : props.title
  const width = () => props.nameWidth ?? (props.compact ? 96 : undefined)
  return (
    <ModelSelectorPopoverV2
      model={props.model}
      open={open()}
      onOpenChange={setOpen}
      placement="top-end"
      onClose={props.onClose}
      triggerAs="button"
      triggerProps={
        {
          type: "button",
          "data-component": "vxs-chip",
          "data-kind": "blend",
          "data-vxs-chip": "model",
          "data-action": "prompt-model",
          class: props.glyphOnly ? "vxs-cc" : undefined,
          title: title(),
          "aria-label": language.t("vxs.composer.model.aria", { model: props.name }),
        } as Record<string, unknown>
      }
    >
      <span data-part="glyph">
        <ModelGlyph />
      </span>
      <Show when={!props.glyphOnly}>
        <span
          data-part="name"
          data-fit="model"
          data-truncated={props.nameWidth !== undefined ? "" : undefined}
          style={width() === undefined ? undefined : { "max-width": `${width()}px` }}
        >
          {props.name}
        </span>
      </Show>
      <Chevron />
    </ModelSelectorPopoverV2>
  )
}
