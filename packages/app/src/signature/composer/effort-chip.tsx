// The effort chip and its popover: a five-segment track in board order (Light, Default, Balanced, Extra, Max) with
// what the level means under it. The state is `createEffort`'s, so a segment writes the same variant the cycle
// command does.

import { Index } from "solid-js"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { VxsTooltip } from "@vectordevai/ui/signature/recipes/tooltip"
import type { createEffort } from "@/components/prompt-input/chip-state"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"

export function EffortChip(props: {
  effort: ReturnType<typeof createEffort>
  /** The chevron waits for hover, focus or open (row step 3 and up). */
  quiet: boolean
}) {
  const language = useLanguage()
  const command = useCommand()
  let track: HTMLDivElement | undefined
  const segments = () => props.effort.segments()
  const move = (delta: number) => {
    const next = segments()[segments().findIndex((segment) => segment.checked) + delta]
    if (!next) return
    props.effort.select(next.index)
    queueMicrotask(() => track?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
  }
  return (
    <VxsPopover placement="top-end" gutter={6}>
      {/* The old chip's hook (COMPOSER 12.7): specs and the editor's composer find the control by it. */}
      <div data-component="prompt-variant-control">
        <VxsTooltip
          label={`${props.effort.label()} · ${props.effort.description()}  ${language.t("command.model.variant.cycle")}`}
          keys={command.keybind("model.variant.cycle")}
          placement="top"
        >
          <VxsPopoverTrigger
            type="button"
            data-component="vxs-chip"
            data-kind="blend"
            data-chip="effort"
            data-action="prompt-model-variant"
            data-cc={props.quiet ? "" : undefined}
            data-max={props.effort.isMax() ? "" : undefined}
            aria-label={language.t("vxs.composer.effort.aria", { label: props.effort.label() })}
          >
            <span data-slot="label">{props.effort.label()}</span>
            <span data-slot="chevron" aria-hidden="true">
              <VxsIcon name="chevron-down" size={12} />
            </span>
          </VxsPopoverTrigger>
        </VxsTooltip>
      </div>
      <VxsPopoverContent
        width={248}
        data-vxs-chips="effort"
        data-max={props.effort.isMax() ? "" : undefined}
        aria-label={language.t("vxs.composer.effort.heading")}
        // Heard on the popover, not the track: opened with the pointer the popover itself has the focus (no ring on
        // the level in use, as the board draws it) and the arrow keys still move the level.
        onKeyDown={(event: KeyboardEvent) => {
          const delta =
            event.key === "ArrowRight" || event.key === "ArrowUp"
              ? 1
              : event.key === "ArrowLeft" || event.key === "ArrowDown"
                ? -1
                : 0
          if (!delta) return
          event.preventDefault()
          move(delta)
        }}
      >
        <div data-slot="title">
          <span data-slot="name">{language.t("vxs.composer.effort.heading")}</span>
          <span data-slot="value">{props.effort.label()}</span>
        </div>
        <div ref={track} data-slot="track" role="radiogroup" aria-label={language.t("vxs.composer.effort.group")}>
          <Index each={segments()}>
            {(segment) => (
              <button
                type="button"
                role="radio"
                data-slot="segment"
                data-lit={segment().lit ? "" : undefined}
                aria-checked={segment().checked}
                aria-label={segment().label}
                title={segment().label}
                tabIndex={segment().checked ? 0 : -1}
                onClick={() => props.effort.select(segment().index)}
              />
            )}
          </Index>
        </div>
        <div data-slot="ends" aria-hidden="true">
          <span>{segments()[0]?.label}</span>
          <span>{segments().at(-1)?.label}</span>
        </div>
        <div data-slot="about">{props.effort.description()}</div>
      </VxsPopoverContent>
    </VxsPopover>
  )
}
