// The plan above the box and the live lanes already say what the turn is doing. While one of them is on the page the
// timeline's "Thinking" row stays away (pages/session/timeline/message-timeline.tsx, signature.css).
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"

const [count, setCount] = createSignal(0)

export const researchSpeaks = () => count() > 0

/** Called by what speaks, with whether it does now. */
export function speakForResearch(now: () => boolean) {
  const speaking = createMemo(now)
  createEffect(() => {
    if (!speaking()) return
    setCount((value) => value + 1)
    onCleanup(() => setCount((value) => value - 1))
  })
}
