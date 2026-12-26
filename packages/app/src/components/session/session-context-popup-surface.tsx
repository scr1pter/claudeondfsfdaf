import { Popover as Kobalte } from "@kobalte/core/popover"
import { onCleanup, untrack, type JSX } from "solid-js"
import { contextPopup } from "./session-context-popup-state"
import "./session-context-popup.css"

const MARGIN = 16
// Under the header's right end.
const TOP = 56

/**
 * The context pop-up's own window: a labelled dialog that hangs from the ring, or from the window's top right corner
 * while no ring is on screen (a session not started yet, the Changes view of a narrow window, the editor over the
 * conversation). It does not trap the focus: Escape and a click elsewhere close it.
 */
export function ContextPopupSurface(props: { label: string; children: JSX.Element }) {
  const state = { left: false }
  // The ring stands under the typing bar, at the window's foot: the pop-up opens over it. In a short window, or with the
  // ring somewhere else, it opens where there is room.
  const above = () => {
    const ring = contextPopup.opened() && contextPopup.ring()
    return !!ring && ring.getBoundingClientRect().top > window.innerHeight / 2
  }
  // Like the model picker, it stands over the typing bar and leaves what is being written in sight.
  const anchor = (ring: HTMLElement) => {
    const from = ring.getBoundingClientRect()
    const box = ring
      .closest('[data-component="vxs-chip-row"]')
      ?.parentElement?.querySelector('[data-vxs-composer="box"]')
      ?.getBoundingClientRect()
    const top = above() ? Math.min(from.top, box?.top ?? from.top) : from.top
    return { x: from.left, y: top, width: from.width, height: from.bottom - top }
  }
  onCleanup(contextPopup.close)

  return (
    <Kobalte
      open={contextPopup.opened()}
      onOpenChange={(open) => {
        if (!open) contextPopup.close()
      }}
      anchorRef={contextPopup.ring}
      getAnchorRect={(ring) => (ring ? anchor(ring) : { x: window.innerWidth - MARGIN, y: TOP })}
      placement={above() ? "top-end" : "bottom-end"}
      gutter={6}
      overflowPadding={MARGIN}
    >
      <Kobalte.Portal>
        <Kobalte.Content
          class="vector-context-popup"
          aria-label={props.label}
          data-prevent-autofocus
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            state.left = false
            // The library calls this in an effect. What a blur handler reads, such as the ring's hover card, must not
            // run that effect again: it would give the focus back and close the pop-up.
            const content = event.currentTarget
            if (content instanceof HTMLElement) untrack(() => content.focus({ preventScroll: true }))
          }}
          onInteractOutside={(event) => {
            // The ring closes it itself: closed here first, its click would open it again.
            if (event.target instanceof Node && contextPopup.ring()?.contains(event.target)) {
              event.preventDefault()
              return
            }
            state.left = true
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            // A click elsewhere chose where the focus goes.
            if (!state.left) contextPopup.returnTo()?.focus({ preventScroll: true })
          }}
        >
          {props.children}
        </Kobalte.Content>
      </Kobalte.Portal>
    </Kobalte>
  )
}
