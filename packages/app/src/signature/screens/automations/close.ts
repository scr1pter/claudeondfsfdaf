// Closing a place: back to where the person came from, and the focus back to what opened it.
import { useBeforeLeave, useIsRouting } from "@solidjs/router"
import { createEffect, createSignal, onCleanup } from "solid-js"
import type { FrameContext } from "../../registry/context"
import { returnFocus } from "../../places/return-focus"
import { canBack, historyBack, historyPath } from "../../sidebar/top/history"

/** `own` tells the place's own addresses, for a place that has more than one: Close goes back past all of them. */
export function createClose(ctx: FrameContext, own: (path: string) => boolean = () => false) {
  const opener = document.activeElement
  const routing = useIsRouting()
  const [hidden, setHidden] = createSignal(false)
  const [closing, setClosing] = createSignal(false)
  // The way here is a route change too, and it can still be under way when the screen is built.
  const [arrived, setArrived] = createSignal(false)
  createEffect(() => !routing() && setArrived(true))
  const stuck: { timer?: ReturnType<typeof setTimeout> } = {}
  /** Where the person was last on their way to: the address says so only once that page can be drawn. */
  const way: { to?: string } = {}
  useBeforeLeave((event) => {
    if (typeof event.to === "string") way.to = event.to
  })
  onCleanup(() => {
    clearTimeout(stuck.timer)
    if (closing()) returnFocus(opener)
  })

  // A step back that goes nowhere ends at Home, or the closed screen would stay. One that is under way is waited for:
  // the session's own data can take the engine seconds. Until it is there the screen shows again, not an empty stage.
  const arrive = () => {
    stuck.timer = setTimeout(() => {
      if (!routing()) return ctx.navigate("/")
      setHidden(false)
      arrive()
    }, 500)
  }

  return {
    /** From the click until the screen is gone, or until the wait is long enough to see. */
    hidden,
    /** From the click on, here or on anything that leads elsewhere: what is started or written now would be lost. */
    leaving: () => closing() || (arrived() && routing()),
    run() {
      if (closing()) return
      setClosing(true)
      setHidden(true)
      // Another session was clicked before and is still on its way: that is the way out already.
      if (routing() && way.to !== undefined && !own(way.to)) return arrive()
      if (!canBack()) return ctx.navigate("/")
      arrive()
      historyBack(ctx.trigger)
      while (canBack() && own(historyPath() ?? "")) historyBack(ctx.trigger)
    },
  }
}
