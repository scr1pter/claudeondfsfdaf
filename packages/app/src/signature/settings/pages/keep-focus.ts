import { onCleanup } from "solid-js"
import { giveFocusBack } from "./give-focus-back"

const KEEPER = '[data-vxs-keep], [data-vxs-settings="section"]'
/** Where the focus rests in a card or section once what had it is gone. */
export const HOME = '[data-vxs-home], :is(h2, h3)[tabindex="-1"]'

/**
 * Keeps the keyboard's place on a page whose rows and buttons come and go. When what had the focus is removed, the
 * nearest card or section around it that is still there takes it, on its `data-vxs-home` or its heading; without one,
 * the page or dialog itself does. Use it as the `ref` of the element around the content.
 */
export function keepFocus(root: HTMLElement) {
  const last: { element?: Element; keepers: Element[] } = { keepers: [] }
  const around = (element: Element | null | undefined): Element[] => {
    const keeper = element?.closest(KEEPER)
    return keeper && root.contains(keeper) ? [keeper, ...around(keeper.parentElement)] : [root]
  }
  root.addEventListener("focusin", (event) => {
    if (!(event.target instanceof Element)) return
    last.element = event.target
    last.keepers = around(event.target)
  })
  const observer = new MutationObserver(() => {
    if (!last.element) return
    // A button that saves is off until the answer is there: the focus it drops comes back to it then.
    if (last.element.isConnected) return last.element.matches(":disabled") ? giveFocusBack(last.element) : undefined
    last.element = undefined
    // A page that gives the focus to a button of its own does so first, in a frame or in a timer. On a busy computer a
    // frame can come before a timer that was set earlier; a timer set in the frame does not.
    requestAnimationFrame(() =>
      setTimeout(() => {
        if (document.activeElement && document.activeElement !== document.body) return
        const home = last.keepers
          .filter((keeper) => keeper.isConnected)
          .flatMap((keeper) => keeper.querySelector<HTMLElement>(HOME) ?? [])[0]
        ;(home ?? root.closest<HTMLElement>('[tabindex="-1"]'))?.focus({ preventScroll: true })
      }),
    )
  })
  observer.observe(root, { childList: true, subtree: true, attributeFilter: ["disabled"] })
  onCleanup(() => observer.disconnect())
}
