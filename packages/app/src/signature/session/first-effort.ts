// The effort chip before there is a model (Onboarding step=welcome draws it at Balanced). The levels then are the
// common ones, and the level picked is the one the first model starts on, as soon as one is connected. It is kept for
// the window, since choosing a project opens the draft again.
import { createEffect, createRoot, createSignal, untrack, type Accessor } from "solid-js"
import type { useLocal } from "@/context/local"
import { normalizeModelVariant } from "@/context/model-variant"

type Selection = ReturnType<typeof useLocal>["model"]

const LEVELS = ["low", "medium", "high", "xhigh"]
const [level, setLevel] = createRoot(() => createSignal<string | undefined>("medium"))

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
      const first = normalizeModelVariant(level(), variant.list())
      if (first && !variant.selected()) variant.set(first)
    })
  })
  return {
    ...selection,
    variant: {
      ...variant,
      list: () => (none() ? LEVELS : variant.list()),
      current: () => (none() ? level() : variant.current()),
      set: (value) => {
        if (none()) return void setLevel(value)
        variant.set(value)
      },
    },
  }
}
