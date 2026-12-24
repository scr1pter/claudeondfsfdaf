// A button on a notice takes the notice away, and the keyboard's place with it. This hands the place to what took over.

import { makeEventListener } from "@solid-primitives/event-listener"
import { handFocus } from "./hand-focus"

export const MESSAGE_BOX = ['[data-component="prompt-input"]']

/** The Tasks pane's first control; the message box where the pane is not drawn. */
export const TASKS_PANE = ["#vector-bg-tasks button:not([disabled])", ...MESSAGE_BOX]

/** Does `act` for a button on a notice, then gives the focus to the first of `next` that can take it. */
export function fromToast(act: () => void, next: string[]) {
  handFocus(() => {
    act()
    // The notice is still on screen while it leaves, so its button is let go of here.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  }, next)
}

const NOTICE = '[data-component="toast-v2"], [data-vxs="toast"]'
const LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'

/** Where no message box is: the page of Settings, or the place that is open. */
const PAGE = ['[data-vxs-settings="content"]', '[data-vxs-part="place-body"] [tabindex="-1"]']

/**
 * A notice closed by its ×, by Escape or by one of its buttons. The keyboard goes back to the button of the menu it came
 * from (or into the dialog, which has none), else to the message box, else to where it was.
 */
export function useNoticeFocus() {
  const before = { layer: undefined as HTMLElement | undefined, place: undefined as HTMLElement | undefined }
  const noticeOf = (target: EventTarget | null) =>
    target instanceof Element ? (target.closest<HTMLElement>(NOTICE) ?? undefined) : undefined

  makeEventListener(document, "focusin", (event) => {
    if (!noticeOf(event.target) || noticeOf(event.relatedTarget)) return
    before.place = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : undefined
    const layer = before.place?.closest(LAYER)
    // Read now: a menu that closes takes the name of what it belongs to along.
    const button = layer?.id && document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(layer.id)}"]`)
    before.layer = layer ? button || before.place : undefined
  })

  const left = (notice: HTMLElement | undefined) => {
    if (!notice) return
    const next = [before.layer, ...MESSAGE_BOX, before.place, ...PAGE].filter((item) => item !== undefined)
    // What a button does comes first: it may take the keyboard itself, and not every button closes its notice.
    requestAnimationFrame(() => {
      if (notice.isConnected && !notice.hasAttribute("data-closed")) return
      // The notice is still on screen while it leaves, so its button is let go of here.
      if (document.activeElement instanceof HTMLElement && notice.contains(document.activeElement))
        document.activeElement.blur()
      handFocus(() => {}, next, true)
    })
  }
  makeEventListener(
    document,
    "click",
    (event) => {
      if (event.target instanceof Element && event.target.closest("button")) left(noticeOf(event.target))
    },
    { capture: true },
  )
  makeEventListener(
    document,
    "keydown",
    (event) => {
      if (event.key === "Escape") left(noticeOf(event.target))
    },
    { capture: true },
  )
  // Its Escape is used up with it, and does not close the place under it too (places/escape.ts).
  makeEventListener(window, "keydown", (event) => {
    if (event.key === "Escape" && noticeOf(event.target)) event.preventDefault()
  })
}
