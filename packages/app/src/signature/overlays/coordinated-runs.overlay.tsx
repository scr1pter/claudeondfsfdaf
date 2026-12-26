// The coordinated runs drawer (Workflows board, surface "drawer"): the open agent workspaces, the runs, and the chosen
// run's tasks with stop, resume, discard and merge. NewLayout polls the runs and does the work; this draws them.
import { Dialog } from "@kobalte/core/dialog"
import { useLayersAbove } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js"
import { useFrameContext } from "../frame/frame-context"
import { defineOverlay, type OverlayProps } from "../registry/overlays"
import { openWorkspaces, runStatus, shownRuns, workspaceTone } from "../screens/workflows/runs/model"
import { focusMore, forgetErrors, Keyed, useWorkspaceError } from "../screens/workflows/runs/parts"
import { RunActionsBar, RunDetail } from "../screens/workflows/runs/run-detail"

function CoordinatedRunsOverlay(props: OverlayProps) {
  const ctx = useFrameContext()
  const [now, setNow] = createSignal(Date.now())
  const clock = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(clock))
  let panel: HTMLDivElement | undefined
  // The launcher or a review takes this one's place: it has the keyboard, so the drawer does not hand it back.
  let replaced = false
  useLayersAbove({ panel: () => panel })
  onCleanup(focusMore)
  onCleanup(forgetErrors)

  const runs = () => shownRuns(ctx.bridge.swarmRuns())
  const selected = () => {
    const run = ctx.bridge.runs.selected()
    return run && runs().find((item) => item.id === run.id)
  }
  const error = useWorkspaceError(() => selected()?.id)
  onCleanup(error.clear)
  // NewLayout may choose no run, or a discarded one that is not listed: then the drawer opens on the first it shows.
  // It chooses right after it opened this, so the look waits for that.
  let opened = false
  createEffect(() => {
    const first = runs()[0]
    if (opened || !first) return
    opened = true
    queueMicrotask(() => !selected() && ctx.bridge.runs.select(first.id))
  })
  const workspaces = () => openWorkspaces(ctx.bridge.workspaceItems(), ctx.bridge.parallelRecords())
  // Pressing Stop, Resume or a second Discard takes the pressed button away: the drawer keeps the keyboard.
  createEffect(
    on(
      () => `${selected()?.id} ${selected()?.status}`,
      () =>
        requestAnimationFrame(() => {
          if (document.activeElement?.closest('[role="dialog"], [role="menu"]')) return
          panel?.focus({ preventScroll: true })
        }),
      { defer: true },
    ),
  )

  return (
    <Dialog open onOpenChange={(open) => !open && props.close()}>
      <Dialog.Portal>
        <Dialog.Overlay data-vxs="scrim" />
        <Dialog.Content
          ref={panel}
          class="vxs-runs"
          data-vector-coordinated-runs
          onOpenAutoFocus={(event: Event) => {
            // The drawer itself takes the focus, so no control draws a ring before a key is used.
            event.preventDefault()
            panel?.focus({ preventScroll: true })
          }}
          onCloseAutoFocus={(event: Event) => replaced && event.preventDefault()}
        >
          <header>
            <Dialog.Title as="h2">{ctx.t("vxs.runs.title")}</Dialog.Title>
            <VxsButton
              kind="accent"
              onClick={() => {
                replaced = true
                ctx.bridge.launcher.mode.set("swarm")
                ctx.overlays.open("launcher")
              }}
            >
              {ctx.t("vxs.runs.new")}
            </VxsButton>
            <Dialog.CloseButton
              data-vxs="dialog-close"
              aria-label={ctx.t("vxs.runs.close")}
              title={ctx.t("vxs.runs.closeTip")}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
              </svg>
            </Dialog.CloseButton>
          </header>
          <div data-part="columns">
            <nav aria-label={ctx.t("vxs.runs.nav")}>
              <Show when={workspaces().length}>
                <div data-part="section">{ctx.t("vxs.runs.workspaces")}</div>
                <For each={workspaces().map((entry) => entry.item.id)}>
                  {(id) => <WorkspaceRow id={id} onReview={() => (replaced = true)} />}
                </For>
              </Show>
              <div data-part="section" data-second={workspaces().length ? "" : undefined}>
                {ctx.t("vxs.runs.title")}
              </div>
              <Keyed
                each={runs()}
                fallback={
                  <div data-part="none">
                    <div>{ctx.t("vxs.runs.empty")}</div>
                    <div>{ctx.t("vxs.runs.emptyLine")}</div>
                  </div>
                }
              >
                {(run) => (
                  <button
                    type="button"
                    data-component="vxs-run-row"
                    data-focus-ring="inset"
                    data-part="run"
                    aria-current={selected()?.id === run().id ? "true" : "false"}
                    aria-label={`${run().name}, ${ctx.t(runStatus(run()).word)}, ${run().progress}%, ${run().currentStep}`}
                    onClick={() => ctx.bridge.runs.select(run().id)}
                  >
                    <span data-part="row-head">
                      <span data-part="dot" data-tone={runStatus(run()).tone} aria-hidden="true" />
                      <span data-part="row-name">{run().name}</span>
                      <span data-part="percent">{run().progress}%</span>
                    </span>
                    <span data-part="row-line">{run().currentStep}</span>
                  </button>
                )}
              </Keyed>
            </nav>
            <div data-part="detail">
              <Show when={error.text()}>
                <p data-part="error" role="alert">
                  {error.text()}
                </p>
              </Show>
              <Show when={selected()} fallback={<div data-part="pick">{ctx.t("vxs.runs.pick")}</div>}>
                {(run) => (
                  <>
                    <RunDetail run={run()} now={now()} onReview={() => (replaced = true)} />
                    <Show when={run().status !== "merged"}>
                      <RunActionsBar
                        run={run()}
                        onGone={() => {
                          const next = runs()[0]
                          if (!selected() && next) ctx.bridge.runs.select(next.id)
                        }}
                      />
                    </Show>
                  </>
                )}
              </Show>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog>
  )
}

