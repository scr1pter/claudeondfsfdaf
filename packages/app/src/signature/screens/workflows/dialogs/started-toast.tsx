// "Workflow started" (Workflows board, workflow=sent): the toast recipe's card with a running mark in front, wider than
// the others. Its look is in dialogs.css.
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { fromToast, TASKS_PANE } from "@/signature/frame/toast-focus"
import { LiveOrbit } from "@/signature/header/live-popover"

export function showStartedToast(words: { title: string; text: string; action: string }, open: () => void) {
  return showVxsToast({
    title: words.title,
    description: words.text,
    icon: (
      <span data-vxs-workflow-started="">
        <LiveOrbit size={12} spin />
      </span>
    ),
    actions: [{ label: words.action, onClick: () => fromToast(open, TASKS_PANE) }],
  })
}
