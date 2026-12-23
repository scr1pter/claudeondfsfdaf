// The Vectorscope page's body (U42B), loaded when the page opens: today's review settings logic (useVectorScope)
// drawn with the Settings parts, with today's model picker.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createMemo, Show } from "solid-js"
import { ModelSelectorPopoverV2 } from "@/components/dialog-select-model"
import { useVectorScope } from "@/components/settings-v2/vectorscope"
import {
  VECTORSCOPE_CARD_DESCRIPTION,
  VECTORSCOPE_ENABLE_DESCRIPTION,
} from "@/components/settings-v2/vectorscope-model"
import { useServerSync } from "@/context/server-sync"
import { modelDisplayName } from "@/utils/provider-brand"
import { useFrameContext } from "../../frame/frame-context"
import { SettingsNote, SettingsPage, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch } from "../parts"
import { useReloadConfirm, useServerOwner } from "./agent-settings"
import "./review.page.css"

// The board-wide spelling; today's model file writes "VectorScope".
const spelled = (text: string) => text.replaceAll("VectorScope", "Vectorscope")

export function ReviewView() {
  const ctx = useFrameContext()
  const serverSync = useServerSync()
  const owner = useServerOwner()
  const config = () => serverSync().globalConfig()
  // The same gate as today's card: a proved owner, an engine with the setting, and Vectorscope switched on.
  const shown = () =>
    owner.scopeOwner() && owner.capabilities().vectorscopeSettings && config()?.experimental?.vectorscope === true

  return (
    <SettingsPage title={ctx.t("vxs.settings.review.title")} subtitle={spelled(VECTORSCOPE_CARD_DESCRIPTION)}>
      <div data-vxs-review="page">
        <Show
          when={shown()}
          fallback={
            <SettingsNote live>
              {ctx.t(
                serverSync().globalConfigFailed()
                  ? "vxs.settings.review.failed"
                  : config() === undefined
                    ? "vxs.settings.review.reading"
                    : "vxs.settings.review.unavailable",
              )}
            </SettingsNote>
          }
        >
          <Form />
        </Show>
      </div>
    </SettingsPage>
  )
}

function Form() {
  const ctx = useFrameContext()
  const serverSync = useServerSync()
  const owner = useServerOwner()
  const confirm = useReloadConfirm()
  const scope = useVectorScope({
    get config() {
      return serverSync().globalConfig()
    },
    save: async (patch) => {
      if (!owner.scopeOwner()) throw new Error(ctx.t("vxs.settings.review.noOwner"))
      const result = await serverSync().updateConfig(patch)
      if (!result.data) throw new Error("The engine returned no saved settings.")
      return result.data
    },
  })
  const model = createMemo(() => {
    const current = scope.current()
    if (current) return modelDisplayName(current)
    if (scope.state.draft.model) return `Unavailable: ${scope.state.draft.model}`
    return ctx.t("vxs.settings.review.useDefault")
  })
  return (
    <div data-component="vectorscope-settings" aria-busy={scope.state.pending}>
      <SettingsSection title="vxs.settings.review.section">
        <SettingsRow title={ctx.t("vxs.settings.review.enable")} description={spelled(VECTORSCOPE_ENABLE_DESCRIPTION)}>
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={!scope.state.draft.disabled}
              disabled={scope.inactive()}
              onChange={(enabled) => scope.change({ disabled: !enabled })}
            />
          )}
        </SettingsRow>
        <SettingsRow title={ctx.t("vxs.settings.review.model")} description={ctx.t("vxs.settings.review.model.text")}>
          <ModelSelectorPopoverV2
            model={scope.picker}
            triggerAs="button"
            triggerProps={{
              type: "button",
              disabled: scope.inactive(),
              "aria-label": ctx.t("vxs.settings.review.model.label"),
              "data-part": "picker",
            }}
          >
            {model()}
          </ModelSelectorPopoverV2>
        </SettingsRow>
        <SettingsRow title={ctx.t("vxs.settings.review.variant")}>
          <SettingsSelect
            aria-label={ctx.t("vxs.settings.review.variant.label")}
            value={scope.state.draft.variant}
            options={scope.variants()}
            disabled={scope.inactive() || !scope.state.draft.model}
            onChange={(variant) => scope.change({ variant })}
          />
        </SettingsRow>
      </SettingsSection>
      <Show when={scope.locked()}>
        <p data-part="note">{ctx.t("vxs.settings.review.locked")}</p>
      </Show>
      <Show when={scope.state.error}>
        <p role="alert" data-part="error">
          {scope.state.error}
        </p>
      </Show>
      <Show when={scope.state.saved}>
        <p role="status" data-part="note">
          {ctx.t("vxs.settings.review.saved")}
        </p>
      </Show>
      <div data-part="buttons">
        <VxsButton
          kind="ghost"
          disabled={scope.inactive() || !scope.state.draft.model}
          onClick={() => scope.change({ model: "", variant: "" })}
        >
          {ctx.t("vxs.settings.review.useDefault")}
        </VxsButton>
        <VxsButton kind="ghost" disabled={scope.inactive() || !scope.dirty()} onClick={scope.discard}>
          {ctx.t("vxs.settings.review.discard")}
        </VxsButton>
        <VxsButton
          disabled={scope.inactive() || !scope.dirty()}
          onClick={() =>
            confirm.ask(
              ctx.t("vxs.settings.review.ask"),
              ctx.t("vxs.settings.subagents.anyway.save"),
              () => void scope.apply(),
            )
          }
        >
          {ctx.t(`vxs.settings.review.${scope.state.pending ? "saving" : "save"}`)}
        </VxsButton>
      </div>
      <confirm.Dialog />
    </div>
  )
}
