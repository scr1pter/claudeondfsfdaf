// Reset workspace and Delete workspace, asked from the branch menu of a new session. No board draws them: they are the
// Delete session dialog (SessionTools board, overlay=delete) with the words of today's two dialogs. The work and what
// the note says are the caller's (components/workspace-actions.tsx).
import { Dialog } from "@kobalte/core/dialog"
import { useDialog } from "@vectordevai/ui/context/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import type { WorkspaceQuestionProps } from "@/components/workspace-actions"
import { useLanguage } from "@/context/language"
import { CloseButton, SessionDialog } from "./frame"

export function WorkspaceDialog(props: WorkspaceQuestionProps) {
  const dialog = useDialog()
  const language = useLanguage()
  return (
    <SessionDialog name="workspace" width={440} alert ready={!props.checking}>
      <VxsDialogBody>
        <div>
          <Dialog.Title data-part="title">{props.title}</Dialog.Title>
          <Dialog.Description data-part="delete-text">{props.question}</Dialog.Description>
          <p data-part="workspace-note">{props.note}</p>
        </div>
      </VxsDialogBody>
      <VxsDialogFooter>
        <CloseButton>{language.t("vxs.dialogs.cancel")}</CloseButton>
        <VxsButton
          kind="danger"
          disabled={props.checking}
          onClick={() => {
            dialog.close()
            props.onConfirm()
          }}
        >
          {props.confirm}
        </VxsButton>
      </VxsDialogFooter>
    </SessionDialog>
  )
}
