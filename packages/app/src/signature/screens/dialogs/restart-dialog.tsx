// The question before a restart into an update that would stop agents (More board, menu=update). Update asks it
// in every form of the sidebar (sidebar/footer/update.tsx); with nothing running it restarts at once.
import { Dialog } from "@kobalte/core/dialog"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { useFrameContext } from "../../frame/frame-context"
import { BoardDialog, BoardDialogFooter } from "./board-dialog"

export function RestartDialog(props: { version: string; stopping: number; onClose(): void; onRestart(): void }) {
  const ctx = useFrameContext()
  // What opens by itself waits until this is answered. One of today's dialogs that cannot wait takes its place, and
  // Update stays.
  useDialog().hold(props.onClose)
  return (
    <BoardDialog name="update" width={440} role="alertdialog" onClose={props.onClose}>
      <div data-part="question">
        <Dialog.Title data-part="title">{ctx.t("vxs.sidebar.update.confirm", { version: props.version })}</Dialog.Title>
        <Dialog.Description as="p" data-part="description">
          {ctx.t(props.stopping === 1 ? "vxs.sidebar.update.stopsOne" : "vxs.sidebar.update.stopsMany", {
            count: props.stopping,
          })}
        </Dialog.Description>
      </div>
      <BoardDialogFooter>
        <VxsButton kind="ghost" onClick={props.onClose}>
          {ctx.t("vxs.sidebar.update.later")}
        </VxsButton>
        <VxsButton kind="primary" onClick={props.onRestart}>
          {ctx.t("vxs.sidebar.update.restart")}
        </VxsButton>
      </BoardDialogFooter>
    </BoardDialog>
  )
}
