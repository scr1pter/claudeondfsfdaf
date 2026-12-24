// <SignatureOverlays/>: draws the open overlays from the registry (palette, walkthrough, drawers, Getting started,
// Help drawer). Mounted by the frame where NewLayout mounted the spotlight tour. Open one with openSignatureOverlay().
import { For, Show, createSignal } from "solid-js"
import { Dynamic } from "solid-js/web"
import { overlays } from "../registry/load.glob"
import { surface } from "../screens/browser/control-store"
import { closeOverlay, openOverlay, type OpenOverlay } from "../registry/overlays"

const [stack, setStack] = createSignal<OpenOverlay[]>([])

export function openSignatureOverlay(id: string, props: Record<string, unknown> = {}) {
  if (!overlays.get(id)) {
    if (import.meta.env.DEV) console.warn(`[signature] no overlay "${id}"`)
    return
  }
  // The browser's floating chat card is a small window with the conversation only: the palette would open out of sight.
  if (id === "palette" && surface() === "chat") return
  setStack((value) => openOverlay(value, id, props, overlays.isExclusive))
}

/** Closes one overlay, or the top one. */
export function closeSignatureOverlay(id?: string) {
  setStack((value) => closeOverlay(value, id))
}

export const openSignatureOverlays = stack

export function SignatureOverlays() {
  return (
    <For each={stack()}>
      {(item) => (
        <Show when={overlays.get(item.id)}>
          {(def) => (
            <Dynamic component={def().component} {...item.props} close={() => closeSignatureOverlay(item.id)} />
          )}
        </Show>
      )}
    </For>
  )
}
