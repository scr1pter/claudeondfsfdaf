import { Toast, toaster } from "@kobalte/core/toast"
import { For, Show, type JSX } from "solid-js"
import { Portal } from "solid-js/web"

/**
 * Signature toast recipe (APP MAP shell rows: bottom of the stage, menu recipe; SCREENS 7 pill).
 * Kobalte Toast underneath, looks from recipes/toast.css (data-vxs hooks). Everything visible is
 * a prop, so the caller translates. Region z-index 60 (SIG 6).
 */

export type VxsToastAction = {
  label: string
  onClick: () => void
}

export type VxsToastOptions = {
  title: JSX.Element
  description?: JSX.Element
  /** "card" (menu recipe, default) or "pill" (24 tall, one line, SCREENS 7). */
  variant?: "card" | "pill"
  actions?: VxsToastAction[]
  /** aria-label of the dismiss button. Omit to draw none. */
  dismissLabel?: string
  /** ms before it goes; Kobalte's default is 5000. */
  duration?: number
  /** Stays until it is closed: give it a dismissLabel or an action. */
  persistent?: boolean
}

function VxsToastBody(props: VxsToastOptions & { toastId: number }) {
  return (
    <Toast toastId={props.toastId} duration={props.duration} persistent={props.persistent} data-vxs="toast" data-variant={props.variant ?? "card"}>
      <div data-part="content">
        <Toast.Title data-part="title">{props.title}</Toast.Title>
        <Show when={props.description}>
          <Toast.Description data-part="description">{props.description}</Toast.Description>
        </Show>
      </div>
      <Show when={props.actions?.length}>
        <div data-part="actions">
          <For each={props.actions}>
            {(a) => (
              <button
                type="button"
                data-vxs="toast-action"
                onClick={() => {
                  a.onClick()
                  toaster.dismiss(props.toastId)
                }}
              >
                {a.label}
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={props.dismissLabel}>
        {(label) => (
          <Toast.CloseButton data-vxs="toast-close" aria-label={label()}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />
            </svg>
          </Toast.CloseButton>
        )}
      </Show>
    </Toast>
  )
}

/** Shows a toast and returns its id. Needs a VxsToastRegion mounted somewhere. */
export function showVxsToast(options: VxsToastOptions) {
  return toaster.show((p) => <VxsToastBody {...options} toastId={p.toastId} />)
}

export const dismissVxsToast = (id: number) => toaster.dismiss(id)

/** Mount once. Sits at the bottom of the stage; the frame sets --vxs-toast-left to the sidebar width. */
export function VxsToastRegion(props: { limit?: number; label?: string }) {
  return (
    <Portal>
      <Toast.Region data-vxs="toast-region" limit={props.limit ?? 3} aria-label={props.label}>
        <Toast.List data-part="list" />
      </Toast.Region>
    </Portal>
  )
}
