// What a dialog or drawer borrows while it shows and gives back when it leaves: the focus, the app's shortcuts and
// the room the browser's own pages take. (The quick tour has its own copy, tied to its steps.)
import { useDialog } from "@vectordevai/ui/context/dialog"
import { createEffect, onCleanup } from "solid-js"
import { useCommand } from "@/context/command"

const PROMPT = '[data-vxs-prompt] [data-component="prompt-input"]'

/**
 * The focus goes back to what had it. A menu that opened the surface is gone by then, and its closing hands the focus
 * to its own button while the surface is already up, so the last place outside the surface counts. Whatever took the
 * focus on purpose as the surface left (the tour, another dialog, a new message) keeps it.
 */
export function returnFocus(surface: () => HTMLElement | undefined) {
  const active = document.activeElement
  const place = { back: active instanceof HTMLElement && active !== document.body ? active : undefined }
  const note = (event: FocusEvent) => {
    const target = event.target
    if (!(target instanceof HTMLElement) || surface()?.contains(target)) return
    if (target.closest('[role="menu"], [data-focus-trap]')) return
    place.back = target
  }
  document.addEventListener("focusin", note, true)
  onCleanup(() => {
    document.removeEventListener("focusin", note, true)
    // After the dialog's own clean-up, which runs in a task of its own.
    setTimeout(() => {
      const now = document.activeElement
      if (now && now !== document.body && now.isConnected) return
      const target = place.back?.isConnected ? place.back : document.querySelector<HTMLElement>(PROMPT)
      target?.focus({ preventScroll: true })
    })
  })
}

/** A dialog owns the keyboard: ⌘K, ⌘N and the others wait until it is closed, as under today's dialogs. */
export function suspendShortcuts() {
  const command = useCommand()
  command.keybinds(false)
  onCleanup(() => command.keybinds(true))
}

/**
 * A page in Vector's browser is a native view, drawn over everything in the window, so it hides as it does for today's
 * dialogs (pages/layout-new.tsx). A dialog that closes shows it again, so it is hidden once more after one.
 */
export function hideBrowserPages() {
  const dialog = useDialog()
  const run = window.api?.runBrowserAgent
  if (!run) return
  const show = (visible: boolean) =>
    void run({ contextId: "modal", command: "setVisible", visible }).catch(() => undefined)
  createEffect(() => {
    if (dialog.active) return
    let left = false
    onCleanup(() => (left = true))
    queueMicrotask(() => {
      if (!left) show(false)
    })
  })
  onCleanup(() => {
    if (!dialog.active) show(true)
  })
}
