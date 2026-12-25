import { onCleanup } from "solid-js"

/** How long an ask stands before it can be answered: the wait an ask to use the computer has had all along. */
export const WAIT_MS = 700

/** Puts the focus on the message box, guarded (`guardBox`). */
export function giveToBox(box: HTMLElement | null | undefined) {
  if (!box) return
  box.focus({ preventScroll: true })
  guardBox(box)
}

/**
 * For a message box that has the focus from a button, or is about to get it. An Enter or Space right after was the
 * second press for that button, so it must not send what is half written there, nor may a third. The next other key,
 * words that come without one (dictation, a paste with the mouse), or the wait, ends that.
 */
export function guardBox(box: HTMLElement) {
  // Told by when a key went down, not by when the page got to it: a page that was busy must not let the second one by.
  const end = { at: performance.now() + WAIT_MS }
  const over = new AbortController()
  const heard = (event: KeyboardEvent) => {
    // On its own it writes nothing: it may be the first half of the shortcut that sends.
    if (["Control", "Meta", "Alt", "Shift"].includes(event.key)) return
    if ((event.key !== "Enter" && event.key !== " ") || event.timeStamp > end.at) return over.abort()
    end.at = event.timeStamp + WAIT_MS
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  box.addEventListener("keydown", heard, { capture: true, signal: over.signal })
  box.addEventListener("input", () => over.abort(), { signal: over.signal })
}

/** Gives the focus of `from`, a button that was pressed, to the message box on screen, unless something else took it. */
export function passToBox(from: Element | undefined) {
  // A frame later what comes next is there. An ask that waits, or a menu that opened, has taken the focus by then.
  requestAnimationFrame(() => {
    const active = document.activeElement
    if (active && active !== document.body && active !== from) return
    giveToBox(
      Array.from(document.querySelectorAll<HTMLElement>('[data-component="prompt-input"]')).find((box) =>
        box.checkVisibility(),
      ),
    )
  })
}

/**
 * The `ref` of what stands above the message box or in its place. A button there often goes with what it did, turns off
 * while that is under way, or goes by itself, as a queued message does when its turn comes. The focus goes with it, so
 * the next Tab would start at the top of the window. The message box takes it: the one on screen by then, which after
 * "Back to main session" is that session's. Only from the keyboard: a tap on a phone must not bring up its keyboard.
 */
export function keepKeyboard(root: HTMLElement) {
  // The button the keyboard pressed or stands on.
  let held: Element | undefined
  const handOver = () => {
    passToBox(held)
    held = undefined
  }
  const listen = (event: MouseEvent) => {
    const button = event.target instanceof Element ? event.target.closest("button") : null
    // A click that a key made counts no presses.
    const byKey = event.detail === 0 && button === document.activeElement
    held = button && root.contains(button) && byKey ? button : undefined
  }
  root.addEventListener("focusin", (event) => {
    if (event.target instanceof Element && event.target.matches("button:focus-visible")) held = event.target
  })
  // Not on the dock: that would make the whole of it a thing to click for whoever looks for those.
  document.addEventListener("click", listen, { capture: true })
  // The person went on elsewhere and the button is still there: when it goes later, that is not their doing.
  root.addEventListener("focusout", () =>
    queueMicrotask(() => {
      if (held?.isConnected && !held.matches(":disabled") && held !== document.activeElement) held = undefined
    }),
  )
  const gone = new MutationObserver(() => {
    if (held && (!held.isConnected || held.matches(":disabled"))) handOver()
  })
  gone.observe(root, { childList: true, subtree: true, attributeFilter: ["disabled"] })
  onCleanup(() => {
    gone.disconnect()
    document.removeEventListener("click", listen, { capture: true })
    if (held && held === document.activeElement) handOver()
  })
}
