// A button on a notice takes the notice away, and the keyboard's place with it. This hands the place to what took over.

import { forgetToastFocus } from "@vectordevai/ui/signature/recipes/toast"
import { handFocus } from "./hand-focus"

export const MESSAGE_BOX = ['[data-component="prompt-input"]']

/** The Tasks pane's first control; the message box where the pane is not drawn. */
export const TASKS_PANE = ["#vector-bg-tasks button:not([disabled])", ...MESSAGE_BOX]

/** Does `act` for a button on a notice, then gives the focus to the first of `next` that can take it. */
export function fromToast(act: () => void, next: string[]) {
  handFocus(() => {
    act()
    forgetToastFocus()
    // The notice is still on screen while it leaves, so its button is let go of here.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }, next)
}

const CLOSE = '[data-component="toast-v2"] [data-slot="toast-v2-close-button"], [data-vxs="toast-close"]'

let listening = false

/** The × of any notice: the message box takes the focus. */
export function watchToastClose() {
  if (listening || typeof document === "undefined") return
  listening = true
  document.addEventListener(
    "click",
    (event) => {
      if (!(event.target instanceof Element)) return
      if (!event.target.closest(CLOSE)) return
      // Where there is none (Settings), the notice gives the keyboard back to where it was.
      if (!MESSAGE_BOX.some((box) => document.querySelector(box)?.checkVisibility())) return
      fromToast(() => {}, MESSAGE_BOX)
    },
    true,
  )
}
