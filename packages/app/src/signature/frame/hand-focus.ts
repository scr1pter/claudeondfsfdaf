// A control that takes itself away (Hide sidebar, a tab's Close, Minimize) drops the keyboard's place to the page's
// body, and the next Tab starts at the top of the window. This hands the place to what took over.

/** What is on screen and can take the focus: not hidden, and not in a part that is switched off. */
const ready = (el: HTMLElement) => el.isConnected && el.checkVisibility() && !el.closest("[inert]")

/**
 * Does `act`. If the focus is on nothing afterwards, it goes to the first of `next` (selectors, best first) that can
 * take it. Someone whose focus is still somewhere keeps it.
 */
export function handFocus(act: () => void, next: string[]) {
  act()
  // Two frames: the first draws the change, and only then does the browser let go of a part that was hidden or inert.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const on = document.activeElement
      if (on instanceof HTMLElement && on !== document.body && ready(on)) return
      next
        .flatMap((selector) => [...document.querySelectorAll<HTMLElement>(selector)])
        .find(ready)
        ?.focus({ preventScroll: true })
    }),
  )
}

/** The sidebar's own toggle, wherever it is drawn after a toggle: the open sidebar, the rail, or the hidden chrome. */
export const SIDEBAR_TOGGLE = [
  '[data-vxs-part="sidebar-chrome"] button',
  '[data-vxs-sidebar] [data-rail="show"]',
  '[data-vxs-part="hidden-chrome"] button',
]
