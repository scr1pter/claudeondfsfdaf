// What a dialog or drawer borrows while it shows and gives back when it leaves: the focus, the app's shortcuts and
// the room the browser's own pages take. (The quick tour has its own copy, tied to its steps.)
import { useDialog } from "@vectordevai/ui/context/dialog"
import { createEffect, onCleanup } from "solid-js"
import { useCommand } from "@/context/command"

const PROMPT = '[data-vxs-prompt] [data-component="prompt-input"]'

/**
 * The focus goes back to what had it. A menu that opened the surface closes while the surface is already up, and its
 * last act is to hand the focus to its own button: a drawer sees it arrive there, and a dialog's trap takes it straight
 * back, so both ends of a move count. Whatever took the focus on purpose as the surface left (the tour, another dialog,
 * a new message) keeps it.
 */
export function returnFocus(surface: () => HTMLElement | undefined) {
  const place = { back: undefined as HTMLElement | undefined }
  // The menu this was opened from, still fading. It gives its button the focus once it is gone.
  const menu = document.querySelector('[role="menu"]')
  const note = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement) || target === document.body || surface()?.contains(target)) return
    if (target.closest('[role="menu"], [data-focus-trap]')) return
    place.back = target
  }
  const arrive = (event: FocusEvent) => note(event.target)
  const leave = (event: FocusEvent) => note(event.relatedTarget)
  note(document.activeElement)
  document.addEventListener("focusin", arrive, true)
  document.addEventListener("focusout", leave, true)
  onCleanup(() => {
    document.removeEventListener("focusin", arrive, true)
    document.removeEventListener("focusout", leave, true)
    // After the dialog's own clean-up, which runs in a task of its own.
    const give = () => {
      const now = document.activeElement
      if (now && now !== document.body && now.isConnected) return
      const target = place.back?.isConnected ? place.back : document.querySelector<HTMLElement>(PROMPT)
      target?.focus({ preventScroll: true })
    }
    // Closed before that menu was done: its button comes first, the message box only when nothing took the focus.
    const wait = () => (menu?.isConnected ? requestAnimationFrame(wait) : setTimeout(give, 50))
    setTimeout(() => (menu && !place.back ? wait() : give()))
  })
}

/** Gives the focus to a surface without a trap, once the menu that opened it has closed and handed it to its button. */
export function takeFocus(target: () => HTMLElement | undefined) {
  const state = { frame: 0, timer: 0 }
  const check = () => {
    if (document.querySelector('[role="menu"]')) {
      state.frame = requestAnimationFrame(check)
      return
    }
    state.timer = window.setTimeout(() => target()?.focus({ preventScroll: true }))
  }
  state.frame = requestAnimationFrame(check)
  onCleanup(() => {
    cancelAnimationFrame(state.frame)
    clearTimeout(state.timer)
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
