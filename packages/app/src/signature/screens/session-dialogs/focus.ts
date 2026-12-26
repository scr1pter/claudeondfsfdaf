// Where the keyboard is while a session dialog is open, and after it: for the new design's dialogs (frame.tsx) and for
// today's Share dialog.
import { makeEventListener } from "@solid-primitives/event-listener"
import { onCleanup } from "solid-js"

/**
 * Keeps the keyboard inside a panel whose content changes. A control that goes away or is disabled while it has the
 * focus would leave it on the page behind: the panel holds it instead, and gives it back once the control can take it.
 */
export function keepFocus(panel: HTMLElement) {
  let last: HTMLElement | undefined
  let held = false
  makeEventListener(panel, "focusin", (event) => {
    if (event.target === panel || !(event.target instanceof HTMLElement)) return
    last = event.target
    held = false
  })
  const changed = new MutationObserver(() => {
    const active = document.activeElement
    if (active && active !== document.body && !active.matches(":disabled") && !(held && active === panel)) return
    const target = last?.isConnected && !last.matches(":disabled") ? last : panel
    held = target === panel
    target.focus({ preventScroll: true })
  })
  changed.observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] })
  onCleanup(() => changed.disconnect())
}

/**
 * Once the dialog is gone the focus goes back to what had it before (`from`, when that is off while it waits for the
 * dialog's answer), or to `opener` when that was in a menu.
 */
export function focusBack(opener: () => HTMLElement | null | undefined, from?: Element | null) {
  const before = from ?? document.activeElement
  onCleanup(() =>
    // After Kobalte's own restore, which knows only a trigger and leaves the focus on the page.
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      const target =
        before instanceof HTMLElement &&
        before !== document.body &&
        before.isConnected &&
        !before.closest('[role="menu"]')
          ? before
          : opener()
      target?.focus({ preventScroll: true })
    }),
  )
}
