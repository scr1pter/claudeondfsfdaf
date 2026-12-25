import { createSignal } from "solid-js"

/*
 * Whether the context pop-up is open, shared without a provider by the ring that opens it, the /context command and
 * the pop-up itself, which the session page mounts once: the page registers its commands above every provider the
 * header could add, and the pop-up still opens where no ring is on screen. It is one per window.
 */

const [opened, setOpened] = createSignal(false)
const [ring, setRing] = createSignal<HTMLElement>()
const state: { opener?: HTMLElement } = {}

/** Opens it. `from` gets the focus back when it closes; without it, whatever has the focus now does. */
function open(from?: HTMLElement) {
  const focused = document.activeElement
  state.opener = from ?? (focused instanceof HTMLElement && focused !== document.body ? focused : undefined)
  setOpened(true)
}

export const contextPopup = {
  opened,
  open,
  close: () => void setOpened(false),
  toggle: (from: HTMLElement) => (opened() ? setOpened(false) : open(from)),
  /** The context ring, while it can be seen: the pop-up hangs from it. */
  ring,
  /** Where the focus goes on closing: back to what opened it, or to the ring when that is gone. */
  returnTo: () => (state.opener?.isConnected ? state.opener : ring()),
  /** Follows a ring as it comes into view and leaves it. Returns what stops that. */
  watch(element: HTMLElement) {
    const forget = () => {
      if (ring() === element) setRing(undefined)
    }
    const observer = new IntersectionObserver((entries) => {
      if ((entries.at(-1)?.intersectionRatio ?? 0) > 0) setRing(element)
      else forget()
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      forget()
    }
  },
}
