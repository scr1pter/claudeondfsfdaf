// The plan above the composer: "Plan ready" with Approve and run, or how far a running plan is. This is also where the
// session's plan is worked out for everything around the pane, and where the pane opens by itself.
import { Plan } from "@vectordevai/core/session/plan"
import { VxsIcon } from "@vectordevai/ui/signature/icon"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createMemo, createSignal, Match, on, onCleanup, Show, Switch } from "solid-js"
import { planComposer } from "@/components/prompt-input/plan-send"
import { useLanguage } from "@/context/language"
import { usePlanMode } from "@/context/plan-mode"
import { useSDK } from "@/context/sdk"
import { fitsBesideChat } from "@/pages/session/chat-room"
import { LiveOrbit } from "@/signature/header/live-popover"
import { useSidePanelState } from "@/signature/header/panels-button"
import { Action, usePlanLimits } from "./plan-action"
import { usePlanActions } from "./plan-actions"
import { plural, showPlan, useOpenPlan } from "./plan-shown"
import { planUnsaved, usePlanTidy } from "./use-plan-drafts"
import { usePlan } from "./use-plan"

// Under this window width the pane does not open by itself; the dock offers it.
const OPENS_FROM = 1100
// Requests the pane has answered by opening: once each, so it stays closed after the person closes it.
const opened = new Set<string>()
// Sessions whose plan waited, or was being written, when they were last on screen.
const waited = new Set<string>()
// Nor where it would lie over the chat, whose message box the person may be writing in.
const fits = () => {
  const row = document.querySelector<HTMLElement>("[data-vector-session-split]")?.offsetWidth
  return !row || fitsBesideChat(row)
}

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
  const plan = usePlan(() => (props.sessionID ? { id: props.sessionID, directory: sdk().directory } : undefined), {
    finished: false,
  })
  const actions = usePlanActions(plan)
  usePlanTidy(plan)
  const limits = usePlanLimits()
  const view = plan.view
  const steps = () => view().plan?.steps ?? []

  createEffect(() => {
    const sessionID = props.sessionID
    if (!sessionID || plan.loading() || plan.failed()) return showPlan(undefined)
    showPlan({ sessionID, view: view(), editing: plan.editing() })
  })
  onCleanup(() => showPlan(undefined))

  createEffect(() => {
    const request = view().request
    if (view().state !== "drafting" || !request || opened.has(request)) return
    // The pane's command is there a moment after the session, so this runs again until it opened.
    if (window.innerWidth < OPENS_FROM || (!panel().open && !fits()) || open()) opened.add(request)
  })

  // Plan mode is forgotten when a session is left. Coming back to a plan that waits turns it on again, once per visit.
  const visited = { session: undefined as string | undefined }
  createEffect(() => {
    // Empty may only mean that the session's status is not here yet, so it does not count as the visit.
    if (!props.sessionID || view().state === "empty" || visited.session === props.sessionID) return
    visited.session = props.sessionID
    if (view().state === "ready" || view().state === "drafting") planMode.setEnabled(true)
    // Plan mode comes back from Settings with the session (plan-mode.tsx), but its plan can have been approved meanwhile.
    if (view().approved && waited.has(props.sessionID)) planMode.setEnabled(false)
  })
  createEffect(() => {
    if (!props.sessionID || view().state === "empty") return
    if (view().state === "ready" || view().state === "drafting") return void waited.add(props.sessionID)
    waited.delete(props.sessionID)
  })

  // Approved in another window: this composer's next message belongs to the run, not to a new plan. The approval itself
  // says it, not a running plan: the engine saves it before the session counts as busy.
  createEffect(
    on(
      () => ({
        session: props.sessionID,
        ready: view().state === "ready",
        approved: !!view().approved,
        versions: view().versions.length,
      }),
      (now, before) => {
        if (!before || now.session !== before.session) return
        if (before.ready && now.approved) planMode.setEnabled(false)
        // An undo took the approval back and wrote no version: the plan waits again, so the person is planning again.
        if (before.approved && now.ready && now.versions <= before.versions) planMode.setEnabled(true)
      },
    ),
  )

  // Drawn from an effect: while the app moves to another session it works both out side by side, and a dock that read
  // the plan itself could stay behind over a session that has none.
  const [drawn, setDrawn] = createSignal<Plan.View["state"]>()
  createEffect(() => setDrawn(plan.failed() ? undefined : view().state))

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

  // The dock is drawn anew while the approval is on its way, and the button that had the focus goes with it.
  const approve = async () => {
    const sent = await actions.approve()
    if (document.activeElement !== document.body) return
    if (sent) return props.sessionID ? planComposer(props.sessionID)?.focus() : undefined
    document.querySelector<HTMLElement>('[data-vxs-plan="dock"] [data-plan-action="approve"]')?.focus()
  }

  return (
    <Switch>
      <Match when={drawn() === "ready" && !props.hidden}>
        <section
          data-vxs-plan="dock"
          data-state="ready"
          data-shown={panel().open && panel().active === "plan" ? "" : undefined}
          aria-label={language.t("vxs.plan.dock.readyAria")}
        >
          <span data-slot="glyph" aria-hidden="true">
            <VxsIcon name="checklist" size={14} />
          </span>
          <span data-slot="text">{ready()}</span>
          <VxsButton kind="ghost" size={24} onClick={open}>
            {language.t("vxs.plan.dock.open")}
          </VxsButton>
          <Action
            kind="primary"
            action="approve"
            size={24}
            off={
              limits.offline() ??
              limits.noModel() ??
              (planUnsaved(props.sessionID) ? language.t("vxs.plan.footer.unsaved") : undefined)
            }
            busy={actions.pending()}
            tip={actions.mode() === "full" ? language.t("vxs.plan.footer.fullTip") : undefined}
            onPress={() => void approve()}
          >
            {language.t("vxs.plan.footer.approve")}
          </Action>
        </section>
      </Match>
      <Match when={drawn() === "running"}>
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
