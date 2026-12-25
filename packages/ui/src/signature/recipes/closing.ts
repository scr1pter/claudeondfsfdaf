import { createComputed, createEffect, createSignal, on, type Accessor } from "solid-js"

// A menu, a popover or a dialog that closes stays drawn while it fades out. It is gone for the person by then, so a key
// or a click in that tenth of a second is for the page. Kobalte ends its hold on both only once the surface is off it.

/**
 * For the surface. Kobalte listens for Escape as long as the surface is drawn and keeps that key from the page: Escape
 * right after a pick closed nothing. A layer that cannot be dismissed leaves the key alone. (Undefined is Kobalte's own
 * answer, which closes the surface.)
 */
export const dismissWhile = (open: Accessor<boolean>) => ({
  get onDismiss() {
    return open() ? undefined : null
  },
})

/**
 * For the surface of a menu, which keeps every press from the page while it is open. Kobalte lifts that a step late, in
 * the cleanup of the change after this one, and none comes. This makes one: false as the menu closes, then undefined.
 */
export function blockWhile(open: Accessor<boolean>, blocks: Accessor<boolean>) {
  const [closed, setClosed] = createSignal(!open())
  createEffect(() => {
    const now = !open()
    queueMicrotask(() => setClosed(now))
  })
  return {
    get disableOutsidePointerEvents() {
      if (open()) return blocks()
      return closed() ? undefined : false
    },
  }
}

/**
 * The focus leaves a surface as it closes. `inside` is what has it there, `to` where it goes. A press outside the
 * surface takes the focus along by itself.
 */
export function leaveOnClose(
  open: Accessor<boolean>,
  inside: () => HTMLElement | undefined,
  to: (from: HTMLElement) => (() => void) | undefined,
) {
  // Heard before the page is redrawn: the button names its menu only while that is open.
  createComputed(
    on(
      open,
      (now) => {
        const from = now ? undefined : inside()
        const event = globalThis.event
        if (!from || event?.type === "pointerdown") return
        const give = to(from)
        // The rest of this press would go to the button: Enter would open the menu again.
        if (event?.type === "keydown") event.preventDefault()
        // Kobalte holds the focus inside until its own effects have run.
        queueMicrotask(() => {
          // What was picked has the focus by now, or the page has it.
          const at = inside()
          if (!at && document.activeElement !== document.body) return
          at?.blur()
          give?.()
        })
      },
      { defer: true },
    ),
  )
}
