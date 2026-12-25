// The keyboard while the quick tour shows. → and Enter go on, ← goes back, Escape skips, Tab stays inside the card,
// and every other key is kept from the app under it. Listen in the capture phase on window.
//
// A tour that came by itself may meet someone who starts to type at that moment. `typed` ends it then, and the letter
// goes on to whatever has the focus by the end of `typed`.

import { altGraphHeld } from "@/context/command"

const MAC = typeof navigator === "object" && /(Mac|iPod|iPhone|iPad)/.test(navigator.platform)
const MODIFIERS = ["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"]

/** Keys that belong to the system: quit, on a Mac also hide and minimise, Alt+F4, and AltGr or VoiceOver's Ctrl and Alt. */
function system(event: KeyboardEvent) {
  if (MODIFIERS.includes(event.key)) return true
  if (event.ctrlKey && event.altKey) return true
  if (event.altKey && event.key === "F4") return true
  if (event.ctrlKey && event.key.toLowerCase() === "q") return true
  return event.metaKey && ["q", "h", "m"].includes(event.key.toLowerCase())
}

/** A key that writes: a letter, an accent, or a sign made with a Mac's Option or with AltGr (Ctrl and Alt on Windows). */
function writes(event: KeyboardEvent, mac: boolean) {
  // Ctrl and Option together are VoiceOver's.
  if (event.metaKey || (mac && event.ctrlKey)) return false
  if (event.key === "Dead") return true
  if (event.key.length !== 1 || event.key === " ") return false
  return mac || altGraphHeld(event, mac) || event.ctrlKey === event.altKey
}

export function tourKey(
  event: KeyboardEvent,
  tour: {
    card?: HTMLElement
    primary?: HTMLElement
    next(): void
    back(): void
    skip(): void
    typed?: () => void
  },
  mac = MAC,
) {
  if (tour.typed && writes(event, mac)) return tour.typed()
  if (system(event)) return
  event.stopImmediatePropagation()
  const plain = !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
  const focused = document.activeElement
  const buttons = Array.from(tour.card?.querySelectorAll<HTMLElement>("button") ?? [])
  const at = buttons.findIndex((button) => button === focused)
  // The button in focus answers Enter and Space itself, whichever button it is. A held key answers once.
  if (plain && !event.repeat && at >= 0 && (event.key === "Enter" || event.key === " ")) return
  event.preventDefault()
  if (event.key === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey) {
    const step = event.shiftKey ? -1 : 1
    const from = at >= 0 ? at : buttons.indexOf(tour.primary!)
    return buttons.at((from + step) % buttons.length)?.focus({ preventScroll: true })
  }
  if (!plain || event.repeat) return
  if (event.key === "ArrowRight" || event.key === "Enter") return tour.next()
  if (event.key === "ArrowLeft") return tour.back()
  if (event.key === "Escape") tour.skip()
}

/** The key that ended the tour may still be down: its repeats must not press or send what has the focus now. */
export function dropHeldKey() {
  const stop = (event: KeyboardEvent) => {
    if (event.type === "keydown" && event.repeat) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    window.removeEventListener("keydown", stop, true)
    window.removeEventListener("keyup", stop, true)
  }
  window.addEventListener("keydown", stop, true)
  window.addEventListener("keyup", stop, true)
}
