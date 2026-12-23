// One coordinated run in the drawer: its state, objective, progress and tasks, and what can be done with it.
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { createEffect, createMemo, createSignal, Match, on, onCleanup, Show, Switch } from "solid-js"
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
import { FailedGlyph, Keyed, RunGlyph, useRunAction } from "./parts"

const CONFIRM = 3500

// U26C brings this overlay and adds its id to the doors. Until it is registered the drawer keeps today's review inline.
const SELECTIVE_REVIEW: string = "selective-review"

export function RunDetail(props: { run: SwarmRunRecord; now: number; onReview: () => void }) {
  const ctx = useFrameContext()
  const action = useRunAction(() => props.run.id)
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
                  disabled={Boolean(action.now())}
                  onMergeSelection={(selection) =>
                    action.act("part", (id) => ctx.bridge.runs.mergeSelection(id, selection))
                  }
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
  // A memo, since every reload brings a new record of the same run: only another run or state takes the question back.
  const question = createMemo(() => `${props.run.id} ${props.run.status}`)
  createEffect(on(question, disarm, { defer: true }))

  const action = useRunAction(() => props.run.id)
  const stopping = () => runs().stopping(props.run.id)
  const review = () => props.run.status === "needs review"
  // One thing at a time for a run. Not `disabled`: a disabled button drops the keyboard, and the page behind the drawer
  // would take it.
  const busy = () => stopping() || Boolean(action.now())
  const twice = (name: "discard" | "merge", run: () => void) => {
    if (busy()) return
    if (armed() === name) {
      disarm()
      run()
      return
    }
    disarm()
    setArmed(name)
    timer = setTimeout(disarm, CONFIRM)
  }
  const discardLabel = () => {
    if (action.now() === "discard") return ctx.t("vxs.runs.discarding")
    return ctx.t(armed() === "discard" ? "vxs.runs.discardConfirm" : "vxs.runs.discard")
  }
  const mergeLabel = () => {
    if (action.now() === "merge") return ctx.t("vxs.runs.merging")
    return ctx.t(armed() === "merge" ? "vxs.runs.mergeConfirm" : "vxs.runs.merge")
  }

  return (
    <div data-part="run-actions">
      <Show when={runWorking(props.run)}>
        <VxsButton
          kind="danger"
          aria-disabled={busy()}
          aria-busy={stopping()}
          onClick={() => !busy() && void action.act("stop", runs().stop)}
        >
          {ctx.t(stopping() ? "vxs.runs.stopping" : "vxs.runs.stop")}
        </VxsButton>
      </Show>
      <Show when={runResumable(props.run)}>
        <VxsButton
          aria-disabled={busy()}
          aria-busy={action.now() === "resume"}
          onClick={() => !busy() && void action.act("resume", runs().resume)}
        >
          {ctx.t(action.now() === "resume" ? "vxs.runs.resuming" : "vxs.runs.resume")}
        </VxsButton>
      </Show>
      <span data-part="space" />
      <VxsButton
        kind={armed() === "discard" ? "danger" : "ghost"}
        aria-disabled={busy()}
        aria-busy={action.now() === "discard"}
        onClick={() => twice("discard", () => void action.act("discard", runs().discard).then(props.onGone))}
      >
        {discardLabel()}
      </VxsButton>
      <Show when={runWorking(props.run) || review()}>
        <span title={ctx.t(review() ? "vxs.runs.mergeTip" : "vxs.runs.mergeWait")}>
          <VxsButton
            kind="primary"
            disabled={!review()}
            aria-disabled={busy() || !review()}
            aria-busy={action.now() === "merge"}
            onClick={() => twice("merge", () => void action.act("merge", runs().merge))}
          >
            {mergeLabel()}
          </VxsButton>
        </span>
      </Show>
    </div>
  )
}
