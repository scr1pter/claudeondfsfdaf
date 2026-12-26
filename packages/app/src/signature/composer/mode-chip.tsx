// The access mode chip (Manual, Plan, Full access) and its menu. The state is `createComposerMode`'s: this file only
// draws it.

import { For, Show } from "solid-js"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuRadioGroup,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import type { createComposerMode } from "@/components/prompt-input/chip-state"
import { useLanguage } from "@/context/language"
import { ChipMenuRadioItem } from "./chip-menu"

export function ModeChip(props: {
  mode: ReturnType<typeof createComposerMode>
  /** Only its dot shows (a tight row). */
  dot: boolean
}) {
  const language = useLanguage()
  const label = () => language.t("vxs.composer.mode.aria", { label: props.mode.meta().label })
  return (
    <VxsMenu placement="top-end" modal={false}>
      <VxsMenuTrigger
        type="button"
        data-component="vxs-chip"
        data-kind="blend"
        data-chip="mode"
        data-action="prompt-mode"
        data-mode={props.mode.value()}
        data-dot={props.dot ? "" : undefined}
        aria-busy={props.mode.busy() ? "true" : undefined}
        aria-label={[label(), props.mode.busy()].filter(Boolean).join(". ")}
        title={props.mode.busy() ?? (props.dot ? label() : undefined)}
      >
        <Show when={props.dot || props.mode.busy()}>
          <span data-slot="dot" aria-hidden="true" style={{ "--vxs-chip-dot": props.mode.meta().dot }} />
        </Show>
        <Show when={!props.dot}>
          <span data-slot="label">{props.mode.meta().label}</span>
        </Show>
      </VxsMenuTrigger>
      <VxsMenuContent data-vxs-chips="mode" width={248} label={language.t("vxs.composer.mode.heading")}>
        <VxsMenuRadioGroup value={props.mode.value()}>
          <VxsMenuHeading data-row="described">{language.t("vxs.composer.mode.heading")}</VxsMenuHeading>
          <For each={props.mode.options()}>
            {(option) => (
              <ChipMenuRadioItem
                value={option.id}
                // Also for the mode that is checked, which the group says nothing about.
                onSelect={() => props.mode.set(option.id)}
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
