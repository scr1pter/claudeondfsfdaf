// Zero data retention in the composer (U56.3): the line the model chip's tooltip carries, and the card under the box
// while the picked model is refused. What the engine refuses, and holding Send, stay in components/prompt-input.tsx.
// The look is in zdr.css.

import { For, Show } from "solid-js"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import type { ZdrChoice } from "@/components/prompt-input/submit"
import { CHIP, STICKY } from "@/components/settings-v2/zdr-model"
import { useLanguage } from "@/context/language"

/** The model chip's extra line: zero data retention is on, or this conversation stays under it after it is turned off. */
export function zdrNote(on: boolean, sticky: boolean) {
  if (on) return CHIP.title
  return sticky ? STICKY.title : undefined
}

/** Why nothing was sent, up to three Ready models to use instead, and Settings. */
export function SignatureZdrCard(props: {
  message: string
  ready: readonly ZdrChoice[]
  onUse: (model: ZdrChoice) => void
  onSettings: () => void
}) {
  const language = useLanguage()
  return (
    <div role="alert" data-component="zdr-banner" data-vxs-composer="zdr">
      <span data-slot="glyph" aria-hidden="true">
        <VxsIcon name="diamond" size={12} />
      </span>
      <div data-slot="body">
        <span data-slot="text">{props.message}</span>
        <div data-slot="actions">
          <For each={props.ready}>
            {(model) => (
              <VxsButton size={24} data-action="zdr-use-model" onClick={() => props.onUse(model)}>
                <span data-slot="label" title={model.name}>
                  {language.t("vxs.composer.zdr.use", { name: model.name })}
                </span>
              </VxsButton>
            )}
          </For>
          <VxsButton kind="ghost" size={24} data-action="zdr-settings" onClick={() => props.onSettings()}>
            {language.t("sidebar.settings")}
          </VxsButton>
        </div>
      </div>
    </div>
  )
}
