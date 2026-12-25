// The dialog the More board draws: Getting started, Send feedback, release notes and the restart-to-update question.
// Kobalte's modal dialog under the look of the dialog recipe (its data-vxs hooks), with what the recipe does not offer:
// the alertdialog role, the element that takes the focus first, and the footer's line inside its 52 px. It is open for
// as long as it is mounted.
import { Dialog } from "@kobalte/core/dialog"
import { useLayersAbove } from "@vectordevai/ui/context/dialog"
import type { JSX, ParentProps } from "solid-js"
import { drawnOverlays, hideBrowserPages, returnFocus, suspendShortcuts } from "./borrow"

const CONTROL = "button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled)"

export function BoardDialog(
  props: ParentProps<{
    /** Names the dialog for its style sheet and the tests. */
    name: string
    width: number
    role?: "alertdialog"
    /** What takes the focus first, from the dialog itself; without it, the first control. */
    focus?: (panel: HTMLElement | undefined) => HTMLElement | undefined
    /** Counts as an open dialog, so what opens by itself waits, and stays as it is under one that cannot wait. */
    stays?: boolean
    onKeyDown?: (event: KeyboardEvent) => void
    onClose(): void
  }>,
) {
  let panel: HTMLDivElement | undefined
  returnFocus(() => panel)
  suspendShortcuts()
  hideBrowserPages()
  if (props.stays) useLayersAbove({ panel: () => panel })
  // An overlay opened later, such as a sign-in, stands on the recipe's lower layer; this one goes down to it, and the
  // later one is drawn over it.
  const opened = drawnOverlays().length
  const over = () => (drawnOverlays().length > opened ? undefined : "")

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <Dialog.Portal>
        <Dialog.Overlay data-vxs="scrim" data-vxs-over-stage={over()} />
        <div data-vxs="dialog-frame" data-vxs-over-stage={over()}>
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
              event.preventDefault()
              const first = () =>
                props.focus ? props.focus(panel) : (panel?.querySelector<HTMLElement>(CONTROL) ?? panel)
              // A field has it at once: the next letter can be typed before the next turn.
              if (first()?.matches("input, textarea")) return first()?.focus({ preventScroll: true })
              // A button only a turn later: the Enter that opened the dialog must not press it too. A key pressed before
              // that turn is the dialog's already, not that of what is behind it.
              const place = () => {
                clearTimeout(turn)
                window.removeEventListener("keydown", place, true)
                first()?.focus({ preventScroll: true })
              }
              const turn = setTimeout(place)
              window.addEventListener("keydown", place, true)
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
