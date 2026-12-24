// A coordinated run's own choices: the model, how work is routed, and how many agents work at once.
import { Popover } from "@kobalte/core/popover"
import { VxsPopover, VxsPopoverContent, VxsPopoverTrigger } from "@vectordevai/ui/signature/recipes/popover"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { ModelPlanStatus } from "@vectordevai/core/model-plan-status"
import { createMemo, Show } from "solid-js"
import { useFrameContext } from "../../../frame/frame-context"
import { runModelNames } from "./model"
import { Choices, LauncherModel, RunSwitch, useLauncherModel } from "./parts"

export function LauncherRun(props: { mount: HTMLElement | undefined }) {
  const ctx = useFrameContext()
  const form = () => ctx.bridge.launcher
  const model = useLauncherModel()
  const name = () => model.current()?.name ?? ctx.t("vxs.launcher.model.none")
  // Saved while typing, since Escape closes the box before the field says it changed. A number not finished yet (none,
  // or one below the least) waits, and leaving the field puts back the one that counts.
  const amount = (field: HTMLInputElement, least: number, set: (value: number) => void) => {
    if (field.valueAsNumber >= least) set(field.valueAsNumber)
  }
  const others = createMemo(() => runModelNames(form().runModels()))
  const alone = () => form().onlyModel.get() || !form().runModels().length
  const codium = () => model.current()?.provider.id === ModelPlanStatus.PROVIDER_ID
  // A run on a Codium model may still give its tasks to models on the person's own keys, which they pay for.
  const keys = () =>
    !codium() ||
    (!form().onlyModel.get() &&
      form()
        .runModels()
        .some((item) => item.providerID !== ModelPlanStatus.PROVIDER_ID))
  const routed = () => {
    if (form().onlyModel.get()) return ctx.t("vxs.launcher.run.only.on", { name: name() })
    if (!others().more) return ctx.t("vxs.launcher.run.only.off", { name: name(), names: others().names })
    return ctx.t("vxs.launcher.run.only.offMore", {
      name: name(),
      names: others().names,
      count: others().more,
      providers: others().providers,
    })
  }
  const atOnce = () => Math.min(form().concurrency.get(), form().maxAgents.get())
  return (
    <>
      <div data-part="routing">
        <LauncherModel
          model={model}
          name={name()}
          label={ctx.t("vxs.launcher.model", { name: name() })}
          title={ctx.t(alone() ? "vxs.launcher.model.runTip" : "vxs.launcher.model.runTipMore")}
          mount={props.mount}
        />
        <Choices<"economy" | "balanced" | "quality">
          look="segments"
          label={ctx.t("vxs.launcher.run.routing")}
          value={form().strategy.get()}
          items={[
            { id: "economy", label: ctx.t("vxs.launcher.run.economy") },
            { id: "balanced", label: ctx.t("vxs.launcher.run.balanced") },
            { id: "quality", label: ctx.t("vxs.launcher.run.quality") },
          ]}
          onChange={(value) => form().strategy.set(value)}
        />
        <VxsPopover placement="bottom-end">
          <VxsPopoverTrigger
            type="button"
            data-part="chip"
            data-plain
            title={ctx.t("vxs.launcher.run.atOnce")}
            aria-label={ctx.t("vxs.launcher.run.atOnceAria", { count: atOnce() })}
          >
            {ctx.t("vxs.launcher.run.atOnce")}
            <span data-part="count">{atOnce()}</span>
            <span data-part="chevron" aria-hidden="true">
              <VxsIcon name="chevron-down" size={12} />
            </span>
          </VxsPopoverTrigger>
          {/* Inside the dialog: the page around it is hidden from assistive tools while it is open. */}
          <Popover.Portal mount={props.mount}>
            <VxsPopoverContent
              width={260}
              portal={false}
              aria-label={ctx.t("vxs.launcher.run.atOnce")}
              data-vxs-launcher-amounts
            >
              <label>
                <span>{ctx.t("vxs.launcher.run.atOnce")}</span>
                <input
                  type="number"
                  min="1"
                  max={form().maxAgents.get()}
                  value={atOnce()}
                  onInput={(event) => amount(event.currentTarget, 1, form().concurrency.set)}
                  onChange={(event) => {
                    event.currentTarget.value = String(atOnce())
                  }}
                />
              </label>
              <label>
                <span>{ctx.t("vxs.launcher.run.max")}</span>
                <input
                  type="number"
                  min="2"
                  value={form().maxAgents.get()}
                  onInput={(event) => amount(event.currentTarget, 2, form().maxAgents.set)}
                  onChange={(event) => {
                    event.currentTarget.value = String(form().maxAgents.get())
                  }}
                />
              </label>
              <p>
                {ctx.t("vxs.launcher.run.maxAbout")} {ctx.t("vxs.launcher.run.untouched")}
              </p>
            </VxsPopoverContent>
          </Popover.Portal>
        </VxsPopover>
      </div>
      {/* Not on the board: which other models, and whose, get this work is said before the start. */}
      <Show when={form().runModels().length}>
        <div data-part="compare" data-vxs-run-models>
          <div>
            <div data-part="compare-title">{ctx.t("vxs.launcher.run.only")}</div>
            <div data-part="compare-about" title={form().onlyModel.get() ? undefined : others().all}>
              {routed()}
            </div>
          </div>
          <RunSwitch
            label={ctx.t("vxs.launcher.run.only")}
            checked={form().onlyModel.get()}
            onChange={() => form().onlyModel.set(!form().onlyModel.get())}
          />
        </div>
      </Show>
      <Show when={codium()}>
        <p data-part="note">{ctx.t("vxs.launcher.run.usage")}</p>
      </Show>
      <Show when={keys()}>
        <p data-part="note">{ctx.t("vxs.launcher.run.usageKeys")}</p>
      </Show>
    </>
  )
}
