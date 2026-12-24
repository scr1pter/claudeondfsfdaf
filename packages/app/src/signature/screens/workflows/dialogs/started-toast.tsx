// "Workflow started" (Workflows board, workflow=sent): the toast recipe's card with a running mark in front, wider and
// above the message box. The frame's one toast region shows it.
import { Toast, toaster } from "@kobalte/core/toast"
import { LiveOrbit } from "@/signature/header/live-popover"

export function showStartedToast(words: { title: string; text: string; action: string }, open: () => void) {
  return toaster.show((toast) => (
    <Toast toastId={toast.toastId} data-vxs="toast" data-variant="card" data-vxs-workflow-started="">
      <span data-part="mark" aria-hidden="true">
        <LiveOrbit size={12} spin />
      </span>
      <div data-part="content">
        <Toast.Title data-part="title">{words.title}</Toast.Title>
        <Toast.Description data-part="description">{words.text}</Toast.Description>
      </div>
      <button
        type="button"
        data-vxs="toast-action"
        onClick={() => {
          open()
          toaster.dismiss(toast.toastId)
        }}
      >
        {words.action}
      </button>
    </Toast>
  ))
}
