import { createEffect, createMemo, on, type Accessor } from "solid-js"

/**
 * Focuses the control again once it can take the focus, unless the person has moved on by then (`free` is false). A
 * save disables the control that started it, which drops the focus.
 */
export function giveFocusBack(target: Element | null, free = () => document.activeElement === document.body) {
  if (!(target instanceof HTMLElement)) return
  const give = () => {
    if (free()) target.focus({ preventScroll: true })
  }
  if (!target.matches(":disabled")) return give()
  const watch = new MutationObserver(() => {
    if (target.matches(":disabled")) return
    watch.disconnect()
    give()
  })
  watch.observe(target, { attributeFilter: ["disabled"] })
}

/** Keeps the focus on the control in use while `saving` disables it. */
export function keepFocusWhile(saving: Accessor<boolean>) {
  // Read before the page turns the control off: some browsers drop the focus at that very moment.
  const used = createMemo(on(saving, (busy) => (busy ? document.activeElement : null)))
  createEffect(() => giveFocusBack(used()))
}
