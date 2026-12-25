/** What closes on Escape by itself, or has to be answered first. */
export const ESCAPE_FIRST = [
  "[data-dialog-layer]",
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[aria-modal="true"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[data-vxs="menu"]',
  '[data-vxs="popover"]',
].join(", ")

/**
 * Whether something is open over the page, so that this Escape is not the page's. What fades out does not count: it hears
 * no key any more and would swallow this one. `passes` names what the asker leaves out, such as a surface of its own.
 */
export const isCovered = (passes: (surface: Element) => boolean = () => false) =>
  [...document.querySelectorAll(ESCAPE_FIRST)].some(
    (surface) => surface.checkVisibility() && !surface.closest("[data-closed]") && !passes(surface),
  )
