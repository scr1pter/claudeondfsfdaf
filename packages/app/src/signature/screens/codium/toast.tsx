// The Codium board's toast (U32; view=alert, and the one after Queue it): a mark, a line and what to do about it, at
// the foot of the stage on the right. It is one of the frame's toasts; its look is in codium.css.
import { showVxsToast } from "@vectordevai/ui/signature/recipes/toast"
import { Show } from "solid-js"

export function showCodiumToast(options: {
  mark: "ring" | "check"
  title: string
  description?: string
  dismiss: string
  duration?: number
}) {
  return showVxsToast({
    title: (
      <>
        <span data-vxs-codium="mark" data-mark={options.mark} aria-hidden="true">
          <Show
            when={options.mark === "ring"}
            fallback={
              <svg
                width="12"
                height="12"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M5.5 12.5l4.2 4.2 8.8-9.4" />
              </svg>
            }
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke-width="2">
              <circle data-part="track" cx="7" cy="7" r="5.5" />
              <circle
                cx="7"
                cy="7"
                r="5.5"
                stroke="currentColor"
                stroke-dasharray="6.9 34.6"
                transform="rotate(-90 7 7)"
              />
            </svg>
          </Show>
        </span>
        {options.title}
      </>
    ),
    description: options.description,
    dismissLabel: options.dismiss,
    duration: options.duration,
  })
}
