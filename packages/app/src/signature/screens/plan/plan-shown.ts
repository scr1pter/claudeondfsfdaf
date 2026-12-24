// The plan of the session on screen, read once by what sits above the composer (plan-dock.tsx) and shared with the
// rows in the conversation, the work line and the Changes pane, so none of them folds the messages again.
import { Plan } from "@vectordevai/core/session/plan"
import { createSignal } from "solid-js"
import { useFrameContext } from "../../frame/frame-context"

type Shown = { sessionID: string; view: Plan.View; editing?: string }

type Badge = { sessionID: string; ready: boolean; text: string }

const [shown, setShown] = createSignal<Shown>()
// What the pane's tab says, told apart from the plan: a new tool call in the run must not redraw an open Panels menu.
const [badge, setBadge] = createSignal<Badge | undefined>(undefined, {
  equals: (a, b) => a?.sessionID === b?.sessionID && a?.text === b?.text,
})

export function showPlan(next: Shown | undefined) {
  setShown(next)
  setBadge(next && badgeOf(next))
}

function badgeOf(next: Shown) {
  const steps = next.view.plan?.steps.length
  if (next.view.state === "ready") return { sessionID: next.sessionID, ready: true, text: "ready" }
  if (next.view.state !== "running" || !steps) return undefined
  return { sessionID: next.sessionID, ready: false, text: `${Plan.done(next.view)}/${steps}` }
}

/** "2/5" while the plan runs, or that it is ready. */
export function planBadge(sessionID: string | undefined) {
  const held = badge()
  return held && held.sessionID === sessionID ? held : undefined
}

/** Undefined until the session on screen is this one and its messages are here. */
export function shownPlan(sessionID: string | undefined) {
  const held = shown()
  return held && held.sessionID === sessionID ? held : undefined
}

/** Opens the side panel on the Plan pane. False while it cannot open. */
export function useOpenPlan() {
  const ctx = useFrameContext()
  return () => ctx.openPanel("plan")
}

/** "1 step", "5 steps": the plural of a pair of keys that end in `one` and `other`. */
export const plural = (key: "vxs.plan.meta.steps" | "vxs.plan.dock.files", count: number) =>
  `${key}.${count === 1 ? "one" : "other"}` as const
