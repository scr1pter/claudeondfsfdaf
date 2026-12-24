// The dialog the More board draws: Getting started, Send feedback, release notes and the restart-to-update question.
// Kobalte's modal dialog under the look of the dialog recipe (its data-vxs hooks), with what the recipe does not offer:
// the alertdialog role, the element that takes the focus first, and the footer's line inside its 52 px. It is open for
// as long as it is mounted.
import { Dialog } from "@kobalte/core/dialog"
import type { JSX, ParentProps } from "solid-js"
import { hideBrowserPages, returnFocus, suspendShortcuts, type Origin } from "./borrow"

export function BoardDialog(
  props: ParentProps<{
    /** Names the dialog for its style sheet and the tests. */
    name: string
    width: number
    role?: "alertdialog"
    /** What takes the focus first, from the dialog itself; without it, the first control. */
    focus?: (panel: HTMLElement | undefined) => HTMLElement | undefined
    /** For a dialog that hides for another and comes back: where the focus goes once it is closed. */
    origin?: Origin
    onKeyDown?: (event: KeyboardEvent) => void
    onClose(): void
  }>,
) {
  let panel: HTMLDivElement | undefined
  returnFocus(() => panel, props.origin)
  suspendShortcuts()
  hideBrowserPages()

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <Dialog.Portal>
        <Dialog.Overlay data-vxs="scrim" data-vxs-over-stage />
        <div data-vxs="dialog-frame" data-vxs-over-stage>
          {/* The two marks keep chat search and the message box from answering keys pressed in here. */}
          <Dialog.Content
            ref={panel}
            data-vxs="dialog"
            data-vxs-dialog={props.name}
            data-find-scope
            data-prevent-autofocus
            role={props.role ?? "dialog"}
            aria-modal="true"
            style={{ width: `${props.width}px` }}
            onKeyDown={(event: KeyboardEvent) => props.onKeyDown?.(event)}
            onOpenAutoFocus={(event: Event) => {
              if (!props.focus) return
              event.preventDefault()
              // Later than the menu that opened the dialog, which gives the focus to its button as it closes.
              setTimeout(() => props.focus?.(panel)?.focus({ preventScroll: true }))
            }}
          >
            {props.children}
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog>
  )
}

/** The buttons at the foot, on the right, under a hairline. */
export function BoardDialogFooter(props: { children: JSX.Element }) {
  return <div data-part="footer">{props.children}</div>
}
