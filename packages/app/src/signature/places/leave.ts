// The way out of a place: back past every page of it that was opened, with the app's own history steps, so Back and
// Forward stay in step with it. All of them are taken at once: a step taken only after the last one had landed could
// come before the histories had written that page down, and they would read it as a page the person went to. A place
// opened by its address has nothing before it: Home. A step that goes nowhere ends at Home too, or the closed page
// would stay on screen; one still on its way (a slow page, a busy computer) is waited for. Until the place is gone it is
// asked to leave once, however often Escape is pressed.
import { useBeforeLeave, useIsRouting, useLocation } from "@solidjs/router"
import { createEffect, createSignal, on, onCleanup } from "solid-js"
import type { FrameContext } from "../registry/context"
import { parsePlacePath } from "../registry/places"
import { canBack, historyBack, historyPath, lastPathWhere } from "../sidebar/top/history"
import { coverOpener } from "../frame/window-cover"
import { returnFocus } from "./return-focus"

/**
 * Call it as the place opens: what has the focus then gets it back in the end. `own` tells the place's own pages, for a
 * place that has addresses besides `/place/<id>`.
 */
export function createLeave(
  ctx: Pick<FrameContext, "navigate" | "trigger">,
  id: string,
  own = (path: string) => parsePlacePath(path.replace(/[?#].*/, ""))?.id === id,
) {
  // A place that covers the window may be drawn after the sidebar's gear has gone and dropped the focus.
  const opener = document.activeElement === document.body ? (coverOpener() ?? document.body) : document.activeElement
  const location = useLocation()
  const routing = useIsRouting()
  const [leaving, setLeaving] = createSignal(false)
  const stuck: { timer?: ReturnType<typeof setTimeout> } = {}
  /** Where the person was last on their way to: the address says so only once that page can be drawn. */
  const way: { to?: string } = {}
  useBeforeLeave((event) => {
    if (typeof event.to === "string") way.to = event.to
  })
  const home = () => ctx.navigate("/")
  const arrive = () => {
    if (!routing()) return home()
    stuck.timer = setTimeout(arrive, 100)
  }
  const wait = () => (stuck.timer = setTimeout(arrive, 500))
  onCleanup(() => {
    clearTimeout(stuck.timer)
    if (leaving()) returnFocus(opener)
  })
  // A page of this place that comes up on the way out was asked for by the person: it stays.
  createEffect(
    on(
      () => location.pathname + location.search + location.hash,
      (path) => {
        if (!leaving() || !own(path)) return
        clearTimeout(stuck.timer)
        setLeaving(false)
      },
      { defer: true },
    ),
  )
  return {
    /** From the click until the place is gone. */
    leaving,
    run() {
      if (leaving()) return
      setLeaving(true)
      // Back, or another session, was pressed before and is still on its way: that is the way out already.
      if (routing() && way.to !== undefined && !own(way.to)) return void wait()
      if (!lastPathWhere((path) => !own(path))) return home()
      wait()
      historyBack(ctx.trigger)
      while (canBack() && own(historyPath() ?? "")) historyBack(ctx.trigger)
    },
  }
}
