// Closing a place: back to where the person came from, and the focus back to what opened it.
import { useIsRouting } from "@solidjs/router"
import { createSignal, onCleanup } from "solid-js"
import type { FrameContext } from "../../registry/context"
import { returnFocus } from "../../places/return-focus"
import { canBack, historyBack } from "../../sidebar/top/history"

export function createClose(ctx: FrameContext) {
  const opener = document.activeElement
  const routing = useIsRouting()
  const [hidden, setHidden] = createSignal(false)
  const [leaving, setLeaving] = createSignal(false)
  const stuck: { timer?: ReturnType<typeof setTimeout> } = {}
  onCleanup(() => {
    clearTimeout(stuck.timer)
    if (leaving()) returnFocus(opener)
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
    /** From the click on: nothing is to be started or written here any more, it would be lost. */
    leaving,
    run() {
      if (leaving()) return
      setLeaving(true)
      setHidden(true)
      if (!canBack()) return ctx.navigate("/")
      arrive()
      historyBack(ctx.trigger)
    },
  }
}
