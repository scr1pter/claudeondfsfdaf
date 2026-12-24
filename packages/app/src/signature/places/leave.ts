// The way out of a place: back past every page of it that was opened, one step of the app's own history at a time, so
// Back and Forward stay in step with it. A place opened by its address has nothing before it: Home. A step that goes
// nowhere ends at Home too, or the closed page would stay on screen; one still on its way (a slow page, a busy
// computer) is waited for. Until the place is gone it is asked to leave once, however often Escape is pressed.
import { useIsRouting, useLocation } from "@solidjs/router"
import { createEffect, createSignal, on, onCleanup } from "solid-js"
import type { FrameContext } from "../registry/context"
import { parsePlacePath } from "../registry/places"
import { canBack, historyBack } from "../sidebar/top/history"
import { returnFocus } from "./return-focus"

/** Call it as the place opens: what has the focus then gets it back in the end. */
export function createLeave(ctx: Pick<FrameContext, "navigate" | "trigger">, id: string) {
  const opener = document.activeElement
  const location = useLocation()
  const routing = useIsRouting()
  const [leaving, setLeaving] = createSignal(false)
  const stuck: { timer?: ReturnType<typeof setTimeout> } = {}
  const home = () => ctx.navigate("/")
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
  onCleanup(() => {
    clearTimeout(stuck.timer)
    if (leaving()) returnFocus(opener)
  })
  createEffect(
    on(
      () => location.pathname + location.search + location.hash,
      () =>
        // The histories follow the address in effects of their own, which can come after this one: a step taken before
        // they have seen the last one arrive would count the page it reached as a new one.
        queueMicrotask(() => {
          if (leaving() && parsePlacePath(location.pathname)?.id === id) step()
        }),
      { defer: true },
    ),
  )
  return {
    /** From the click until the place is gone. */
    leaving,
    run() {
      if (leaving()) return
      setLeaving(true)
      step()
    },
  }
}
