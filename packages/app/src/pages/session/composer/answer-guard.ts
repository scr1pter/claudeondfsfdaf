import { makeEventListener } from "@solid-primitives/event-listener"

/** How long a permission question is on screen before a click or a key press on it counts as its answer. */
const READ_MS = 500

/** How long after a finger or a pen is lifted its click can still come: the browser may wait for a second tap first. */
const TAP_MS = 500

/**
 * Whether the click being handled began before the question it lands on could be read. A question comes up by itself,
 * where the last one or Stop just was: a second click, a held key or a click already on its way is not meant for it.
 * What counts is when the press began, so someone who presses after that is always heard, and a key held since before
 * the question never is. Create it as the question appears; it stops with its owner.
 */
export function createAnswerGuard() {
  const state = { shown: performance.now(), press: undefined as number | undefined }
  // The frame that draws the question, when there is one: a window out of sight draws none.
  requestAnimationFrame(() => (state.shown = performance.now()))
  const begin = (event: Event) => (state.press = event.timeStamp)
  // The click of a press follows in the same task as its end, but for a tap.
  const end = (event: Event) => {
    const press = state.press
    const tap = event.type === "pointerup" && event instanceof PointerEvent && event.pointerType !== "mouse"
    setTimeout(
      () => {
        if (state.press === press) state.press = undefined
      },
      tap ? TAP_MS : 0,
    )
  }
  makeEventListener(window, "pointerdown", begin, { capture: true })
  makeEventListener(
    window,
    "keydown",
    (event) => {
      if (!event.repeat) return begin(event)
      // A key that repeats without having gone down here was down before.
      state.press ??= Number.NEGATIVE_INFINITY
    },
    { capture: true },
  )
  makeEventListener(window, "pointerup", end, { capture: true })
  makeEventListener(window, "pointercancel", end, { capture: true })
  makeEventListener(window, "keyup", end, { capture: true })
  makeEventListener(window, "blur", end)
  // A click without a press (a screen reader, a voice command) begins as it arrives.
  return () => (state.press ?? performance.now()) - state.shown < READ_MS
}
