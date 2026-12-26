// The speed chip (Normal, Quick, Fast, Deep research) and its menu. The state is `createSpeed`'s.

import { For, Show } from "solid-js"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuRadioGroup,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import type { createSpeed } from "@/components/prompt-input/chip-state"
import { useLanguage } from "@/context/language"
import { PREVIEW, type Mode } from "@/features/research/research-model"
import { ChipMenuRadioItem } from "./chip-menu"

export function SpeedChip(props: {
  speed: ReturnType<typeof createSpeed>
  /** Normal, which most messages go out with, shows only its glyph (row step 1 and up). */
  glyph: boolean
  /** Its name can end in an ellipsis (a tight row), so the title says it whole. */
  cut: boolean
}) {
  const language = useLanguage()
  const label = () => language.t("vxs.composer.speed.aria", { label: props.speed.meta().label })
  const bare = () => props.glyph && props.speed.value() === "normal"
  return (
    <VxsMenu placement="top-end" modal={false}>
      <VxsMenuTrigger
        type="button"
        data-component="vxs-chip"
        data-kind="blend"
        data-chip="speed"
        data-action="prompt-execution-mode"
        data-mode={props.speed.value()}
        aria-label={label()}
        title={bare() || props.cut ? label() : undefined}
      >
        <Show when={bare()} fallback={<span data-slot="label">{props.speed.meta().label}</span>}>
          <span data-slot="glyph" aria-hidden="true">
            <VxsIcon name="speed" size={14} />
          </span>
        </Show>
      </VxsMenuTrigger>
      <VxsMenuContent
        data-vxs-chips="speed"
        width={268}
        label={language.t("vxs.composer.speed.heading")}
        data-component="prompt-mode-menu"
      >
        <VxsMenuRadioGroup value={props.speed.value()} onChange={(value) => props.speed.set(value as Mode)}>
          <VxsMenuHeading data-row="described">{language.t("vxs.composer.speed.heading")}</VxsMenuHeading>
          <For each={props.speed.modes()}>
            {(mode) => (
              <ChipMenuRadioItem
                value={mode.id}
                data-row="described"
                icon={<span data-slot="dot" style={{ "--vxs-chip-dot": mode.dot }} />}
              >
                <span data-slot="name">
                  {mode.label}
                  <Show when={mode.preview}>
                    <span data-slot="preview">{PREVIEW}</span>
                  </Show>
                </span>
                <span data-slot="about">{mode.description}</span>
              </ChipMenuRadioItem>
            )}
          </For>
        </VxsMenuRadioGroup>
      </VxsMenuContent>
    </VxsMenu>
  )
}