function WorkspaceRow(props: { id: string; onReview: () => void }) {
  const ctx = useFrameContext()
  const entry = () =>
    openWorkspaces(ctx.bridge.workspaceItems(), ctx.bridge.parallelRecords()).find((item) => item.item.id === props.id)
  return (
    <Show when={entry()}>
      {(row) => {
        const item = () => row().item
        const record = () => row().record
        const meta = () => {
          const runtime = ctx.bridge.launcher.runtimeLabel(record().runtime)
          const files =
            record().changedFilesCount === 1
              ? ctx.t("vxs.runs.workspace.file", { runtime })
              : ctx.t("vxs.runs.workspace.files", { runtime, count: record().changedFilesCount })
          return [files, ...(record().teamId ? [ctx.t("vxs.runs.workspace.shared")] : [])].join(" · ")
        }
        const tip = () => {
          const status = item().status
          return [
            ctx.t("vxs.runs.workspace.tip", {
              name: item().name,
              status: `${status.slice(0, 1).toUpperCase()}${status.slice(1)}`,
              added: item().added,
              removed: item().removed,
            }),
            ...(record().lastAction ? [record().lastAction] : []),
          ].join("\n")
        }
        // A run's worker is reviewed with its run: alone, its work would go into the run's hidden copy. When the run is
        // no longer listed there is no other way to it.
        const review = () =>
          record().changedFilesCount > 0 &&
          record().mergeState === "none" &&
          !ctx.bridge.swarmRuns().some((run) => run.id === record().swarmRunId)
        return (
          <div data-part="workspace" data-review={review() ? "" : undefined}>
            <button
              type="button"
              data-component="vxs-run-row"
              data-focus-ring="inset"
              data-part="workspace-open"
              title={tip()}
              onClick={() => ctx.bridge.open.workspace(props.id)}
            >
              <span data-part="row-head">
                <span data-part="dot" data-tone={workspaceTone(item().status)} aria-hidden="true" />
                <span data-part="workspace-name">{item().name}</span>
                <span data-part="diff-count">
                  <span data-add>+{item().added}</span>
                  <span data-del>−{item().removed}</span>
                </span>
              </span>
              <span data-part="row-line">{meta()}</span>
            </button>
            <Show when={review()}>
              <button
                type="button"
                data-part="workspace-review"
                aria-label={ctx.t("vxs.runs.workspace.reviewAria", { name: item().name })}
                onClick={() => {
                  props.onReview()
                  ctx.bridge.open.review(props.id)
                }}
              >
                {ctx.t("vxs.runs.workspace.review")}
              </button>
            </Show>
          </div>
        )
      }}
    </Show>
  )
}

export default defineOverlay({ id: "coordinated-runs", component: CoordinatedRunsOverlay })
