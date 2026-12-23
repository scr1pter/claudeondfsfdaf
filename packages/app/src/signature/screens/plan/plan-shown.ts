// The plan of the session on screen, read once by what sits above the composer (plan-dock.tsx) and shared with the
// rows in the conversation, the work line and the Changes pane, so none of them folds the messages again.
import type { Plan } from "@vectordevai/core/session/plan"
import { createSignal } from "solid-js"
import { useSessionLayout } from "@/pages/session/session-layout"

type Shown = { sessionID: string; view: Plan.View; editing?: string }

const [shown, setShown] = createSignal<Shown>()

export { setShown as showPlan }

/** Undefined until the session on screen is this one and its messages are here. */
export function shownPlan(sessionID: string | undefined) {
  const held = shown()
  return held && held.sessionID === sessionID ? held : undefined
}

/** Opens the side panel on the Plan pane. */
export function useOpenPlan() {
  const layout = useSessionLayout()
  return () => {
    layout.view().reviewPanel.open("other")
    void layout.tabs().open("plan")
    layout.tabs().setActive("plan")
  }
}

/** "1 step", "5 steps": the plural of a pair of keys that end in `one` and `other`. */
export const plural = (key: "vxs.plan.meta.steps" | "vxs.plan.dock.files", count: number) =>
  `${key}.${count === 1 ? "one" : "other"}` as const
