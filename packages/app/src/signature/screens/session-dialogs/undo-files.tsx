// Files changed since an undo, asked before a restore or a further undo. No board draws it: it is built like Delete
// session, with the check boxes of the push dialogs.
import { Dialog } from "@kobalte/core/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { For, Show } from "solid-js"
import type { UndoFilesProps } from "@/components/session/undo-files-dialog"
import { useLanguage } from "@/context/language"
import { Check, CloseButton, SessionDialog } from "./frame"

export function UndoFilesDialog(props: UndoFilesProps) {
  const language = useLanguage()
  return (
    <SessionDialog name="undo-files" width={440} alert opener={props.opener}>
      <VxsDialogBody>
        <div>
          <Dialog.Title data-part="title">{language.t("session.undoFiles.title")}</Dialog.Title>
          <Dialog.Description data-part="delete-text">{language.t("session.undoFiles.description")}</Dialog.Description>
        </div>
        <div data-part="checks">
          <For each={props.changed.files}>
            {(item) => (
              <Check
                checked={props.picked().includes(item.file)}
                note={language.t(item.removed ? "session.undoFiles.useNone" : "session.undoFiles.use")}
                onChange={(on) => props.onPick(item.file, on)}
              >
                {item.file}
              </Check>
            )}
          </For>
        </div>
        <Show when={props.changed.uncovered}>
          <p data-part="note">{language.t("session.undoFiles.uncovered")}</p>
        </Show>
      </VxsDialogBody>
      <VxsDialogFooter>
        <CloseButton onClick={props.onCancel}>{language.t("common.cancel")}</CloseButton>
        <VxsButton kind="primary" onClick={props.onConfirm}>
          {language.t(props.undo ? "session.undoFiles.undo" : "session.undoFiles.restore")}
        </VxsButton>
      </VxsDialogFooter>
    </SessionDialog>
  )
}
