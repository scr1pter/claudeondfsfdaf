// What a Done by Morning overlay needs around its dialog. An overlay is opened by a call, not by a dialog trigger or by
// `dialog.show`, so neither the dialog recipe nor the app knows of it.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { useLocation } from "@solidjs/router"
import { createEffect, on, onCleanup } from "solid-js"

const opened: { from?: HTMLElement } = {}

/**
 * Call as the overlay opens, before its dialog takes the focus. While it is open the app behind takes no shortcuts or
 * drops, and the browser's page makes way. It closes when a dialog of the app opens or the page goes elsewhere. Once it
 * closes, the keyboard goes back to what opened it.
 */
export function useModal(close: () => void) {
  const dialog = useDialog()
  const location = useLocation()
  dialog.hold(close)
  createEffect(on(() => location.pathname, close, { defer: true }))

  dropRepeats()
  onCleanup(dropRepeats)

  const from = document.activeElement
  // From the form to the jobs: the form is gone when the jobs close, so what opened the form stays. A control of any
  // other dialog goes with that dialog too, and the message box takes its place, as it does for the row under it.
  const passing = '[role="dialog"], [role="menu"], [data-component="vxs-chip-row"]'
  if (from instanceof HTMLElement && !from.closest("[data-vxs-codium]"))
    opened.from = from === document.body || from.closest(passing) ? undefined : from
  onCleanup(() =>
    setTimeout(() => {
      if (dialog.active) return
      const target = opened.from?.isConnected
        ? opened.from
        : document.querySelector<HTMLElement>('[data-component="prompt-input"]')
      target?.focus({ preventScroll: true })
    }),
  )
}

/**
 * The key that opens or closes an overlay may stay down. Its repeats would press whatever has the keyboard next, or type
 * there: Escape would go on to stop Vector's work. They go nowhere until a key is pressed anew.
 */
export function dropRepeats() {
  const drop = (event: KeyboardEvent) => {
    if (!event.repeat) return window.removeEventListener("keydown", drop, true)
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  window.addEventListener("keydown", drop, true)
}
