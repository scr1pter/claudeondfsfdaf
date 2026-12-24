// Escape closes a place: one rule for all of them (outlet.tsx). It is the last to be asked. A menu, a dialog, a search
// with words in it and a field the person changed have the key first, and so has the place itself, which takes back its
// own last step (an open form, a question) and calls preventDefault.

/** Anything open over the page takes Escape first. */
const OVER = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[aria-modal="true"]',
  "[data-dialog-layer]",
  '[data-vxs="menu"]',
  '[data-vxs="popover"]',
].join(", ")

const FIELD = "input, textarea, [contenteditable]:not([contenteditable='false'])"
/** Inputs whose value is no text the person could lose. */
const NO_TEXT = ["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]

/** A field with words in it that the page did not write there itself. */
export function holdsText(target: EventTarget | null) {
  const field = target instanceof HTMLElement ? target.closest<HTMLElement>(FIELD) : null
  if (field instanceof HTMLInputElement)
    return !NO_TEXT.includes(field.type) && !field.readOnly && field.value !== field.defaultValue
  if (field instanceof HTMLTextAreaElement) return !field.readOnly && field.value !== field.defaultValue
  return Boolean(field?.textContent?.trim())
}

/** The text of a form is kept from anywhere on the screen; that of a search only while the search has the focus. */
const unsaved = (place: HTMLElement | undefined) =>
  [...(place?.querySelectorAll<HTMLElement>(FIELD) ?? [])].some(
    (field) => !(field instanceof HTMLInputElement && field.type === "search") && holdsText(field),
  )

/** Runs `close` on an Escape that nothing else wanted. The answer stops it. */
export function onLeftoverEscape(place: () => HTMLElement | undefined, close: () => void) {
  const last = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return
    event.preventDefault()
    close()
  }
  // What is open is read before anyone hears the key, because it may be gone, or emptied, once they have. The listener
  // that acts is added while the key is on its way, so it stands behind every other one, however late that one came.
  const first = (event: KeyboardEvent) => {
    window.removeEventListener("keydown", last)
    if (event.key !== "Escape" || event.isComposing || event.repeat) return
    if ([...document.querySelectorAll(OVER)].some((element) => element.checkVisibility())) return
    if (holdsText(event.target) || unsaved(place())) return
    window.addEventListener("keydown", last, { once: true })
  }
  window.addEventListener("keydown", first, { capture: true })
  return () => {
    window.removeEventListener("keydown", first, { capture: true })
    window.removeEventListener("keydown", last)
  }
}
