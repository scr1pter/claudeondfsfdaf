// Gives the keyboard back to what opened a Done by Morning overlay once it closes. An overlay is opened by a call, not
// by a dialog trigger, so the dialog recipe has nothing to go back to.
import { onCleanup } from "solid-js"

const opened: { from?: HTMLElement } = {}

/** Call as the overlay opens, before its dialog takes the focus. */
export function useOpener() {
  const from = document.activeElement
  // From the form to the jobs: the form is gone when the jobs close, so what opened the form stays. A control of any
  // other dialog goes with that dialog too, and the message box takes its place.
  if (from instanceof HTMLElement && !from.closest("[data-vxs-codium]"))
    opened.from = from === document.body || from.closest('[role="dialog"], [role="menu"]') ? undefined : from
  onCleanup(() =>
    setTimeout(() => {
      if (document.querySelector('[data-vxs="dialog"]')) return
      const target = opened.from?.isConnected
        ? opened.from
        : document.querySelector<HTMLElement>('[data-component="prompt-input"]')
      target?.focus({ preventScroll: true })
    }),
  )
}
