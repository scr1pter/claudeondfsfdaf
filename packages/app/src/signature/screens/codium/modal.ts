// What a Done by Morning overlay needs around its dialog. An overlay is opened by a call, not by a dialog trigger or by
// `dialog.show`, so neither the dialog recipe nor the app knows of it.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { onCleanup } from "solid-js"

const opened: { from?: HTMLElement } = {}

/**
 * Call as the overlay opens, before its dialog takes the focus. While it is open the app behind takes no shortcuts or
 * drops, and the browser's page makes way. Once it closes, the keyboard goes back to what opened it.
 */
export function useModal() {
  useDialog().hold()

  // The key that opened it may still be down. Its repeats would press whatever has the keyboard now, or type there.
  const held = (event: KeyboardEvent) => {
    if (!event.repeat) return window.removeEventListener("keydown", held, true)
    event.preventDefault()
    event.stopPropagation()
  }
  window.addEventListener("keydown", held, true)
  onCleanup(() => window.removeEventListener("keydown", held, true))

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
