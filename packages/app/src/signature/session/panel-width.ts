// How wide the side panel opens (BLEND 10, item 13): as wide as the board of the first pane opened in it, and it keeps
// that width while tabs change; the chat takes the rest. Once a person drags the handle, their width wins (the caller
// checks that).
import { createEffect, createSignal, on, type Accessor } from "solid-js"

/** The width of the panel, and what the chat keeps beside it in a window too narrow for both. */
type Opening = { width: number; chat?: number }

export function useOpeningWidth(input: { open: Accessor<boolean>; pane: Accessor<Opening> }) {
  const [held, setHeld] = createSignal<Opening>()
  createEffect(
    on(input.open, (open) => {
      if (!open) return setHeld(undefined)
      // An opener shows the panel first and picks the pane right after, so the first pane is known a moment later.
      queueMicrotask(() => {
        if (input.open()) setHeld(input.pane())
      })
    }),
  )
  return () => held() ?? input.pane()
}
