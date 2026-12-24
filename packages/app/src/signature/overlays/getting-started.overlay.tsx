// Getting started (More board, open=getting): the three first steps, the tour, and where things are. The steps, what
// counts as done and what their buttons do are NewLayout's (ctx.bridge.gettingStarted), as in today's checklist; this
// file only gives them the board's look and words.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogHeader } from "@vectordevai/ui/signature/recipes/dialog"
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createEffect, For, on, Show, type JSX } from "solid-js"
import { useServer } from "@/context/server"
import { useTabs } from "@/context/tabs"
import type { ProgressStep } from "@/features/onboarding/onboarding"
import { readOnboardingFlags } from "@/features/onboarding/onboarding-progress"
import { OffInLocal } from "@/features/local/off-in-local"
import { openDoor } from "../frame/doors"
import { useFrameContext } from "../frame/frame-context"
import { panels } from "../registry/load.glob"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { BoardDialog } from "../screens/dialogs/board-dialog"
import { isFirstStart, markFirstStartSeen } from "../screens/getting-started/first-start"
import { useOwnKeys } from "../screens/getting-started/own-keys"
import { SPOTS, spotPlace, spotThere, spotTitle } from "../screens/getting-started/where"
import { useAccountRow } from "../sidebar/footer/account"

function GettingStarted(props: OverlayProps) {
  const ctx = useFrameContext()
  const ownKeys = useOwnKeys()
  const dialog = useDialog()
  const server = useServer()
  const tabs = useTabs()
  const account = useAccountRow()
  const steps = () => ctx.bridge.gettingStarted.steps()
  const count = () => ({ done: ctx.bridge.gettingStarted.done(), total: steps().length })
  const plan = () => {
    const row = account.row()
    return row.kind === "account" && row.subscribed ? row.plan : undefined
  }
  /** Leaves by the person's own hand, and does what they chose. */
  const leave = (next?: () => void) => {
    markFirstStartSeen()
    props.close()
    next?.()
  }
  /** The model step's own buttons close the dialog themselves, or keep it while the person signs in in the browser. */
  const connect = (go: () => void) => {
    markFirstStartSeen()
    go()
  }

  const title = (step: ProgressStep) => {
    if (step.id === "provider") return ctx.t("vxs.gettingStarted.provider")
    if (step.id === "project") return ctx.t("vxs.gettingStarted.project")
    return ctx.t("vxs.gettingStarted.task")
  }
  const detail = (step: ProgressStep) => {
    if (step.id === "task") return ctx.t(step.done ? "vxs.gettingStarted.task.done" : "vxs.gettingStarted.task.detail")
    if (!step.done) return step.detail
    if (step.id === "project") return ctx.t("vxs.gettingStarted.project.done", { name: ctx.bridge.projectName() ?? "" })
    const name = plan()
    if (name) return ctx.t("vxs.gettingStarted.provider.codium", { plan: name })
    return ctx.t("vxs.gettingStarted.provider.done")
  }

  /** The open one; a first run's message box stands in a folder that is none. */
  const repository = () =>
    (steps().find((step) => step.id === "project")?.done ? ctx.bridge.repository() : undefined) ??
    ctx.bridge.lastRepository()
  /** A new session in the repository, its message box holding the first task; an unsent message is never replaced. */
  const tryIt = (directory: string) =>
    leave(() => tabs.newDraft({ server: server.key, directory }, ctx.t("vxs.gettingStarted.task.prompt")))
  const hostModels = async () => {
    const { DialogLocalSetup } = await import("@/features/local/setup-wizard")
    void dialog.show(() => <DialogLocalSetup />)
  }
  /** The first step still to do has the filled button. */
  const kind = (step: ProgressStep) => (steps().find((item) => !item.done)?.id === step.id ? "primary" : "secondary")

  // A step's button leaves with the step: the focus goes on to the next one, or to the dialog after the last.
  let list: HTMLDivElement | undefined
  createEffect(
    on(
      () => count().done,
      () =>
        queueMicrotask(() => {
          if (document.activeElement !== document.body) return
          const next = list?.querySelector<HTMLElement>("button") ?? list?.closest<HTMLElement>('[role="dialog"]')
          next?.focus({ preventScroll: true })
        }),
      { defer: true },
    ),
  )

  // A first start opens it in every window; closed in one, it has been seen in all.
  const first = isFirstStart(readOnboardingFlags())
  makeEventListener(window, "storage", () => {
    if (first && !isFirstStart(readOnboardingFlags())) props.close()
  })

  const actions = (step: ProgressStep): JSX.Element => {
    if (step.id === "provider")
      return (
        <>
          <Show when={step.secondary}>
            {(other) => (
              <VxsButton kind="ghost" onClick={() => connect(other().onGo)}>
                {other().label}
              </VxsButton>
            )}
          </Show>
          <VxsButton kind={kind(step)} onClick={() => connect(step.onGo)}>
            {step.cta}
          </VxsButton>
        </>
      )
    if (step.id === "project")
      return (
        <VxsButton kind={kind(step)} onClick={() => leave(ctx.bridge.open.folder)}>
          {ctx.t("vxs.gettingStarted.project.open")}
        </VxsButton>
      )
    return (
      <Show when={repository()}>
        {(directory) => (
          <VxsButton
            kind={kind(step)}
            title={ctx.t("vxs.gettingStarted.task.tryTip")}
            onClick={() => tryIt(directory())}
          >
            {ctx.t("vxs.gettingStarted.task.try")}
          </VxsButton>
        )}
      </Show>
    )
  }

  return (
    // It may open by itself, so the focus starts on the dialog and no control lights up before a key is pressed.
    <BoardDialog name="getting-started" width={560} focus={(panel) => panel} onClose={leave}>
      <VxsDialogHeader
        title={ctx.t("vxs.gettingStarted.title")}
        description={
          count().done < count().total
            ? ctx.t("vxs.gettingStarted.progress", count())
            : ctx.t("vxs.gettingStarted.allDone")
        }
        closeLabel={ctx.t("vxs.gettingStarted.close")}
        closeTitle={ctx.t("vxs.gettingStarted.closeTip")}
      />
      <div
        data-part="meter"
        role="progressbar"
        aria-label={ctx.t("vxs.gettingStarted.meter")}
        aria-valuemin={0}
        aria-valuemax={count().total}
        aria-valuenow={count().done}
        aria-valuetext={ctx.t("vxs.gettingStarted.meterText", count())}
      >
        <span style={{ width: `${Math.floor((count().done / Math.max(1, count().total)) * 100)}%` }} />
      </div>
      <VxsDialogBody>
        <div ref={list} role="list" aria-label={ctx.t("vxs.gettingStarted.steps")} data-part="steps">
          {/* By id: the steps are new objects each time one of them changes, and a focused button must stay. */}
          <For each={steps().map((step) => step.id)}>
            {(id) => (
              <Show when={steps().find((step) => step.id === id)}>
                {(step) => (
                  <>
                    <div role="listitem" data-part="step" data-done={step().done ? "" : undefined}>
                      <span data-part="glyph" aria-hidden="true">
                        <Show when={step().done} fallback={<TodoGlyph />}>
                          <DoneGlyph />
                        </Show>
                      </span>
                      <span data-part="words">
                        <span data-part="step-title">
                          <span data-part="state">
                            {ctx.t(step().done ? "vxs.gettingStarted.done" : "vxs.gettingStarted.todo")}:{" "}
                          </span>
                          {title(step())}
                        </span>
                        <span data-part="detail">{detail(step())}</span>
                      </span>
                      <Show when={!step().done}>{actions(step())}</Show>
                    </div>
                    <Show when={id === "provider" && !step().done}>
                      <div role="listitem" data-part="step">
                        <span data-part="glyph" aria-hidden="true" />
                        <span data-part="words">
                          <span data-part="step-title">{ctx.t("vxs.gettingStarted.host")}</span>
                          <span data-part="detail">{ctx.t("vxs.gettingStarted.host.detail")}</span>
                          {/* With Vector Local on, free models are off; the step above still offers them. */}
                          <OffInLocal source="vector-free-models" named />
                        </span>
                        <VxsButton
                          data-action="onboarding-models-you-host"
                          onClick={() => leave(() => void hostModels())}
                        >
                          {ctx.t("vxs.gettingStarted.host.setUp")}
                        </VxsButton>
                      </div>
                    </Show>
                  </>
                )}
              </Show>
            )}
          </For>
        </div>
        <div data-part="actions">
          <VxsButton
            title={ctx.t("vxs.gettingStarted.tourTip")}
            onClick={() => leave(() => openDoor("walkthrough", { source: "started" }))}
          >
            {ctx.t("vxs.gettingStarted.tour")}
          </VxsButton>
          <VxsButton
            kind="ghost"
            title={ctx.t("vxs.gettingStarted.hideTip")}
            onClick={() =>
              leave(() => {
                ctx.bridge.gettingStarted.dismiss()
                showVxsToast({ title: ctx.t("vxs.gettingStarted.hidden") })
              })
            }
          >
            {ctx.t("vxs.gettingStarted.hide")}
          </VxsButton>
        </div>
        <h3>{ctx.t("vxs.gettingStarted.where")}</h3>
        <div role="list" aria-label={ctx.t("vxs.gettingStarted.where")}>
          <For each={SPOTS.filter(spotThere)}>
            {(spot) => (
              <div role="listitem" data-part="where">
                <span data-part="what">{spotTitle(ctx, spot, panels.get("plan") !== undefined)}</span>
                <span data-part="place">{spotPlace(ctx, spot, ownKeys)}</span>
              </div>
            )}
          </For>
        </div>
      </VxsDialogBody>
    </BoardDialog>
  )
}

const DoneGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5">
    <circle cx="6" cy="6" r="4.75" />
    <path d="M3.9 6.1l1.4 1.4 2.8-2.9" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
)

const TodoGlyph = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.25">
    <circle cx="6" cy="6" r="4.4" stroke-dasharray="2 2" />
  </svg>
)

export default defineOverlay({ id: "getting-started", component: GettingStarted })
