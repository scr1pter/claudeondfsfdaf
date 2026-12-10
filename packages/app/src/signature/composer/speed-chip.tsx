// Speed chip ("Mode" in today's menu copy, BLEND open decision 3): Normal, Quick, Fast, Deep research (FRAME 8.2).
// Rules stay in features/research/research-model.ts; state comes from prompt-input/chip-state.ts.
import { DropdownMenu } from "@kobalte/core/dropdown-menu"
import { VxsMenu, VxsMenuContent } from "@vectordevai/ui/signature/recipes/menu"
import { createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import type { createSpeed } from "@/components/prompt-input/chip-state"
import { PREVIEW, type Mode } from "@/features/research/research-model"
import { CheckGlyph, Chevron, Dot } from "./glyphs"

export type ComposerSpeedState = ReturnType<typeof createSpeed>

const DOTS: Record<Mode, string> = {
  normal: "var(--vxs-dot-neutral)",
  quick: "var(--vxs-dot-quick)",
  fast: "var(--vxs-dot-violet)",
  research: "var(--vxs-dot-research)",
}

/** `dotOnly`: compaction step 4, Normal shows only its dot. `quiet`: step 3, the chevron waits for hover. */
export function SpeedChip(props: { speed: ComposerSpeedState; quiet: boolean; dotOnly: boolean }) {
  const language = useLanguage()
  const [open, setOpen] = createSignal(false)
  const meta = () => props.speed.meta()
  const aria = () => language.t("vxs.composer.speed.aria", { label: meta().label })
  const dotOnly = () => props.dotOnly && meta().id === "normal"
  return (
    <VxsMenu open={open()} onOpenChange={setOpen} placement="top-end" modal={false}>
      <DropdownMenu.Trigger
        data-component="vxs-chip"
        data-kind="blend"
        data-vxs-chip="speed"
        data-action="prompt-execution-mode"
        data-speed={meta().id}
        data-dot-only={dotOnly() ? "" : undefined}
        classList={{ "vxs-cc": props.quiet }}
        aria-label={aria()}
        title={dotOnly() ? aria() : undefined}
      >
        <Dot color={DOTS[meta().id]} />
        <Show when={!dotOnly()}>
          <span data-part="label">{meta().label}</span>
          <Show when={meta().preview}>
            <span data-part="preview">{PREVIEW}</span>
          </Show>
          <Chevron />
        </Show>
      </DropdownMenu.Trigger>
      <VxsMenuContent width={268} label={language.t("vxs.composer.speed.menu")} data-vxs-composer-menu>
        <div data-vxs-part="heading" aria-hidden="true">
          {language.t("vxs.composer.speed.menu")}
        </div>
        <DropdownMenu.RadioGroup value={props.speed.value()} onChange={(value) => props.speed.set(value as Mode)}>
          <For each={props.speed.modes()}>
            {(item) => (
              <DropdownMenu.RadioItem value={item.id} data-vxs-option>
                <span data-part="dot" style={{ background: DOTS[item.id] }} aria-hidden="true" />
                <span data-part="body">
                  <span data-part="label">
                    {item.label}
                    <Show when={item.preview}>
                      <span data-part="preview">{PREVIEW}</span>
                    </Show>
                  </span>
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
