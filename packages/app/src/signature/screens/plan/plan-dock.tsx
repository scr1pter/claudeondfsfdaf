// The plan above the composer: "Plan ready" with Approve and run, or how far a running plan is. This is also where the
// session's plan is worked out for everything around the pane, and where the pane opens by itself.
import { Plan } from "@vectordevai/core/session/plan"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createMemo, Match, onCleanup, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlanMode } from "@/context/plan-mode"
import { useSDK } from "@/context/sdk"
import { LiveOrbit } from "@/signature/header/live-popover"
import { useSidePanelState } from "@/signature/header/panels-button"
import { usePlanActions } from "./plan-actions"
import { plural, showPlan, useOpenPlan } from "./plan-shown"
import { usePlan } from "./use-plan"

// Under this window width the pane does not open by itself; the dock offers it.
const OPENS_FROM = 1100
// Requests the pane has answered by opening: once each, so it stays closed after the person closes it.
const opened = new Set<string>()

export function PlanDock(props: {
  sessionID: string | undefined
  /** Something else waits for the person here, or the plan cannot be answered from this composer. */
  hidden: boolean
}) {
  const language = useLanguage()
  const sdk = useSDK()
  const planMode = usePlanMode()
  const panel = useSidePanelState()
  const open = useOpenPlan()
  const plan = usePlan(() => (props.sessionID ? { id: props.sessionID, directory: sdk().directory } : undefined))
  const actions = usePlanActions(plan)
  const view = plan.view
  const steps = () => view().plan?.steps ?? []

  createEffect(() => {
    const sessionID = props.sessionID
    if (!sessionID || plan.loading()) return showPlan(undefined)
    showPlan({ sessionID, view: view(), editing: plan.editing() })
  })
  onCleanup(() => showPlan(undefined))

  createEffect(() => {
    const request = view().request
    if (view().state !== "drafting" || !request || opened.has(request)) return
    opened.add(request)
    if (window.innerWidth >= OPENS_FROM) open()
  })

  // Plan mode is forgotten when a session is left. Coming back to a plan that waits turns it on again, once per visit.
  const visited = { session: undefined as string | undefined }
  createEffect(() => {
    // Empty may only mean that the session's status is not here yet, so it does not count as the visit.
    if (!props.sessionID || view().state === "empty" || visited.session === props.sessionID) return
    visited.session = props.sessionID
    if (view().state === "ready" || view().state === "drafting") planMode.setEnabled(true)
  })

  const current = createMemo(() => steps().find((step) => step.id === view().current))
  const count = () => language.t(plural("vxs.plan.meta.steps", steps().length), { count: steps().length })
  // Beside an open side panel the column is narrow, so the files go.
  const ready = () => {
    const held = view().plan
    const files = held ? Plan.files(held).length : 0
    if (panel().open || files === 0) return language.t("vxs.plan.dock.ready", { steps: count() })
    return language.t("vxs.plan.dock.readyFiles", {
      steps: count(),
      files: language.t(plural("vxs.plan.dock.files", files), { count: files }),
    })
  }

  return (
    <Switch>
      <Match when={view().state === "ready" && !props.hidden}>
        <section data-vxs-plan="dock" data-state="ready" aria-label={language.t("vxs.plan.dock.readyAria")}>
          <span data-slot="glyph" aria-hidden="true">
            <VxsIcon name="checklist" size={14} />
          </span>
          <span data-slot="text">{ready()}</span>
          <VxsButton kind="ghost" size={24} onClick={open}>
            {language.t("vxs.plan.dock.open")}
          </VxsButton>
          <VxsButton
            kind="primary"
            size={24}
            disabled={actions.pending()}
            title={actions.mode() === "full" ? language.t("vxs.plan.footer.fullTip") : undefined}
            onClick={() => void actions.approve()}
          >
            {language.t("vxs.plan.footer.approve")}
          </VxsButton>
        </section>
      </Match>
      <Match when={view().state === "running"}>
        <section data-vxs-plan="dock" data-state="running" aria-label={language.t("vxs.plan.dock.runningAria")}>
          <span data-slot="glyph" aria-hidden="true">
            <LiveOrbit size={12} spin />
          </span>
          <span data-slot="text">
            <span data-slot="done">
              {language.t("vxs.plan.progress", { done: Plan.done(view()), total: steps().length })}
            </span>
            <Show when={current()}>{(step) => <> · {step().title}</>}</Show>
          </span>
          <VxsButton kind="ghost" size={20} onClick={open}>
            {language.t("vxs.plan.dock.open")}
          </VxsButton>
        </section>
      </Match>
    </Switch>
  )
}
