// What a dialog or drawer borrows while it shows and gives back when it leaves: the focus, the app's shortcuts and
// the room the browser's own pages take.
import { useDialog } from "@vectordevai/ui/context/dialog"
import { menuButton } from "@vectordevai/ui/signature/recipes/menu-button"
import { createEffect, onCleanup } from "solid-js"
import { useCommand } from "@/context/command"
import { openSignatureOverlays } from "../../frame/overlays"

const PROMPT = '[data-vxs-prompt] [data-component="prompt-input"]'

/** The open overlays, without release notes: those wait, undrawn, until nothing else is open. */
export const drawnOverlays = () => openSignatureOverlays().filter((item) => item.id !== "release-notes")

/**
 * The focus goes back to what had it. A menu that opened the surface closes while the surface is already up, and its
 * last act is to hand the focus to its own button: a drawer sees it arrive there, and a dialog's trap takes it straight
 * back, so both ends of a move count. Whatever took the focus on purpose as the surface left (the tour, another dialog,
 * a new message) keeps it.
 */
export function returnFocus(surface: () => HTMLElement | undefined) {
  // In order, each once: another dialog that lay over this one for a while takes its own places with it.
  const places = new Set<HTMLElement>()
  const note = (target: EventTarget | null) => {
    if (!(target instanceof HTMLElement) || target === document.body || surface()?.contains(target)) return
    if (target.closest("[data-focus-trap]")) return
    // The menu can leave after the surface has taken the focus, and gives it to nobody then: its button stands for it.
    const place = menuButton(target)
    if (!place) return
    places.delete(place)
    places.add(place)
  }
  const arrive = (event: FocusEvent) => note(event.target)
  const leave = (event: FocusEvent) => note(event.relatedTarget)
  note(document.activeElement)
  document.addEventListener("focusin", arrive, true)
  document.addEventListener("focusout", leave, true)
  onCleanup(() => {
    document.removeEventListener("focusin", arrive, true)
    document.removeEventListener("focusout", leave, true)
    const taken = () => {
      const now = document.activeElement
      return now && now !== document.body && now.isConnected
    }
    // After the dialog's own clean-up, which runs in a task of its own.
    setTimeout(() => {
      if (taken()) return
      const back = [...places].findLast((place) => place.isConnected)
      if (back) return back.focus({ preventScroll: true })
      // Closed before the menu it was opened from had left, it never saw the button that menu gives the focus to.
      afterMenus(() => {
        if (!taken()) document.querySelector<HTMLElement>(PROMPT)?.focus({ preventScroll: true })
      })
    })
  })
}

/** Gives the focus to a surface without a trap, once the menu that opened it has closed and handed it to its button. */
export function takeFocus(target: () => HTMLElement | undefined) {
  onCleanup(afterMenus(() => target()?.focus({ preventScroll: true })))
}

/** Runs once no menu is left and the last one has handed the focus to its button. Returns what calls it off. */
function afterMenus(run: () => void) {
  const state = { frame: 0, timer: 0 }
  const check = () => {
    if (document.querySelector('[role="menu"]')) {
      state.frame = requestAnimationFrame(check)
      return
    }
    state.timer = window.setTimeout(run)
  }
  state.frame = requestAnimationFrame(check)
  return () => {
    cancelAnimationFrame(state.frame)
    clearTimeout(state.timer)
  }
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
