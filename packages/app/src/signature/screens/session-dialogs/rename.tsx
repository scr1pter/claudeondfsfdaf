// Rename a session. No board draws it; it is the board's dialog with one field, over today's rename
// (components/session/session-actions.ts).
import { useDialogContext } from "@kobalte/core/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { createSignal, createUniqueId } from "solid-js"
import { useLanguage } from "@/context/language"
import { CloseButton, LabelledField, SessionDialog } from "./frame"

export function RenameDialog(props: {
  sessionID: string
  name: string
  /** Rejects when the rename fails; the failure is already shown as a toast. */
  onRename: (sessionID: string, title: string) => Promise<unknown>
  pending: () => boolean
}) {
  const dialog = useDialogContext()
  const language = useLanguage()
  const id = createUniqueId()
  // Read once: a title that arrives while the user types must not replace what they typed.
  const current = props.name
  const [value, setValue] = createSignal(current)
  let field: HTMLInputElement | undefined
  const submit = () => {
    const next = value().trim()
    if (!next || next === current) return dialog.close()
    void props.onRename(props.sessionID, next).then(
      () => dialog.close(),
      () => undefined,
    )
  }
  return (
    <SessionDialog
      name="rename"
      width={440}
      title={language.t("vxs.dialogs.rename.title")}
      description={language.t("vxs.dialogs.rename.description")}
      initialFocus={() => field}
    >
      <form
        data-part="form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!props.pending()) submit()
        }}
      >
        <VxsDialogBody>
          <LabelledField
            id={id}
            ref={(el) => (field = el)}
            type="text"
            label={language.t("vxs.dialogs.rename.title")}
            hideLabel
            value={value()}
            onValue={setValue}
          />
        </VxsDialogBody>
        <VxsDialogFooter>
          <CloseButton>{language.t("vxs.dialogs.cancel")}</CloseButton>
          <VxsButton type="submit" kind="primary" disabled={!value().trim() || props.pending()}>
            {language.t("vxs.dialogs.rename.title")}
          </VxsButton>
        </VxsDialogFooter>
      </form>
    </SessionDialog>
  )
}
