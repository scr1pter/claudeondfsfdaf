// "Choose another model" on the card of a used-up month (U32; Codium board, view=limit): two models that do not count
// towards the plan, and the full model picker. What each model is called and where it comes from is the picker's own.
import { freeModelTrainingLabel } from "@vectordevai/core/free-model-choice"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import {
  VxsMenu,
  VxsMenuContent,
  VxsMenuHeading,
  VxsMenuItem,
  VxsMenuRadioGroup,
  VxsMenuRadioItem,
  VxsMenuSeparator,
  VxsMenuTrigger,
} from "@vectordevai/ui/signature/recipes/menu"
import { createEffect, createMemo, createSignal, For, onCleanup, Show } from "solid-js"
import { useNotZdr } from "@/components/model-picker-parts"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useLocal } from "@/context/local"
import { useSDK } from "@/context/sdk"
import { onePress, useNow } from "@/features/cloud/hosted/signature-hosted-bar"
import { popularProviders } from "@/hooks/use-providers"
import { useFreeLimit, useModelSource } from "@/signature/composer/model-picker/source"
import { setOtherModelOpen } from "@/signature/composer/other-model-open"
import { pickerModelKey, pickerModelName, type PickerModel } from "@/utils/provider-brand"
import { outsidePlan } from "./codium-model"

const WIDTH = 280

const keyOf = (model: PickerModel) => ({ modelID: model.id, providerID: model.provider.id })

export function OtherModel() {
  const language = useLanguage()
  const command = useCommand()
  const local = useLocal()
  const sdk = useSDK()
  const now = useNow()
  const hosted = (model: PickerModel) => local.model.hosted(keyOf(model))
  const sources = useModelSource(hosted)
  const freeUsed = useFreeLimit(() => sdk().directory, now)
  // The full picker says why it has none of these.
  const zdr = useNotZdr(() => sdk().directory, { wait: false, started: local.model.started })
  // By key, so a list that is read again leaves the rows of an open menu where they are.
  const rows = createMemo(
    () =>
      new Map(
        outsidePlan({
          models: local.model.list().filter((model) => local.model.visible(keyOf(model)) && !zdr.refuses(model)),
          recent: local.model.recent(),
          popular: popularProviders,
          hosted: (model) => !!hosted(model),
          now: now(),
          freeUsed: freeUsed(),
        }).map((row) => [
          pickerModelKey(row.model),
          {
            ...row,
            // Where the prompts may be trained on, whoever pays for the model, that is what the row says.
            meta:
              freeModelTrainingLabel(row.model) ??
              (row.group === "key" ? language.t("vxs.models.group.key") : sources.source(row.group, row.model)),
          },
        ]),
      ),
  )
  const current = () => {
    const model = local.model.current()
    return model ? pickerModelKey(model) : ""
  }
  const [nudge, setNudge] = createSignal(0)
  const all = () => command.trigger("model.choose")
  // The menu gives the focus back to its button first: a picker opened before that would lose it, and close again.
  const next: { run?: () => void } = {}
  // With its last model the menu goes too, without a word.
  createEffect(() => rows().size === 0 && setOtherModelOpen(false))
  onCleanup(() => setOtherModelOpen(false))
  return (
    <Show
      when={rows().size > 0}
      // Nothing to offer yet: the picker is where a provider is connected.
      fallback={
        <VxsButton kind="secondary" aria-haspopup="dialog" onKeyDown={onePress} onClick={all}>
          {language.t("vxs.codium.limit.choose")}
        </VxsButton>
      }
    >
      <VxsMenu
        modal={false}
        onOpenChange={setOtherModelOpen}
        placement="top-end"
        // At the end of the message box's row, over the model's own button. The card itself scrolls away.
        getAnchorRect={(anchor) => {
          const rect = (document.querySelector('[data-component="vxs-chip-row"]') ?? anchor)?.getBoundingClientRect()
          // Kobalte puts a menu on whole pixels, and the row it ends with can stand on half ones.
          if (rect) setNudge(rect.right - WIDTH - Math.round(rect.right - WIDTH))
          return rect
        }}
      >
        <VxsMenuTrigger as={VxsButton} kind="secondary" onKeyDown={onePress}>
          {language.t("vxs.codium.limit.choose")}
        </VxsMenuTrigger>
        <VxsMenuContent
          data-vxs-codium="others"
          width={WIDTH}
          style={{ "margin-left": `${nudge()}px` }}
          label={language.t("vxs.codium.limit.others")}
          onCloseAutoFocus={() => {
            if (next.run) requestAnimationFrame(next.run)
            next.run = undefined
          }}
        >
          <VxsMenuRadioGroup
            value={current()}
            onChange={(key) => {
              const model = rows().get(key)?.model
              if (model) local.model.set(keyOf(model), { recent: true })
            }}
          >
            <VxsMenuHeading>{language.t("vxs.codium.limit.others")}</VxsMenuHeading>
            <For each={[...rows().keys()]}>
              {(key) => (
                <Show when={rows().get(key)}>
                  {(row) => (
                    <VxsMenuRadioItem
                      value={key}
                      title={[pickerModelName(row().model), row().meta].filter(Boolean).join(" · ")}
                      meta={row().meta}
                    >
                      {pickerModelName(row().model)}
                    </VxsMenuRadioItem>
                  )}
                </Show>
              )}
            </For>
          </VxsMenuRadioGroup>
          <VxsMenuSeparator />
          <VxsMenuItem
            title={language.t("vxs.codium.limit.all.tip")}
            shortcut={command.keybind("model.choose")}
            onSelect={() => (next.run = all)}
          >
            {language.t("vxs.codium.limit.all")}
          </VxsMenuItem>
        </VxsMenuContent>
      </VxsMenu>
    </Show>
  )
}
