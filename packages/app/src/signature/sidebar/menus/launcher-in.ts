// The launcher works in the repository of the open session or draft. For another repository, or one on another host, a
// draft is opened there first, and the launcher waits for that draft, so an agent never starts in the wrong repository;
// going anywhere else ends the wait. A row can take its actions away meanwhile, so the wait has a root of its own.
import { useLocation } from "@solidjs/router"
import { createEffect, createRoot } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"

/** `start` opens the draft and gives its id. */
export function useLauncherIn() {
  const ctx = useFrameContext()
  const location = useLocation()
  return (start: () => string | undefined) => {
    const from = location.pathname + location.search
    const draftID = start()
    if (!draftID) return
    createRoot((dispose) =>
      createEffect(() => {
        const at = location.pathname + location.search
        if (at === from) return
        dispose()
        // After this update: the layout closes an open launcher while the page changes.
        if (new URLSearchParams(location.search).get("draftId") === draftID)
          setTimeout(() => ctx.bridge.open.launcher())
      }),
    )
  }
}
