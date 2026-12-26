import { Show, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import type { Config } from "@vectordevai/sdk/v2/client"
import { Button } from "@vectordevai/ui/button"
import { Switch } from "@vectordevai/ui/v2/switch-v2"
import { SelectV2 } from "@vectordevai/ui/v2/select-v2"
import { ModelSelectorPopoverV2 } from "@/components/dialog-select-model"
import { modelDisplayName } from "@/utils/provider-brand"
import { useVectorScope } from "./use-vectorscope"
import { VECTORSCOPE_CARD_DESCRIPTION, VECTORSCOPE_ENABLE_DESCRIPTION } from "./vectorscope-model"

export function SettingsVectorScopeV2(props: {
  config: (Config & { locked?: readonly string[] }) | undefined
  save: (patch: Config) => Promise<Config>
  confirm: (title: string, apply: () => void) => void
}) {
  let root: HTMLDivElement | undefined
  const { state, dirty, locked, inactive, current, variants, picker, change, apply, discard } = useVectorScope(props)
  const [overlay, setOverlay] = createStore<{ zIndex?: number; portalMount?: HTMLElement }>({})
  onMount(() => {
    // DialogV2 renders Kobalte.Content with this slot. Portalling inside
    // it keeps both popups within the modal's focus and hide-outside scope.
    const content = root?.closest<HTMLElement>('[data-slot="dialog-content"]')
    if (content) setOverlay("portalMount", content)
    const layer = root?.closest<HTMLElement>("[data-dialog-layer]")
    if (!layer) return
    // DialogProvider's actual layer is above ordinary body-portalled menus.
    // Keep these popups above that dialog and below the next pushed layer.
    const zIndex = Number(getComputedStyle(layer).zIndex)
    if (Number.isFinite(zIndex)) setOverlay("zIndex", zIndex + 1)
  })
  return (
    <div
      ref={root}
      class="settings-v2-card settings-v2-card--wide"
      data-component="vectorscope-settings"
      aria-busy={state.pending}
    >
      <div class="settings-v2-card-head" style={{ "grid-template-columns": "1fr" }}>
        <div class="settings-v2-card-copy">
          <h3 class="settings-v2-card-title">VectorScope</h3>
          <p class="settings-v2-card-description">{VECTORSCOPE_CARD_DESCRIPTION}</p>
        </div>
      </div>
      <div class="settings-v2-card-body">
        <div class="settings-v2-row-modern">
          <div class="settings-v2-row-copy">
            <div class="settings-v2-row-title">Enable reviews</div>
            <div class="settings-v2-row-description">{VECTORSCOPE_ENABLE_DESCRIPTION}</div>
          </div>
          <Switch
            checked={!state.draft.disabled}
            disabled={inactive()}
            onChange={(enabled) => change({ disabled: !enabled })}
            hideLabel
          >
            Enable VectorScope reviews
          </Switch>
        </div>
        <div class="settings-v2-row-modern">
          <div class="settings-v2-row-copy">
            <div class="settings-v2-row-title">Review model</div>
            <div class="settings-v2-row-description">
              Local and connected provider models work without a GitHub sign-in.
            </div>
          </div>
          <ModelSelectorPopoverV2
            model={picker}
            overlayZIndex={overlay.zIndex}
            portalMount={overlay.portalMount}
            triggerAs="button"
            triggerProps={{
              type: "button",
              disabled: inactive(),
              "aria-label": "VectorScope model",
              class: "settings-v2-row-control",
            }}
          >
            {current()
              ? modelDisplayName(current()!)
              : state.draft.model
                ? `Unavailable: ${state.draft.model}`
                : "Use default model"}
          </ModelSelectorPopoverV2>
        </div>
        <div class="settings-v2-row-modern">
          <div class="settings-v2-row-copy">
            <div class="settings-v2-row-title">Model variant</div>
          </div>
          <SelectV2
            aria-label="VectorScope variant"
            overlayZIndex={overlay.zIndex}
            portalMount={overlay.portalMount}
            appearance="inline"
            disabled={inactive() || !state.draft.model}
            options={variants()}
            current={variants().find((option) => option.value === state.draft.variant)}
            value={(option) => option.value}
            label={(option) => option.label}
            onSelect={(option) => option && change({ variant: option.value })}
          />
        </div>
        <div class="settings-v2-row-modern settings-v2-row-modern--stacked">
          <Show when={locked()}>
            <p class="settings-v2-row-description">Your organization manages these settings.</p>
          </Show>
          <Show when={state.error}>
            <p role="alert">{state.error}</p>
          </Show>
          <Show when={state.saved}>
            <p role="status">VectorScope settings saved.</p>
          </Show>
          <div class="flex flex-wrap gap-2">
            <Button
              variant="primary"
              disabled={inactive() || !dirty()}
              onClick={() => props.confirm("Save VectorScope settings?", () => void apply())}
            >
              {state.pending ? "Saving…" : "Save VectorScope settings"}
            </Button>
            <Button
              variant="ghost"
              disabled={inactive() || !state.draft.model}
              onClick={() => change({ model: "", variant: "" })}
            >
              Use default model
            </Button>
            <Button variant="ghost" disabled={inactive() || !dirty()} onClick={discard}>
              Discard changes
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
