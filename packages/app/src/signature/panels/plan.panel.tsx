// Plan: the steps Vector writes in Plan mode, and how far a run of them is: "2/5" on the tab while it runs, a dot while
// it waits for the person.
import { panelKey } from "../registry/panel-key"
import { definePanel } from "../registry/panels"
import { PlanPane } from "../screens/plan/plan-pane"
import { planBadge } from "../screens/plan/plan-shown"

export default definePanel({
  id: "plan",
  label: "vxs.plan.title",
  glyph: "checklist",
  shortcut: panelKey(3),
  order: 30,
  badge: (ctx, place) => {
    const badge = planBadge(ctx.session?.id)
    if (badge?.ready) return { dot: true, text: ctx.t("vxs.plan.badge.ready"), label: ctx.t("vxs.plan.chip.ready") }
    return badge && place === "chip" ? { text: badge.text } : undefined
  },
  canOpen: (ctx) => !!ctx.session,
  render: (ctx) => <PlanPane session={() => ctx.session} />,
})
