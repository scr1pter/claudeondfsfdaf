import { For, Show } from "solid-js"
import { Icon } from "@vectordevai/ui/icon"
import { ButtonV2 } from "@vectordevai/ui/v2/button-v2"
import { CHIP, STICKY } from "@/components/settings-v2/zdr-model"
import type { ZdrChoice } from "@/components/prompt-input/submit"

// The composer's zero data retention chip and banner. The chip shows while zero data retention is on, or for a
// conversation that started under it (which stays under it after it is turned off). The banner shows while the
// selected model is not Ready: Send is off, and it offers up to three Ready models and Settings.

export function ZdrChip(props: { on: boolean; sticky: boolean; onOpen?: () => void }) {
  const copy = () => (props.on ? CHIP : STICKY)
  return (
    <Show when={props.on || props.sticky}>
      <button
        type="button"
        data-action="prompt-zdr-chip"
        class="flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-2 text-12-medium text-v2-text-text-muted hover:bg-white/[0.06]"
        title={copy().title}
        aria-label={copy().title}
        onClick={() => props.onOpen?.()}
      >
        <Icon name="shield" size="small" />
        <span>{copy().label}</span>
      </button>
    </Show>
  )
}

export function ZdrBanner(props: {
  message: string
  ready: readonly ZdrChoice[]
  onUse: (model: ZdrChoice) => void
  onSettings?: () => void
}) {
  return (
    <div data-component="zdr-banner" class="flex flex-col gap-1.5 px-3 pt-2 text-12-regular" role="alert">
      <span>{props.message}</span>
      <div class="flex flex-wrap gap-1.5">
        <For each={props.ready.slice(0, 3)}>
          {(model) => (
            <ButtonV2 size="small" variant="outline" data-action="zdr-use-model" onClick={() => props.onUse(model)}>
              {`Use ${model.name}`}
            </ButtonV2>
          )}
        </For>
        <Show when={props.onSettings}>
          {(open) => (
            <ButtonV2 size="small" variant="ghost" data-action="zdr-settings" onClick={() => open()()}>
              Settings
            </ButtonV2>
          )}
        </Show>
      </div>
    </div>
  )
}
