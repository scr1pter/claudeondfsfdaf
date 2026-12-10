// Effort chip and popover (FRAME 8.2): five segments in the board's order Light, Default, Balanced, Extra, Max,
// a radiogroup named "Model effort". Writes through createEffort (prompt-input/chip-state.ts), so the cycle command
// and today's slider stay in agreement.
import { Popover } from "@kobalte/core/popover"
import { VxsPopover, VxsPopoverContent } from "@vectordevai/ui/signature/recipes/popover"
import { createSignal, For } from "solid-js"
import { useLanguage } from "@/context/language"
import type { createEffort, EffortSegment } from "@/components/prompt-input/chip-state"
import { Chevron } from "./glyphs"

export type ComposerEffortState = ReturnType<typeof createEffort>

export function EffortChip(props: { effort: ComposerEffortState; quiet: boolean; cycleKeys: string }) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  const label = () => props.effort.label()
  const title = () =>
    `${label()} · ${props.effort.description()}  ${language.t("command.model.variant.cycle")}${props.cycleKeys ? ` ${props.cycleKeys}` : ""}`
  const segments = () => props.effort.segments()
  let track: HTMLDivElement | undefined

  const move = (from: number, by: number) => {
    const list = segments()
    const next = list[Math.max(0, Math.min(list.length - 1, from + by))]
    if (!next) return
    props.effort.select(next)
    queueMicrotask(() => track?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
  }
  const onKey = (event: KeyboardEvent, index: number) => {
    if (event.key === "ArrowRight" || event.key === "ArrowUp") move(index, 1)
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") move(index, -1)
    else if (event.key === "Home") move(0, 0)
    else if (event.key === "End") move(segments().length - 1, 0)
    else return
    event.preventDefault()
  }
  const focusable = (segment: EffortSegment, index: number) =>
    segment.current || (!segments().some((item) => item.current) && index === 0)

  return (
    <div data-component="prompt-variant-control">
      <VxsPopover open={open()} onOpenChange={setOpen} placement="top-end" modal={false}>
        <Popover.Trigger
          data-component="vxs-chip"
          data-kind="blend"
          data-vxs-chip="effort"
          data-action="prompt-model-variant"
          data-max={props.effort.isMax() ? "" : undefined}
          classList={{ "vxs-cc": props.quiet }}
          aria-label={language.t("vxs.composer.effort.aria", { label: label() })}
          title={title()}
        >
          <span data-part="label" data-fit="effort">
            {label()}
          </span>
          <Chevron />
        </Popover.Trigger>
        <VxsPopoverContent width={248} flush aria-label={language.t("vxs.composer.effort.title")}>
          <div data-vxs-effort data-max={props.effort.isMax() ? "" : undefined}>
            <div data-part="title">
              <span>{language.t("vxs.composer.effort.title")}</span>
              <span data-part="value">{label()}</span>
            </div>
            <div
              ref={track}
              data-part="track"
              role="radiogroup"
              aria-label={language.t("vxs.composer.effort.group")}
            >
              <For each={segments()}>
                {(segment, index) => (
                  <button
                    type="button"
                    role="radio"
                    data-part="segment"
                    data-lit={segment.lit ? "" : undefined}
                    aria-checked={segment.current}
                    aria-label={segment.label}
                    title={segment.label}
                    tabIndex={focusable(segment, index()) ? 0 : -1}
                    onClick={() => props.effort.select(segment)}
                    onKeyDown={(event) => onKey(event, index())}
                  />
                )}
              </For>
            </div>
            <div data-part="ends" aria-hidden="true">
              <span>{segments()[0]?.label}</span>
              <span>{segments().at(-1)?.label}</span>
            </div>
            <div data-part="description">{props.effort.description()}</div>
          </div>
        </VxsPopoverContent>
      </VxsPopover>
    </div>
  )
}
