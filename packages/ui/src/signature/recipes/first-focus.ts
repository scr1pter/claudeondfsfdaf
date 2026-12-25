/** The stops Tab makes inside a surface, in page order. Kobalte's own two at a dialog's ends are not among them. */
export const stops = (surface: HTMLElement) =>
  [
    ...surface.querySelectorAll<HTMLElement>(
      "a[href], area[href], button, input, select, textarea, iframe, audio[controls], video[controls], [tabindex], [contenteditable]",
    ),
  ].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.hasAttribute("disabled") &&
      !el.hasAttribute("data-focus-trap") &&
      el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility === "visible",
  )

/**
 * The first focus of a surface that opens. Kobalte gives it in a timer, also when a button in the surface has the focus
 * by then: Enter would press another one. This comes at the same moment, and only where the person has reached nothing.
 * Not at once: the key that opened the surface would press what it is given to.
 */
export function firstFocus(event: Event, open: () => boolean, choose: (surface: HTMLElement) => HTMLElement | null | undefined) {
  const surface = event.currentTarget
  if (!(surface instanceof HTMLElement)) return
  event.preventDefault()
  setTimeout(() => {
    if (!surface.isConnected || !open()) return
    const at = document.activeElement
    if (at !== surface && surface.contains(at)) return
    choose(surface)?.focus({ preventScroll: true })
    if (!surface.contains(document.activeElement)) surface.focus({ preventScroll: true })
  })
}
