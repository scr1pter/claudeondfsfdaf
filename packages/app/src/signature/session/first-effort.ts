// The effort chip before there is a model (Onboarding step=welcome draws it at Balanced). The levels then are the
// common ones, and the level picked is the one the first model starts on, as soon as one is connected. It is kept for
// the window, since choosing a project opens the draft again.
import { createEffect, createRoot, createSignal, untrack, type Accessor } from "solid-js"
import type { useLocal } from "@/context/local"
import { normalizeModelVariant } from "@/context/model-variant"

type Selection = ReturnType<typeof useLocal>["model"]

const FIRST = "medium"
const LEVELS = ["low", "medium", "high", "xhigh"]
// "default" is a pick too, and not the same as none.
const [level, setLevel] = createRoot(() => createSignal<string>())

export function withFirstEffort(selection: Selection, none: Accessor<boolean>): Selection {
  const variant = selection.variant
  const state = { waited: false }
  createEffect(() => {
    if (none()) {
      state.waited = true
      return
    }
    if (!state.waited || !selection.current()) return
    state.waited = false
    untrack(() => {
      // A model used before keeps the level saved for it, unless one was picked here.
      const picked = level()
      // null: Default was picked for this model before.
      const kept = variant.current() || variant.selected() === null
      const first = normalizeModelVariant(picked ?? (kept ? undefined : FIRST), variant.list())
      setLevel(undefined)
      if (variant.selected()) return
      if (first || picked === "default") variant.set(first)
    })
  })
  return {
    ...selection,
    variant: {
      ...variant,
      list: () => (none() ? LEVELS : variant.list()),
      current: () => {
        if (!none()) return variant.current()
        return level() === "default" ? undefined : (level() ?? FIRST)
      },
      set: (value) => {
        if (none()) return void setLevel(value ?? "default")
        variant.set(value)
      },
    },
  }
}
