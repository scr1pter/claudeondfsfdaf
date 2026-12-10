// Mode chip (access level): Manual, Plan, Full access (FRAME 8.2). State and rules: prompt-input/chip-state.ts.
import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import { VxsMenu, VxsMenuContent } from "@vectordevai/ui/signature/recipes/menu"
import { createSignal, For } from "solid-js"
import { useLanguage } from "@/context/language"
import type { ComposerModeId, createComposerMode } from "@/components/prompt-input/chip-state"
import { CheckGlyph, Chevron, Dot } from "./glyphs"

export type ComposerModeState = ReturnType<typeof createComposerMode>

export function ModeChip(props: { mode: ComposerModeState; quiet: boolean }) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  return (
    <VxsMenu open={open()} onOpenChange={setOpen} placement="top-end" modal={false}>
      <DropdownMenu.Trigger
        data-component="vxs-chip"
        data-kind="blend"
        data-vxs-chip="mode"
        data-action="prompt-mode"
        classList={{ "vxs-cc": props.quiet }}
        aria-label={language.t("vxs.composer.mode.aria", { label: props.mode.meta().label })}
      >
        <Dot color={props.mode.meta().token} />
        <span data-part="label" data-fit="mode">
          {props.mode.meta().label}
        </span>
        <Chevron />
      </DropdownMenu.Trigger>
      <VxsMenuContent width={248} label={language.t("vxs.composer.mode.menu")} data-vxs-composer-menu>
        <div data-vxs-part="heading" aria-hidden="true">
          {language.t("vxs.composer.mode.menu")}
        </div>
        <DropdownMenu.RadioGroup
          value={props.mode.value()}
          onChange={(value) => props.mode.set(value as ComposerModeId)}
        >
          <For each={props.mode.options}>
            {(item) => (
              <DropdownMenu.RadioItem value={item.id} data-vxs-option>
                <span data-part="dot" style={{ background: item.token }} aria-hidden="true" />
                <span data-part="body">
                  <span data-part="label">{item.label}</span>
                  <span data-part="description">{item.description}</span>
                </span>
                <span data-part="check" aria-hidden="true">
                  <CheckGlyph />
                </span>
              </DropdownMenu.RadioItem>
            )}
          </For>
        </DropdownMenu.RadioGroup>
      </VxsMenuContent>
    </VxsMenu>
  )
}
