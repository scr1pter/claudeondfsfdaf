import { onCleanup } from "solid-js"
import { useCommand } from "@/context/command"

// A control that is used can be gone when its work is done: Authorize becomes a switch, a removed server's row goes.
// The browser then drops the focus on the page, and Tab starts from the top.
const CONTROL = 'button:not([disabled]), input:not([disabled]), a[href], [tabindex="0"]'

/** Gives the focus to the first control of what was closest around the one that went away. A `ref` of the container. */
export function keepFocus(root: HTMLElement) {
  const last: { element?: Element; around: Element[] } = { around: [] }
  root.addEventListener("focusin", (event) => {
    if (!(event.target instanceof Element)) return
    last.element = event.target
    last.around = []
    for (let at = event.target.parentElement; at && at !== root.parentElement; at = at.parentElement)
      last.around.push(at)
  })
  // Left by the person: the control is still there a moment later.
  root.addEventListener("focusout", (event) =>
    setTimeout(() => {
      if (last.element === event.target && last.element?.isConnected && document.activeElement !== last.element)
        last.element = undefined
    }),
  )
  new MutationObserver(() => {
    if (!last.element || last.element.isConnected) return
    last.element = undefined
    if (document.activeElement && document.activeElement !== document.body) return
    const next = last.around.find((element) => element.isConnected && element.querySelector(CONTROL)) ?? root
    ;(next.querySelector<HTMLElement>(CONTROL) ?? root).focus({ preventScroll: true })
  }).observe(root, { childList: true, subtree: true })
}

/** The app's shortcuts wait while a dialog is open, as behind today's dialogs. Call it inside the dialog. */
export function holdShortcuts() {
  const command = useCommand()
  command.keybinds(false)
  onCleanup(() => command.keybinds(true))
}
