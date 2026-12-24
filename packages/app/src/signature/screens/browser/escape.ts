// Esc stops the run while Vector drives, wherever the focus is short of a field, a menu or the page itself.
//
// The side panel closes on Esc, and it listens on the window ahead of everything (session-side-panel.tsx). This listener
// is there first, since the module loads before any panel is drawn: Esc is the run's Stop here and closes nothing.

import { escapeInPreview } from "@/features/preview-inspect/preview-inspect-model"
import { ESCAPE_FIRST } from "../../frame/covers"

type Stop = {
  /** Whether Esc is the run's Stop now: Vector drives, and nothing of the app stands over the page. */
  active(): boolean
  stop(): void
}

const state: { current?: Stop } = {}

globalThis.window?.addEventListener(
  "keydown",
  (event) => {
    if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !state.current?.active()) return
    if (document.querySelector(ESCAPE_FIRST)) return
    // It stops picking an element, or closes the list of the page's errors it is in.
    if (escapeInPreview(event.target)) return
    const target = event.target
    // Inside the Help drawer, which is no dialog, Esc closes the drawer.
    if (!(target instanceof HTMLElement) || target.closest("[data-vxs-help]")) return
    if (target.isContentEditable || target.closest("input, textarea, select")) {
      // The composer stops the run by itself. Only the panel is kept from closing with it.
      if (target.closest('[data-component="prompt-input"]')) event.preventDefault()
      return
    }
    event.preventDefault()
    if (!event.repeat) state.current.stop()
  },
  { capture: true },
)

/** Takes Esc for one panel; the answer gives it up. */
export function onEscape(stop: Stop) {
  state.current = stop
  return () => {
    if (state.current === stop) state.current = undefined
  }
}
