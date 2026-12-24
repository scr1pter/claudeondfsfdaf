// "Selective review" on its own (Workflows board, surface=merge): the combined diff of a coordinated run, or one
// agent's, approved change by change. Open it with
//   ctx.overlays.open("selective-review", { run: id })        // closing goes back to that run
//   ctx.overlays.open("selective-review", { workspace: id })
import { Dialog } from "@kobalte/core/dialog"
import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { useFrameContext } from "@/signature/frame/frame-context"
import type { OverlayProps } from "@/signature/registry/overlays"
import {
  mergeApproved,
  readAgain,
  mergeRunApproved,
  pendingStep,
  readTarget,
  reviewNote,
  reviewRecord,
  watchReview,
  type Target,
} from "./actions"
import { Nothing, SelectiveDiff } from "./diff"
import { changesOf, isClosed, isInPlace, isWorking, sameChanges, type Changes } from "./model"
import { ActionButton, ReviewClose, ReviewModal, ReviewNoteLine } from "./parts"
import { createApprovals } from "./selection"
import { approvedLabel, intoLabel } from "./labels"

export function SelectiveReview(props: OverlayProps<{ workspace?: string; run?: string }>) {
  const ctx = useFrameContext()
  // The one it was opened for, whatever is selected elsewhere meanwhile.
  const run = props.run
  const id = run ?? props.workspace ?? ""
  onCleanup(watchReview(id))
  const subject = createMemo<{ name: string; changes: Changes; open: boolean } | undefined>((last) => {
    if (run) {
      const found = ctx.bridge.swarmRuns().find((item) => item.id === run)
      return found
        ? { name: found.name, changes: changesOf(found), open: found.status === "needs review" }
        : last && { ...last, open: false }
    }
    const found = reviewRecord(ctx.bridge, id)
    return found
      ? {
          name: found.name,
          changes: changesOf(found),
          open: !isClosed(found) && !isWorking(found) && !isInPlace(found),
        }
      : last && { ...last, open: false }
  })
  const changes = createMemo(() => subject()?.changes ?? changesOf(), undefined, { equals: sameChanges })
  const approvals = createApprovals(() => id, changes)
  const merging = () => !!pendingStep(id)
  // Named on the button, and in a line of its own once a merge stopped because another one is checked out.
  const [target, setTarget] = createSignal<Target>()
  const readBranch = () => {
    setTarget(undefined)
    void readTarget(() => (run ? ctx.bridge.runs : ctx.bridge.workspaces).branch(id)).then(setTarget)
  }
  readBranch()
  const goesTo = () => {
    if (run)
      return intoLabel(
        ctx.t,
        ctx.bridge.swarmRuns().find((item) => item.id === run)?.sourcePath ?? "",
        target()?.branch,
      )
    const record = reviewRecord(ctx.bridge, id)
    if (record?.swarmRole === "worker") return ctx.t("vxs.review.intoRun")
    return intoLabel(ctx.t, record?.sourcePath ?? "", target()?.branch)
  }
  const otherBranch = () => {
    const note = reviewNote(id)
    return !!note && "key" in note && note.key === "vxs.review.branchChanged"
  }
  const leave = () => {
    props.close()
    if (run) ctx.bridge.open.run(run)
  }
  const merge = async () => {
    const chosen = approvals.chosen()
    const act = run ? mergeRunApproved : mergeApproved
    if (!(await act(ctx.bridge, id, chosen.selection, chosen.keys, target()))) return readBranch()
    approvals.forget(id, chosen.keys)
    if (panel?.isConnected) leave()
  }
  let panel: HTMLElement | undefined
  // The line leaves with its button: the keyboard then stays in the dialog.
  const retry = () =>
    void readAgain(ctx.bridge, id).then(() =>
      requestAnimationFrame(() => {
        if (panel?.isConnected && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
      }),
    )

  return (
    <ReviewModal kind="dialog" close={leave} ref={(element) => (panel = element)}>
      <header class="vxs-rv-dialog-head">
        <div>
          <Dialog.Title>{ctx.t("vxs.review.selective")}</Dialog.Title>
          <div class="vxs-rv-dialog-name">{subject()?.name}</div>
          <Dialog.Description>{ctx.t("vxs.review.selectiveLine")}</Dialog.Description>
        </div>
        <ReviewClose label={ctx.t("vxs.review.closeSelective")} />
      </header>
      <div class="vxs-rv-dialog-body">
        <Show when={approvals.files().length} fallback={<Nothing card>{ctx.t("vxs.review.noDiff")}</Nothing>}>
          <SelectiveDiff
            files={approvals.files()}
            approved={approvals.approved()}
            onToggle={approvals.toggle}
            locked={!subject()?.open || merging()}
          />
        </Show>
      </div>
      <ReviewNoteLine id={id} retry={run ? undefined : retry} />
      <Show when={otherBranch() && target()}>
        <div class="vxs-rv-note" role="status">
          {goesTo()}
        </div>
      </Show>
      <footer class="vxs-rv-dialog-foot">
        <span role="status">{approvedLabel(ctx.t, approvals.count())}</span>
        <VxsButton kind="ghost" onClick={leave}>
          {ctx.t("vxs.review.cancel")}
        </VxsButton>
        <ActionButton
          kind="primary"
          title={target() && goesTo()}
          off={!subject()?.open || merging() || !target() || !approvals.count().approved}
          press={() => void merge()}
        >
          {ctx.t(merging() ? "vxs.review.merging" : "vxs.review.mergeApproved")}
        </ActionButton>
      </footer>
    </ReviewModal>
  )
}
