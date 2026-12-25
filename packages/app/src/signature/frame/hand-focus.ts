// A control that takes itself away (Hide sidebar, a tab's Close, Minimize) drops the keyboard's place to the page's
// body, and the next Tab starts at the top of the window. This hands the place to what took over.

/** What is on screen and can take the focus: not hidden, and not in a part that is switched off. */
const ready = (el: HTMLElement) => el.isConnected && el.checkVisibility() && !el.closest("[inert]")

const hand = { used: false }
for (const type of ["pointerdown", "keydown"])
  globalThis.addEventListener?.(type, () => (hand.used = true), { capture: true, once: true })

/**
 * Whether a person has pressed anything since the window came up. What was open at the last start comes back before
 * that, and must not take the keyboard as it does when it is asked for.
 */
export const handUsed = () => hand.used

/**
 * Does `act`. If that leaves the focus on nothing, it goes to the first of `next` (selectors, best first) that can
 * take it. Someone whose focus is still somewhere keeps it, and someone who had none gets none. `fromMenu`: a menu's row
 * acts once its menu is gone, so nothing has the focus before `act` either.
 */
export function handFocus(act: () => void, next: string[], fromMenu = false) {
  const before = document.activeElement
  act()
  if (!fromMenu && (!before || before === document.body)) return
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

/**
 * Does `open`, which leads to another page, and hands the keyboard to that page's title when the control that was pressed
 * went with the old one. Not to the message box: a second Enter was meant for the control. A page can take a while to
 * come; whoever puts the focus somewhere meanwhile keeps it.
 */
export function handToPage(open: () => void) {
  const from = location.href
  const until = performance.now() + 5_000
  open()
  const look = () => {
    if (performance.now() > until) return
    requestAnimationFrame(look)
    const on = document.activeElement
    if (location.href === from || (on instanceof HTMLElement && on !== document.body && ready(on))) return
    const title = [...document.querySelectorAll<HTMLElement>('[data-vxs-header] [data-vxs-part="header-title"]')].find(
      ready,
    )
    if (!title) return
    title.tabIndex = -1
    title.focus({ preventScroll: true })
  }
  requestAnimationFrame(look)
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
