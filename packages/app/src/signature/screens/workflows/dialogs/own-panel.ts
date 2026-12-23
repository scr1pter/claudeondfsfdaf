// The dialog a form is drawn in, for the requests it makes (features/background-tasks/saved-workflow.ts). Another
// dialog can take its place without closing it, so it also counts as closed once it is gone.
import { useDialogContext } from "@kobalte/core/dialog"
import { onCleanup } from "solid-js"
import type { OwnPanel } from "@/features/background-tasks/saved-workflow"

export function useOwnPanel(): OwnPanel {
  const dialog = useDialogContext()
  const here = { value: true }
  onCleanup(() => (here.value = false))
  return { isOpen: () => here.value && dialog.isOpen(), close: () => here.value && dialog.close() }
}
