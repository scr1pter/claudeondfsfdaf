// One coordinated run in the drawer: its state, objective, progress and tasks, and what can be done with it.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createSignal, Match, on, onCleanup, Show, Switch } from "solid-js"
import { ParallelDiffReview } from "@/components/parallel-diff-review"
import type { SwarmRunRecord } from "@/pages/layout-new"
import { hasDoor, type DoorID } from "../../../frame/doors"
import { useFrameContext } from "../../../frame/frame-context"
import {
  ago,
  roleKey,
  runProgress,
  runResumable,
  runStatus,
  runWhen,
  runWorking,
  taskState,
  workerName,
  type Phrase,
} from "./model"
import { FailedGlyph, Keyed, RunGlyph, useWorkspaceError } from "./parts"

const CONFIRM = 3500

// U26C brings this overlay and adds its id to the doors. Until it is registered the drawer keeps today's review inline.
const SELECTIVE_REVIEW: string = "selective-review"

export function RunDetail(props: { run: SwarmRunRecord; now: number; onReview: () => void }) {
  const ctx = useFrameContext()
  const say = (phrase: Phrase) => ctx.t(phrase.key, phrase.params)
  const line = () => {
    const when = runWhen(props.run)
    const progress = runProgress(props.run)
    return [...(progress ? [say(progress)] : []), ctx.t(when.key, { ago: say(ago(when.at, props.now)) })].join(" · ")
  }
  return (
    <div data-part="detail-scroll">
      <h3>{props.run.name}</h3>
      <div data-part="run-line" role="status">
        <RunGlyph tone={runStatus(props.run).tone} />
        <span>
          <span data-part="run-word">{ctx.t(runStatus(props.run).word)}</span> · {line()}
        </span>
      </div>
      <p data-part="objective">{props.run.objective}</p>
      <div
        role="progressbar"
        data-part="progress"
        data-tone={runStatus(props.run).tone}
        aria-label={ctx.t("vxs.runs.progress")}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow={props.run.progress}
      >
        <span style={{ width: `${props.run.progress}%` }} />
      </div>
      <div data-part="tasks">
        <Keyed each={props.run.tasks}>{(task) => <TaskCard task={task()} />}</Keyed>
      </div>
      <Show when={props.run.status === "needs review" && props.run.diff}>
        {(diff) => (
          <div data-part="diff">
            <Show
              when={hasDoor(SELECTIVE_REVIEW as DoorID)}
              fallback={
                <ParallelDiffReview
                  diff={diff()}
                  onMergeSelection={(selection) => ctx.bridge.runs.mergeSelection(props.run.id, selection)}
                />
              }
            >
              <VxsButton
                onClick={() => {
                  props.onReview()
                  ctx.overlays.open(SELECTIVE_REVIEW, { run: props.run.id })
                }}
              >
                {ctx.t("vxs.runs.review")}
              </VxsButton>
            </Show>
          </div>
        )}
      </Show>
    </div>
  )
}

function TaskCard(props: { task: SwarmRunRecord["tasks"][number] }) {
  const ctx = useFrameContext()
  const state = () => taskState(props.task.status)
  const workspace = () => ctx.bridge.parallelRecords().find((record) => record.id === props.task.workspaceId)
  const worker = () => workerName(props.task, workspace()?.name)
  const role = () => [ctx.t(roleKey(props.task.role)), ...(worker() ? [worker()] : [])].join(" · ")
  return (
    <div data-part="task" data-state={state()}>
      <div data-part="task-head">
        <span data-part="task-mark" role="img" aria-label={ctx.t(`vxs.runs.task.${state()}`)}>
          <Switch fallback={<span data-part="dot" />}>
            <Match when={state() === "waiting"}>
              <span data-part="ring" />
            </Match>
            <Match when={state() === "failed"}>
              <FailedGlyph size={10} />
            </Match>
          </Switch>
        </span>
        <span data-part="task-title" title={props.task.title}>
          {props.task.title}
        </span>
        <span data-part="role">{role()}</span>
      </div>
      <div data-part="task-line">
        <span>{props.task.lastAction}</span>
        {/* A worker whose workspace is gone has nothing to open. */}
        <Show when={workspace()?.id}>
          {(id) => (
            <button
              type="button"
              data-part="link"
              title={worker() ? ctx.t("vxs.runs.task.openTip", { name: worker()! }) : ctx.t("vxs.runs.task.openThis")}
              onClick={() => ctx.bridge.open.workspace(id())}
            >
              {ctx.t("vxs.runs.task.open")}
            </button>
          )}
        </Show>
      </div>
    </div>
  )
}

/** Stop or Resume, Discard and Merge. Discard and Merge ask by a second press, as today. */
export function RunActionsBar(props: { run: SwarmRunRecord; onGone: () => void }) {
  const ctx = useFrameContext()
  const runs = () => ctx.bridge.runs
  const [armed, setArmed] = createSignal<"discard" | "merge">()
  let timer: ReturnType<typeof setTimeout> | undefined
  const disarm = () => {
    clearTimeout(timer)
    setArmed(undefined)
  }
  onCleanup(() => clearTimeout(timer))
  createEffect(on([() => props.run.id, () => props.run.status], disarm, { defer: true }))

  const error = useWorkspaceError()
  const act = (action: (id: string) => Promise<void>) => error.during(() => action(props.run.id))
  const twice = (name: "discard" | "merge", action: () => void) => {
    if (armed() === name) {
      disarm()
      action()
      return
    }
    disarm()
    setArmed(name)
    timer = setTimeout(disarm, CONFIRM)
  }
  const stopping = () => runs().stopping(props.run.id)
  const review = () => props.run.status === "needs review"

  return (
    <div data-part="run-actions">
      <Show when={runWorking(props.run)}>
        {/* Not `disabled`: a disabled button drops the keyboard, and the page behind the drawer would take it. */}
        <VxsButton
          kind="danger"
          aria-disabled={stopping()}
          aria-busy={stopping()}
          onClick={() => !stopping() && void act(runs().stop)}
        >
          {ctx.t(stopping() ? "vxs.runs.stopping" : "vxs.runs.stop")}
        </VxsButton>
      </Show>
      <Show when={runResumable(props.run)}>
        <VxsButton onClick={() => void act(runs().resume)}>{ctx.t("vxs.runs.resume")}</VxsButton>
      </Show>
      <span data-part="space" />
      <VxsButton
        kind={armed() === "discard" ? "danger" : "ghost"}
        onClick={() => twice("discard", () => void act(runs().discard).then(props.onGone))}
      >
        {ctx.t(armed() === "discard" ? "vxs.runs.discardConfirm" : "vxs.runs.discard")}
      </VxsButton>
      <Show when={runWorking(props.run) || review()}>
        <span title={ctx.t(review() ? "vxs.runs.mergeTip" : "vxs.runs.mergeWait")}>
          <VxsButton kind="primary" disabled={!review()} onClick={() => twice("merge", () => void act(runs().merge))}>
            {ctx.t(armed() === "merge" ? "vxs.runs.mergeConfirm" : "vxs.runs.merge")}
          </VxsButton>
        </span>
      </Show>
    </div>
  )
}
