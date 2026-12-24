// Plan: the steps Vector writes in Plan mode, and how far a run of them is: "2/5" while it runs, a dot while it waits
// for the person.
import { Plan } from "@vectordevai/core/session/plan"
import { definePanel } from "../registry/panels"
import { PlanPane } from "../screens/plan/plan-pane"
import { shownPlan } from "../screens/plan/plan-shown"

export default definePanel({
  id: "plan",
  label: "vxs.plan.title",
  glyph: "checklist",
  shortcut: "mod+alt+3",
  order: 30,
  badge: (ctx) => {
    const view = shownPlan(ctx.session?.id)?.view
    if (view?.state === "ready")
      return { dot: true, text: ctx.t("vxs.plan.badge.ready"), label: ctx.t("vxs.plan.chip.ready") }
    if (view?.state !== "running" || !view.plan) return undefined
    return { text: `${Plan.done(view)}/${view.plan.steps.length}` }
  },
  canOpen: (ctx) => !!ctx.session,
  render: (ctx) => <PlanPane session={() => ctx.session} />,
})
