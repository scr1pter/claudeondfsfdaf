// Escape closes a place: one rule for all of them (outlet.tsx). It is the last to be asked. A menu, a dialog, a search
// with words in it and a field the person changed have the key first, and so has the place itself, which takes back its
// own last step (an open form, a question) and calls preventDefault. A place without the shared header's Close button is
// left alone: the page of one agent is a chat, and Connected tools has a header and an Escape of its own.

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

/** What fades out hears no key any more: counted, it would swallow this one. */
export const isOpen = (element: Element) => element.checkVisibility() && !element.closest("[data-closed]")

/** Longer words, which are lost for good: they count wherever the focus is. */
const WRITING = "textarea, [contenteditable]:not([contenteditable='false'])"
const FIELD = `input, ${WRITING}`
/** Inputs whose value is no text the person could lose. */
const NO_TEXT = ["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]
/** A form that the place itself leaves on Escape, with a mark on it: with the focus in the sidebar it stays. */
const STEP = "[data-vxs-step]"

/**
 * What a field said before the person wrote in it: a page fills fields in too, and those words are not theirs. A line is
 * read anew each time the focus comes to it, because what was typed before is saved by then or given up.
 */
const found = new WeakMap<Element, string>()
const fieldOf = (target: EventTarget | null) =>
  target instanceof HTMLElement ? (target.closest<HTMLElement>(FIELD) ?? undefined) : undefined
const words = (field: HTMLElement) =>
  field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement ? field.value : (field.textContent ?? "")
const remember = (event: FocusEvent) => {
  const field = fieldOf(event.target)
  if (field && !found.has(field)) found.set(field, words(field))
}
/** The focus also leaves, and comes back, with the window. The field is the active one all the while. */
const forget = (event: FocusEvent) => {
  const field = fieldOf(event.target)
  if (field && !field.matches(WRITING) && document.activeElement !== field) found.delete(field)
}

/** A field the person changed the words of, and did not change back. A search has the key as long as it has words. */
export function holdsText(target: EventTarget | null) {
  const field = fieldOf(target)
  if (field instanceof HTMLInputElement && NO_TEXT.includes(field.type)) return false
  if (field instanceof HTMLInputElement && field.type === "search") return Boolean(field.value)
  return Boolean(field && found.has(field) && found.get(field) !== words(field))
}

const holdsPlace = (place: HTMLElement | undefined) => {
  if (!place) return false
  if ([...place.querySelectorAll(WRITING)].some(holdsText)) return true
  const at = document.activeElement
  return Boolean(at && at !== document.body && !place.contains(at) && place.querySelector(STEP))
}

/** The route header's Close, or the Back of a place that takes the whole window. */
const CLOSE = '[data-vxs="route-header"] [data-vxs="route-close"], [data-vxs="cover-back"]'

/** Presses the place's Close button on an Escape that nothing else wanted. The answer stops it. */
export function onLeftoverEscape(place: () => HTMLElement | undefined) {
  const last = (event: KeyboardEvent) => {
    const close = place()?.querySelector<HTMLElement>(CLOSE)
    if (event.defaultPrevented || !close) return
    event.preventDefault()
    close.click()
  }
  // What is open is read before anyone hears the key, because it may be gone, or emptied, once they have. The listener
  // that acts is added while the key is on its way, so it stands behind every other one, however late that one came.
  const first = (event: KeyboardEvent) => {
    window.removeEventListener("keydown", last)
    if (event.key !== "Escape" || event.isComposing || event.repeat) return
    if ([...document.querySelectorAll(OVER)].some(isOpen)) return
    if (holdsText(event.target) || holdsPlace(place())) return
    window.addEventListener("keydown", last, { once: true })
  }
  window.addEventListener("focusin", remember)
  window.addEventListener("focusout", forget)
  window.addEventListener("keydown", first, { capture: true })
  return () => {
    window.removeEventListener("focusin", remember)
    window.removeEventListener("focusout", forget)
    window.removeEventListener("keydown", first, { capture: true })
    window.removeEventListener("keydown", last)
  }
}
