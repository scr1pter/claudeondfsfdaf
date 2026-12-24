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
  /** The chevron waits for hover, focus or open (row step 3 and up). */
  quiet: boolean
  /** Normal shows only its dot (row step 4 and up). */
  dot: boolean
  /** Its name can end in an ellipsis (a tight row), so the title says it whole. */
  cut: boolean
}) {
  const language = useLanguage()
  const label = () => language.t("vxs.composer.speed.aria", { label: props.speed.meta().label })
  const dotOnly = () => props.dot && props.speed.value() === "normal"
  return (
    <VxsMenu placement="top-end" modal={false}>
      <VxsMenuTrigger
        type="button"
        data-component="vxs-chip"
        data-kind="blend"
        data-chip="speed"
        data-action="prompt-execution-mode"
        data-mode={props.speed.value()}
        data-cc={props.quiet ? "" : undefined}
        data-dot={dotOnly() ? "" : undefined}
        aria-label={label()}
        title={dotOnly() || props.cut ? label() : undefined}
      >
        <span data-slot="dot" aria-hidden="true" style={{ "--vxs-chip-dot": props.speed.meta().dot }} />
        <Show when={!dotOnly()}>
          <span data-slot="label">{props.speed.meta().label}</span>
        </Show>
        {/* A narrow row keeps the name whole and leaves the pill to the menu. */}
        <Show when={props.speed.value() === "research" && !props.quiet}>
          <span data-slot="preview">{PREVIEW}</span>
        </Show>
        <span data-slot="chevron" aria-hidden="true">
          <VxsIcon name="chevron-down" size={12} />
        </span>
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
