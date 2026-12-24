// Settings › Vectorscope (U42B): whether Vectorscope runs reviews itself, and the model and variant they use. No board
// draws it; the sizes are the Hands page's. The draft, the locks and the save are today's
// (settings-v2/use-vectorscope.ts).
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { Show } from "solid-js"
import { ModelSelectorPopoverV2 } from "@/components/dialog-select-model"
import { useAgentSwitches } from "@/components/settings-v2/use-agent-switches"
import { useRunningWork } from "@/components/settings-v2/use-running-work"
import { useVectorScope, useVectorScopeAccess } from "@/components/settings-v2/use-vectorscope"
import { useServerSync } from "@/context/server-sync"
import { modelDisplayName } from "@/utils/provider-brand"
import { useFrameContext } from "../../frame/frame-context"
import { SettingsNote, SettingsPage, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch } from "../parts"
import { useStopWorkQuestion } from "./stop-work"
import "./review.css"

export default function ReviewPage() {
  const ctx = useFrameContext()
  const work = useRunningWork({ settled: true })
  const scope = useVectorScopeAccess(work)
  const serverSync = useServerSync()
  const missing = () => {
    if (serverSync().globalConfigFailed()) return "vxs.settings.agents.unreadable"
    if (!serverSync().globalConfig() || work.ownerCheck.loading) return "vxs.settings.agents.loading"
    return "vxs.settings.review.unavailable"
  }
  return (
    <SettingsPage title={ctx.t("vxs.settings.review.title")} subtitle={ctx.t("vxs.settings.review.subtitle")}>
      <div data-vxs-review="">
        <Show
          when={scope.offered()}
          fallback={
            <div data-part="unavailable">
              <SettingsNote kind="box">{ctx.t(missing())}</SettingsNote>
            </div>
          }
        >
          <Reviews work={work} save={scope.save} />
        </Show>
      </div>
    </SettingsPage>
  )
}

function Reviews(props: {
  work: ReturnType<typeof useRunningWork>
  save: ReturnType<typeof useVectorScopeAccess>["save"]
}) {
  const ctx = useFrameContext()
  const serverSync = useServerSync()
  const question = useStopWorkQuestion()
  const switches = useAgentSwitches({ currentWork: props.work.currentWork, ask: question.ask })
  const reviews = useVectorScope({
    get config() {
      return serverSync().globalConfig()
    },
    save: props.save,
  })
  const model = () => {
    const current = reviews.current()
    if (current) return modelDisplayName(current)
    if (reviews.state.draft.model)
      return ctx.t("vxs.settings.review.model.missing", { model: reviews.state.draft.model })
    return ctx.t("vxs.settings.review.model.none")
  }
  return (
    <div aria-busy={reviews.state.pending}>
      <SettingsSection label={ctx.t("vxs.settings.review.use")}>
        <SettingsRow title={ctx.t("vxs.settings.review.use")} description={ctx.t("vxs.settings.review.use.text")}>
          {(row) => (
            <SettingsSwitch
              {...row}
              checked={!reviews.state.draft.disabled}
              disabled={reviews.inactive()}
              onChange={(on) => reviews.change({ disabled: !on })}
            />
          )}
        </SettingsRow>
      </SettingsSection>
      <SettingsSection
        title="vxs.settings.review.model"
        actions={
          <VxsButton
            kind="ghost"
            size={24}
            disabled={reviews.inactive() || !reviews.state.draft.model}
            onClick={() => reviews.change({ model: "", variant: "" })}
          >
            {ctx.t("vxs.settings.review.model.default")}
          </VxsButton>
        }
      >
        <SettingsRow
          title={ctx.t("vxs.settings.review.model.pick")}
          description={ctx.t("vxs.settings.review.model.pick.text")}
        >
          {(row) => (
            <ModelSelectorPopoverV2
              model={reviews.picker}
              placement="bottom-end"
              triggerAs="button"
              triggerProps={{
                type: "button",
                disabled: reviews.inactive(),
                "data-vxs-settings": "select",
                "aria-label": `${ctx.t("vxs.settings.review.model.pick")}, ${model()}`,
                "aria-describedby": row["aria-describedby"],
              }}
            >
              <span data-part="value">{model()}</span>
              <span data-part="chevron" aria-hidden="true">
                <VxsIcon name="chevron-down" size={12} />
              </span>
            </ModelSelectorPopoverV2>
          )}
        </SettingsRow>
        <SettingsRow
          title={ctx.t("vxs.settings.review.variant")}
          description={ctx.t("vxs.settings.review.variant.text")}
        >
          {(row) => (
            <SettingsSelect
              {...row}
              value={reviews.state.draft.variant}
              options={reviews.variants()}
              menuWidth={160}
              disabled={reviews.inactive() || !reviews.state.draft.model}
              onChange={(variant) => reviews.change({ variant })}
            />
          )}
        </SettingsRow>
        <div data-part="state">
          <Show when={reviews.locked()}>
            <SettingsNote>{ctx.t("vxs.settings.review.locked")}</SettingsNote>
          </Show>
          <Show when={reviews.state.error}>
            {(error) => (
              <p data-part="error" role="alert">
                {error()}
              </p>
            )}
          </Show>
          <Show when={reviews.state.saved && !reviews.dirty()}>
            <SettingsNote live>{ctx.t("vxs.settings.review.saved")}</SettingsNote>
          </Show>
          <Show when={reviews.dirty() && !reviews.locked()}>
            <SettingsNote
              kind="box"
              actions={
                <>
                  <VxsButton kind="ghost" size={24} disabled={reviews.inactive()} onClick={() => reviews.discard()}>
                    {ctx.t("vxs.settings.review.discard")}
                  </VxsButton>
                  <VxsButton
                    size={24}
                    disabled={reviews.inactive()}
                    onClick={() =>
                      switches.confirmSave(ctx.t("vxs.settings.review.confirm"), () => void reviews.apply())
                    }
                  >
                    {ctx.t(reviews.state.pending ? "vxs.settings.review.saving" : "vxs.settings.review.save")}
                  </VxsButton>
                </>
              }
            >
              {ctx.t("vxs.settings.review.unsaved")}
            </SettingsNote>
          </Show>
        </div>
      </SettingsSection>
      <SettingsSection title="vxs.settings.review.others">
        <SettingsRow
          title={ctx.t("vxs.settings.review.others.name")}
          description={ctx.t("vxs.settings.review.others.text")}
        >
          <VxsButton kind="ghost" size={24} onClick={() => ctx.bridge.open.settings("subagents")}>
            {ctx.t("vxs.settings.review.others.open")}
          </VxsButton>
        </SettingsRow>
      </SettingsSection>
      {question.dialog()}
    </div>
  )
}
