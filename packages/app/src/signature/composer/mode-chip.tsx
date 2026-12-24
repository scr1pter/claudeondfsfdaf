// The access mode chip (Manual, Plan, Full access) and its menu. The state is `createComposerMode`'s: this file only
// draws it.

import { For } from "solid-js"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuRadioGroup,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import type { ComposerMode, createComposerMode } from "@/components/prompt-input/chip-state"
import { useLanguage } from "@/context/language"
import { ChipMenuRadioItem } from "./chip-menu"

export function ModeChip(props: {
  mode: ReturnType<typeof createComposerMode>
  /** The chevron waits for hover, focus or open (row step 3 and up). */
  quiet: boolean
}) {
  const language = useLanguage()
  return (
    <VxsMenu placement="top-end" modal={false}>
      <VxsMenuTrigger
        type="button"
        data-component="vxs-chip"
        data-kind="blend"
        data-chip="mode"
        data-action="prompt-mode"
        data-cc={props.quiet ? "" : undefined}
        aria-label={language.t("vxs.composer.mode.aria", { label: props.mode.meta().label })}
      >
        <span data-slot="dot" aria-hidden="true" style={{ "--vxs-chip-dot": props.mode.meta().dot }} />
        <span data-slot="label">{props.mode.meta().label}</span>
        <span data-slot="chevron" aria-hidden="true">
          <VxsIcon name="chevron-down" size={12} />
        </span>
      </VxsMenuTrigger>
      <VxsMenuContent data-vxs-chips="mode" width={248} label={language.t("vxs.composer.mode.heading")}>
        <VxsMenuRadioGroup value={props.mode.value()} onChange={(value) => props.mode.set(value as ComposerMode)}>
          <VxsMenuHeading data-row="described">{language.t("vxs.composer.mode.heading")}</VxsMenuHeading>
          <For each={props.mode.options()}>
            {(option) => (
              <ChipMenuRadioItem
                value={option.id}
                disabled={option.disabled}
                data-row="described"
                icon={<span data-slot="dot" style={{ "--vxs-chip-dot": option.dot }} />}
              >
                <span data-slot="name">{option.label}</span>
                <span data-slot="about">{option.description}</span>
              </ChipMenuRadioItem>
            )}
          </For>
        </VxsMenuRadioGroup>
      </VxsMenuContent>
    </VxsMenu>
  )
}
