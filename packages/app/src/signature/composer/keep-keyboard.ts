import { onCleanup } from "solid-js"

/**
 * The `ref` of what stands above the message box or in its place. A button there often goes with what it did, or turns
 * off while that is under way, and the focus with it, so the next Tab would start at the top of the window. The message
 * box takes it: the one on screen by then, which after "Back to main session" is that session's. Only after a key: a
 * tap on a phone must not bring up its keyboard.
 */
export function keepKeyboard(root: HTMLElement) {
  let pressed: Element | undefined
  const handOver = () => {
    const from = pressed
    pressed = undefined
    // A frame later what comes next is there. An ask that waits, or a menu that opened, has taken the focus by then.
    requestAnimationFrame(() => {
      const active = document.activeElement
      if (active && active !== document.body && active !== from) return
      Array.from(document.querySelectorAll<HTMLElement>('[data-component="prompt-input"]'))
        .find((box) => box.checkVisibility())
        ?.focus({ preventScroll: true })
    })
  }
  const listen = (event: MouseEvent) => {
    const button = event.target instanceof Element ? event.target.closest("button") : null
    // A click that a key made counts no presses.
    pressed = button && event.detail === 0 && button === document.activeElement ? button : undefined
  }
  root.addEventListener("click", listen, { capture: true })
  const gone = new MutationObserver(() => {
    if (pressed && (!pressed.isConnected || pressed.matches(":disabled"))) handOver()
  })
  gone.observe(root, { childList: true, subtree: true, attributeFilter: ["disabled"] })
  onCleanup(() => {
    gone.disconnect()
    if (pressed && pressed === document.activeElement) handOver()
  })
}
