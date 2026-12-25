// The page every startup screen shares: the stage over the whole window, the Vector tile, and what is said under it.
// It needs no provider. features/launch/launch-screen.css draws the same page before the app has loaded: keep them alike. Engine stopped (U56) uses the same page.
import { VectorLogo } from "@vectordevai/ui/signature/vector-logo"
import type { ParentProps } from "solid-js"

export type StartupScreenName = "launch" | "unreachable" | "crash"

/** The focus is nowhere, or on the launch screen, which is leaving: nobody's place is lost by moving it. */
export function focusIsFree() {
  const focused = document.activeElement
  return !focused || focused === document.body || !!focused.closest("#vector-launch")
}

export function StartupScreen(props: ParentProps<{ name: StartupScreenName }>) {
  return (
    <div data-vxs-startup={props.name}>
      <div data-part="column">
        <div data-part="tile" aria-hidden="true">
          <VectorLogo size={28} />
        </div>
        {props.children}
      </div>
    </div>
  )
}
