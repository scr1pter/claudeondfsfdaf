import { makeEventListener } from "@solid-primitives/event-listener"

/**
 * Nowhere the keyboard goes back to: today's dialogs, those of the new design, where a question is an alertdialog, and
 * a menu, whose rows are gone with it.
 */
const PASSING = '[role="dialog"], [role="alertdialog"], [data-dialog-layer], [role="menu"]'

const place = { last: undefined as HTMLElement | undefined }

/** Where the keyboard was last, outside every dialog and menu. For a menu's row that is the menu's button. */
export const lastPlace = () => place.last

/** Keeps `lastPlace`. The frame calls it once. */
export function trackLastPlace() {
  makeEventListener(document, "focusin", (event) => {
    if (!(event.target instanceof HTMLElement)) return
    // What a menu's row opens gives the keyboard back to the menu's button, which a pointer opens without focusing it.
    // The menu names its button only while it is open, so it is noted now.
    const menu = event.target.closest('[role="menu"]')
    const next = menu ? document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`) : event.target
    if (next && !next.closest(PASSING)) place.last = next
  })
}
