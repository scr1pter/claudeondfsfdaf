// A control that takes itself away (Hide sidebar, a tab's Close, Minimize) drops the keyboard's place to the page's
// body, and the next Tab starts at the top of the window. This hands the place to what took over.

/** What is on screen and can take the focus: not hidden, and not in a part that is switched off. */
const ready = (el: HTMLElement) => el.isConnected && el.checkVisibility() && !el.closest("[inert]")

/**
 * Does `act`. If that leaves the focus on nothing, it goes to the first of `next` (selectors or elements, best first)
 * that can take it. Someone whose focus is still somewhere keeps it, and someone who had none gets none. `fromMenu`: a menu's row
 * acts once its menu is gone, so nothing has the focus before `act` either.
 */
export function handFocus(act: () => void, next: (string | HTMLElement)[], fromMenu = false) {
  const before = document.activeElement
  act()
  if (!fromMenu && (!before || before === document.body)) return
  // Two frames: the first draws the change, and only then does the browser let go of a part that was hidden or inert.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const on = document.activeElement
      if (on instanceof HTMLElement && on !== document.body && ready(on)) return
      next
        .flatMap((item) => (typeof item === "string" ? [...document.querySelectorAll<HTMLElement>(item)] : [item]))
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

/** After a tab of the side panel, or the whole panel, is closed: the tab that is now picked, or the way back in. */
export const AFTER_CLOSE = [
  '#review-panel [role="tab"][aria-selected="true"]',
  '[data-vxs-tool="panels"]',
  '[data-component="prompt-input"]',
]
