// Leaving a stage place that has addresses of its own (/place/connections/mcp): the way out of every place
// (places/leave.ts), and an Escape that the place may use for something of its own first.
import { onCleanup, onMount } from "solid-js"
import { isCovered } from "../../frame/covers"
import { holdsText } from "../../places/escape"
import { createLeave } from "../../places/leave"
import type { FrameContext } from "../../registry/context"

/** `escape` may use the key for something of its own first (a filter with text in it); it says true then. */
export function createPlaceClose(ctx: FrameContext, id: string, escape: () => boolean = () => false) {
  const leave = createLeave(ctx, id)
  onMount(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return
      if (isCovered()) return
      const used = escape()
      // Words the person is typing would be lost with the place, as in every other one.
      if (!used && holdsText(event.target)) return
      event.preventDefault()
      if (!used) leave.run()
    }
    window.addEventListener("keydown", onKeyDown)
    onCleanup(() => window.removeEventListener("keydown", onKeyDown))
  })
  return { close: leave.run, closing: leave.leaving }
}
