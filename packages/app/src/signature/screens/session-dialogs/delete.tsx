// Delete session (SessionTools board, overlay=delete). First the question; when an earlier release shared the session,
// the server answers with those links, and the second press deletes the local session alone. The work is the caller's
// (components/session/session-actions.ts), as in today's dialog.
import { Dialog, useDialogContext } from "@kobalte/core/dialog"
import { VxsButton } from "@vectordevai/ui/signature/recipes/button"
import { VxsDialogBody, VxsDialogFooter } from "@vectordevai/ui/signature/recipes/dialog"
import { For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type { DeleteSessionResult } from "@/components/session/session-action-dialogs"
import { useLanguage } from "@/context/language"
import { CloseButton, SessionDialog } from "./frame"

export function DeleteDialog(props: {
  sessionID: string
  name: string
  onDelete: (sessionID: string, acknowledgePublicShares: boolean) => Promise<DeleteSessionResult>
}) {
  // Its own: a late answer never closes a dialog that was opened since.
  const dialog = useDialogContext()
  const language = useLanguage()
  const [state, setState] = createStore({ links: [] as string[], busy: false })
  let cancel: HTMLButtonElement | undefined
  const remove = async () => {
    if (state.busy) return
    setState("busy", true)
    const result = await props.onDelete(props.sessionID, state.links.length > 0)
    setState("busy", false)
    if (result === true) return dialog.close()
    if (!result) return
    setState("links", [...result.links])
    // Another question than the one that was answered: an Enter still held down must not say yes to it.
    cancel?.focus()
  }
  return (
    <SessionDialog name="delete" width={440} alert>
      <VxsDialogBody>
        <div>
          <Dialog.Title data-part="title">{language.t("vxs.dialogs.delete.title")}</Dialog.Title>
          <Dialog.Description data-part="delete-text">
            {state.links.length
              ? language.t("session.delete.publicShare.warning")
              : language.t("session.delete.confirm", { name: props.name })}
          </Dialog.Description>
          <Show when={state.links.length}>
            <ul data-part="links" aria-label={language.t("vxs.dialogs.delete.links")}>
              <For each={state.links}>{(url) => <li>{url}</li>}</For>
            </ul>
          </Show>
        </div>
      </VxsDialogBody>
      <VxsDialogFooter>
        <CloseButton ref={(el) => (cancel = el)}>{language.t("vxs.dialogs.cancel")}</CloseButton>
        <VxsButton kind="danger" disabled={state.busy} onClick={() => void remove()}>
          {language.t(state.links.length ? "session.delete.publicShare.confirm" : "session.delete.button")}
        </VxsButton>
      </VxsDialogFooter>
    </SessionDialog>
  )
}
