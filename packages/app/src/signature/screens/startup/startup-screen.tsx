// The page every startup screen shares: the stage over the whole window, the Vector tile, and what is said under it.
// It needs no provider. features/launch/launch-screen.css draws the same page before the app has loaded: keep them alike. Engine stopped (U56) uses the same page.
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
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect x="7" y="7" width="10" height="10" rx="2.5" />
            <path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" />
          </svg>
        </div>
        {props.children}
      </div>
    </div>
  )
}
