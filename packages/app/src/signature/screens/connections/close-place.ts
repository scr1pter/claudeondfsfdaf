// Leaving a stage place that has addresses of its own (/place/connections/mcp). Close and Esc go back past every one
// that was opened, one step of the app's history at a time, so Back and Forward stay in step with it. A place opened by
// its address has nothing before it: Home. Then the focus goes back to what had it, or to the message box.
import { useIsRouting } from "@solidjs/router"
import { createEffect, createSignal, on, onCleanup, onMount } from "solid-js"
import { holdsText } from "../../places/escape"
import type { FrameContext } from "../../registry/context"
import { parsePlacePath } from "../../registry/places"
import { canBack, historyBack } from "../../sidebar/top/history"

/** Anything open over the place takes Escape first. */
const OVER = '[role="dialog"], [role="alertdialog"], [role="menu"], [data-vxs="menu"], [data-vxs="popover"]'

/** `escape` may use the key for something of its own first (a filter with text in it); it says true then. */
export function createPlaceClose(ctx: FrameContext, id: string, escape: () => boolean = () => false) {
  const opener = document.activeElement
  const [closing, setClosing] = createSignal(false)
  const stuck: { timer?: ReturnType<typeof setTimeout> } = {}
  const routing = useIsRouting()
  const home = () => ctx.navigate("/")
  // A step that goes nowhere ends at Home too, or the closed place would stay on screen. While the router is routing,
  // the step did lead somewhere: this place stays until that page has loaded, however slowly the engine answers.
  const arrive = () => {
    if (!routing()) return home()
    stuck.timer = setTimeout(arrive, 100)
  }
  const step = () => {
    clearTimeout(stuck.timer)
    if (!canBack()) return home()
    stuck.timer = setTimeout(arrive, 500)
    historyBack(ctx.trigger)
  }
  const close = () => {
    if (closing()) return
    setClosing(true)
    step()
  }
  // After the histories have seen the page arrive, in effects of their own: a step taken before would count it as new.
  createEffect(
    on(ctx.pathname, () => queueMicrotask(() => closing() && parsePlacePath(ctx.pathname())?.id === id && step()), {
      defer: true,
    }),
  )
  onMount(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      if (document.querySelector(OVER)) return
      const used = escape()
      // Words the person is typing would be lost with the place, as in every other one.
      if (!used && holdsText(event.target)) return
      event.preventDefault()
      if (!used) close()
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))
  })
  onCleanup(() => {
    clearTimeout(stuck.timer)
    if (closing()) returnFocus(opener)
  })
  return { close, closing }
}

/** What had the focus is often gone (it was in the session, which is built again): the message box takes it then. */
function returnFocus(opener: Element | null) {
  const started = performance.now()
  const timer = setInterval(() => {
    const free = !document.activeElement || document.activeElement === document.body
    const kept = opener instanceof HTMLElement && opener !== document.body && opener.isConnected
    const target = kept ? opener : document.querySelector<HTMLElement>('[data-component="prompt-input"]')
    if (free) target?.focus({ preventScroll: true })
    if (!free || target || performance.now() - started > 3000) clearInterval(timer)
  }, 50)
}
